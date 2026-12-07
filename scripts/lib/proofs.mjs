/**
 * Proves that a team uses Altana, onchain:
 *
 *   attribution  a successful transaction whose ERC 8021 tag carries `altana`
 *                and the team's app code (createClient({ appCode }) in the SDK)
 *   wallet       a Smart Agentic Wallet with at least one active key in the
 *                Keystore
 *
 * Chains, networks, RPCs and Keystore addresses come from taxonomy.json.
 * A fail means the proof is wrong; an error means an RPC could not answer.
 * Clients are injected so tests never touch the network.
 *
 * Public RPCs behind a load balancer can answer null for a transaction that
 * is confirmed: forno on Celo misses some receipts most of the time. So a
 * network can have a fallbackRpc, asked whenever the first RPC has no
 * answer, and a transaction no RPC has is looked up again a few times. It
 * only counts as not found when every RPC of the network says so.
 */
import { parseAttribution } from "@altananetwork/sdk";
import { createPublicClient, http } from "viem";
import { chainLabel, code, isPlainObject, jsonEqual, networkConfig } from "./util.mjs";
import { ADDRESS_PATTERN, APP_CODE_PATTERN, NETWORKS, PROOF_FIELDS, TX_PATTERN } from "./validate.mjs";

/** @typedef {import("./util.mjs").Problem} Problem */

/**
 * @typedef {object} ProofResult
 * @property {number} index
 * @property {any} proof
 * @property {string} label   Like `attribution on BNB Chain mainnet`.
 * @property {"pass" | "fail" | "error" | "skipped"} status
 * @property {string} message
 * @property {string} [fix]
 */

/**
 * @typedef {object} ProofClient  The part of a viem public client the proofs use.
 * @property {(args: { hash: `0x${string}` }) => Promise<any>} getTransaction
 * @property {(args: { hash: `0x${string}` }) => Promise<any>} getTransactionReceipt
 * @property {(args: any) => Promise<any>} readContract
 */

export const RPC_TIMEOUT_MS = 10_000;

/** The waits before each new look for a transaction that no RPC has yet. */
export const RETRY_DELAYS_MS = Object.freeze([1_000, 2_000, 4_000]);

/** @param {number} ms */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The Keystore's read for a wallet's active key ids. */
export const KEYSTORE_ABI = Object.freeze([
  {
    name: "getKeys",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ type: "bytes32[]" }],
  },
]);

const ALTANA_CODE = "altana";
const NOT_FOUND = new Set(["TransactionNotFoundError", "TransactionReceiptNotFoundError"]);

/**
 * Makes a network's clients in the order to ask them: its rpc, then its
 * fallbackRpc when it has one. One viem client per RPC URL.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {(config: { rpc: string, fallbackRpc?: string }) => ProofClient[]}
 */
export function createClientFactory({ timeoutMs = RPC_TIMEOUT_MS } = {}) {
  const clients = new Map();
  const clientFor = (url) => {
    if (!clients.has(url)) {
      clients.set(url, createPublicClient({ transport: http(url, { timeout: timeoutMs, retryCount: 2 }) }));
    }
    return clients.get(url);
  };
  return (config) => [...new Set([config.rpc, config.fallbackRpc].filter(Boolean))].map(clientFor);
}

/**
 * The first answer from a list of clients, asking the next one when a client
 * throws. Throws the first error when none answers.
 * @template T
 * @param {ProofClient[]} clients
 * @param {(client: ProofClient) => Promise<T>} ask
 * @returns {Promise<T>}
 */
async function firstAnswer(clients, ask) {
  let failure;
  for (const client of clients) {
    try {
      return await ask(client);
    } catch (err) {
      failure ??= err;
    }
  }
  throw failure;
}

/** @param {unknown} err */
function isNotFound(err) {
  for (let e = /** @type {any} */ (err); e; e = e.cause) {
    if (NOT_FOUND.has(e.name)) return true;
  }
  return false;
}

/** @param {unknown} err */
function rpcReason(err) {
  const e = /** @type {any} */ (err);
  return String(e?.shortMessage ?? e?.name ?? "unknown error").split("\n")[0].replace(/\.+$/, "");
}

const shortHash = (hash) => `${hash.slice(0, 10)}...${hash.slice(-6)}`;

/**
 * Whether a proof has every field right, so it can be checked onchain.
 * @param {unknown} proof
 * @param {any} taxonomy
 */
export function isCheckableProof(proof, taxonomy) {
  if (!isPlainObject(proof)) return false;
  const p = /** @type {Record<string, any>} */ (proof);
  const fields = PROOF_FIELDS[p.type];
  if (!fields || Object.keys(p).some((key) => !fields.includes(key))) return false;
  if (!NETWORKS.includes(p.network) || !networkConfig(taxonomy, p.chain, p.network)) return false;
  if (p.type === "attribution") return typeof p.tx === "string" && TX_PATTERN.test(p.tx) && typeof p.appCode === "string" && APP_CODE_PATTERN.test(p.appCode);
  return typeof p.address === "string" && ADDRESS_PATTERN.test(p.address);
}

/** @param {any} proof @param {any} taxonomy */
export function proofLabel(proof, taxonomy) {
  const kind = proof?.type === "wallet" ? "Wallet" : proof?.type === "attribution" ? "Attribution" : "Proof";
  if (typeof proof?.chain !== "string" || typeof proof?.network !== "string") return kind;
  return `${kind} on ${chainLabel(taxonomy, proof.chain)} ${proof.network}`;
}

/**
 * @typedef {{ state: "found", transaction: any, receipt: any }
 *   | { state: "missing" | "pending" }
 *   | { state: "unreachable", err: unknown }} Lookup
 *   missing: no such transaction; pending: no block or receipt yet.
 */

/**
 * One look for a transaction and its receipt on one RPC.
 * @param {ProofClient} client
 * @param {`0x${string}`} hash
 * @returns {Promise<Lookup>}
 */
async function lookUp(client, hash) {
  let transaction;
  try {
    transaction = await client.getTransaction({ hash });
  } catch (err) {
    return isNotFound(err) ? { state: "missing" } : { state: "unreachable", err };
  }
  if (!transaction) return { state: "missing" };
  if (transaction.blockNumber == null) return { state: "pending" };

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash });
  } catch (err) {
    return isNotFound(err) ? { state: "pending" } : { state: "unreachable", err };
  }
  return receipt ? { state: "found", transaction, receipt } : { state: "pending" };
}

/**
 * Asks each RPC of a network in turn for a transaction and its receipt. While
 * none has both, waits and asks again, once per delay. Does not wait when no
 * RPC could be reached, since viem has already retried those.
 *
 * Returns the transaction, or why there is none after the last look:
 *
 *   pending      an RPC had the transaction without a block or receipt, on
 *                any look
 *   unreachable  no RPC could be reached, with the first error
 *   missing      no RPC has the transaction. `agreed` is true when every RPC
 *                said so, and false when some could not be reached (`err`).
 *
 * @param {{ clients: ProofClient[], hash: `0x${string}`, delays: readonly number[], sleep: (ms: number) => Promise<void> }} input
 * @returns {Promise<Lookup | { state: "missing", agreed: boolean, err?: unknown }>}
 */
async function findTransaction({ clients, hash, delays, sleep }) {
  let seen = false;
  for (let attempt = 0; ; attempt++) {
    /** @type {Lookup[]} */
    const answers = [];
    for (const client of clients) {
      const answer = await lookUp(client, hash);
      if (answer.state === "found") return answer;
      answers.push(answer);
    }
    if (answers.some((a) => a.state === "pending")) seen = true;
    const unreachable = /** @type {{ state: "unreachable", err: unknown }[]} */ (answers.filter((a) => a.state === "unreachable"));
    const noneReached = unreachable.length === answers.length;

    if (attempt < delays.length && !noneReached) {
      await sleep(delays[attempt]);
      continue;
    }
    if (seen) return { state: "pending" };
    if (noneReached) return unreachable[0];
    return { state: "missing", agreed: unreachable.length === 0, err: unreachable[0]?.err };
  }
}

/**
 * @param {{
 *   proof: any,
 *   taxonomy: any,
 *   clients: ProofClient[],
 *   parse?: (input: `0x${string}`) => { codes: string[] } | undefined,
 *   delays?: readonly number[],
 *   sleep?: (ms: number) => Promise<void>,
 * }} input  clients are the network's RPCs in the order to ask them.
 * @returns {Promise<Omit<ProofResult, "index" | "proof" | "label">>}
 */
export async function checkAttribution({ proof, taxonomy, clients, parse = parseAttribution, delays = RETRY_DELAYS_MS, sleep = wait }) {
  const where = `${chainLabel(taxonomy, proof.chain)} ${proof.network}`;
  const tx = code(shortHash(proof.tx));
  const hash = /** @type {`0x${string}`} */ (proof.tx.toLowerCase());

  const found = await findTransaction({ clients, hash, delays, sleep });
  if (found.state === "missing" && found.agreed) {
    return {
      status: "fail",
      message: `Transaction ${tx} was not found on ${where}.`,
      fix: "Check the hash, and that chain and network match where the transaction was sent.",
    };
  }
  if (found.state === "missing") {
    // Only some RPCs answered, and one that did not may have it.
    return { status: "error", message: `One RPC did not find transaction ${tx} on ${where}, and the other could not be reached: ${rpcReason(found.err)}.` };
  }
  if (found.state === "pending") {
    return { status: "error", message: `Transaction ${tx} on ${where} is not confirmed yet.` };
  }
  if (found.state === "unreachable") {
    return { status: "error", message: `Could not reach the ${where} RPC: ${rpcReason(found.err)}.` };
  }

  const { transaction, receipt } = found;
  if (receipt?.status !== "success") {
    return { status: "fail", message: `Transaction ${tx} failed on ${where}.`, fix: "Use a transaction that went through." };
  }

  const tag = typeof transaction.input === "string" ? parse(transaction.input) : undefined;
  const sendFix = `Send a transaction with ${code(`createClient({ appCode: "${proof.appCode}" })`)} and use its hash.`;
  if (!tag || !Array.isArray(tag.codes)) {
    return { status: "fail", message: `Transaction ${tx} has no attribution tag.`, fix: sendFix };
  }
  if (!tag.codes.includes(ALTANA_CODE)) {
    return { status: "fail", message: `The tag on transaction ${tx} does not include ${code(ALTANA_CODE)}.`, fix: "Use a transaction sent through the Altana SDK." };
  }
  if (!tag.codes.includes(proof.appCode)) {
    const others = tag.codes.filter((c) => c !== ALTANA_CODE);
    return {
      status: "fail",
      message: others.length
        ? `The tag on transaction ${tx} has ${others.map((c) => code(c)).join(", ")}, not ${code(proof.appCode)}.`
        : `The tag on transaction ${tx} has no app code, only ${code(ALTANA_CODE)}.`,
      fix: `Set appCode to the code your app sends, or ${sendFix.charAt(0).toLowerCase()}${sendFix.slice(1)}`,
    };
  }
  return { status: "pass", message: `Transaction ${tx} on ${where} carries ${code(ALTANA_CODE)} and ${code(proof.appCode)}.` };
}

/**
 * @param {{ proof: any, taxonomy: any, clients: ProofClient[] }} input  clients are the network's RPCs in the order to ask them.
 * @returns {Promise<Omit<ProofResult, "index" | "proof" | "label">>}
 */
export async function checkWallet({ proof, taxonomy, clients }) {
  const where = `${chainLabel(taxonomy, proof.chain)} ${proof.network}`;
  const config = networkConfig(taxonomy, proof.chain, proof.network);
  const wallet = code(proof.address);
  let keys;
  try {
    keys = await firstAnswer(clients, (client) =>
      client.readContract({
        address: /** @type {`0x${string}`} */ (config.keyStore.toLowerCase()),
        abi: KEYSTORE_ABI,
        functionName: "getKeys",
        args: [proof.address.toLowerCase()],
      }),
    );
  } catch (err) {
    return { status: "error", message: `Could not read the Keystore on ${where}: ${rpcReason(err)}.` };
  }
  if (!Array.isArray(keys) || keys.length === 0) {
    return {
      status: "fail",
      message: `The wallet ${wallet} has no active key in the Keystore on ${where}.`,
      fix: "Use a Smart Agentic Wallet made with the Altana SDK on that chain and network, with at least one active key.",
    };
  }
  const count = keys.length === 1 ? "1 active key" : `${keys.length} active keys`;
  return { status: "pass", message: `The wallet ${wallet} has ${count} in the Keystore on ${where}.` };
}

/**
 * The chains and status a set of proofs supports: the unique chains in
 * taxonomy order, and `mainnet` when any proof is on a mainnet.
 * @param {{ chain: string, network: string }[]} proofs
 * @param {any} taxonomy
 */
export function deriveChainsAndStatus(proofs, taxonomy) {
  const used = new Set(proofs.map((p) => p.chain));
  const chains = taxonomy.chains.map((c) => c.id).filter((id) => used.has(id));
  const status = proofs.some((p) => p.network === "mainnet") ? "mainnet" : "testnet";
  return { chains, status };
}

const andList = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * Compares the declared chains and status with what the proofs support.
 * @param {any} entry
 * @param {{ chains: string[], status: string }} derived
 * @param {any} taxonomy
 * @returns {Problem[]}
 */
export function consistencyProblems(entry, derived, taxonomy) {
  /** @type {Problem[]} */
  const problems = [];
  if (!jsonEqual(entry.chains, derived.chains)) {
    const on = andList(derived.chains.map((id) => chainLabel(taxonomy, id)));
    const value = `"chains": [${derived.chains.map((id) => `"${id}"`).join(", ")}]`;
    problems.push({ field: "chains", message: `Your proofs are on ${on}, but chains is ${code(entry.chains)}.`, fix: `Set ${code(value)}.` });
  }
  if (entry.status !== derived.status) {
    problems.push({
      field: "status",
      message: derived.status === "mainnet" ? `A proof is on a mainnet, but status is ${code(entry.status)}.` : `Every proof is on a testnet, but status is ${code(entry.status)}.`,
      fix: `Set ${code(`"status": "${derived.status}"`)}.`,
    });
  }
  return problems;
}

/**
 * Checks every proof of an entry, then whether its chains and status match.
 *
 * The match uses every declared proof. A listing passes only when every proof
 * passes, so at that point these are exactly the chains of the passing proofs,
 * and a team learns about a mismatch in the same run as a broken proof.
 *
 * getClient gives a network's clients in the order to ask them, or a single
 * client. parse and sleep are for tests.
 *
 * @param {{
 *   entry: any,
 *   taxonomy: any,
 *   getClient?: (config: any) => ProofClient | ProofClient[],
 *   parse?: Function,
 *   sleep?: (ms: number) => Promise<void>,
 * }} input
 * @returns {Promise<{ proofs: ProofResult[], consistency: Problem[] }>}
 */
export async function checkProofs({ entry, taxonomy, getClient = createClientFactory(), parse, sleep }) {
  const declared = Array.isArray(entry?.verification?.proofs) ? entry.verification.proofs : [];
  const proofs = await Promise.all(
    declared.map(async (proof, index) => {
      const label = proofLabel(proof, taxonomy);
      if (!isCheckableProof(proof, taxonomy)) {
        return { index, proof, label, status: "skipped", message: "Not checked until the format problems are fixed." };
      }
      const clients = [getClient(networkConfig(taxonomy, proof.chain, proof.network))].flat();
      const result =
        proof.type === "attribution"
          ? await checkAttribution({ proof, taxonomy, clients, ...(parse ? { parse } : {}), ...(sleep ? { sleep } : {}) })
          : await checkWallet({ proof, taxonomy, clients });
      return { index, proof, label, ...result };
    }),
  );

  const chainsValid = Array.isArray(entry?.chains) && typeof entry?.status === "string";
  const allCheckable = declared.length > 0 && declared.every((p) => isCheckableProof(p, taxonomy));
  const consistency = chainsValid && allCheckable ? consistencyProblems(entry, deriveChainsAndStatus(declared, taxonomy), taxonomy) : [];
  return { proofs, consistency };
}
