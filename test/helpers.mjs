/**
 * Fixtures and fakes shared by the tests. Nothing here touches the network.
 */
import assert from "node:assert/strict";
import fs from "node:fs";

export const taxonomy = JSON.parse(fs.readFileSync(new URL("../taxonomy.json", import.meta.url), "utf8"));
export const schema = JSON.parse(fs.readFileSync(new URL("../schema/entry.schema.json", import.meta.url), "utf8"));

export const GOOD_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#123456"/></svg>';
export const TX = `0x${"ab".repeat(32)}`;
export const WALLET = `0x${"12".repeat(20)}`;

/** A made up team whose entry passes every format rule. */
export function goodEntry() {
  return {
    $schema: "../schema/entry.schema.json",
    slug: "lumen-labs",
    name: "Lumen Labs",
    description: "Research agents that buy market data and pay per request.",
    altanaUse: "Each research agent pays for data from its own Smart Agentic Wallet with a daily limit.",
    who: "agent-apps",
    how: ["pay-for-services"],
    chains: ["bnb-chain", "celo"],
    status: "mainnet",
    website: "https://www.lumen.example",
    x: "lumenlabs",
    logo: "logos/lumen-labs.svg",
    keywords: ["market data", "x402"],
    verification: {
      github: "lumen-dev",
      domain: "dns",
      proofs: [
        { type: "attribution", chain: "bnb-chain", network: "mainnet", appCode: "lumen_labs", tx: TX },
        { type: "wallet", chain: "celo", network: "testnet", address: WALLET },
      ],
    },
  };
}

export const FILE = "entries/lumen-labs.json";

/** A response like fetch returns. */
export function respond(body, { status = 200, headers = {} } = {}) {
  const text = typeof body === "string" || body === null ? body : JSON.stringify(body);
  return new Response(text, { status, headers });
}

/**
 * A fetch that answers from a list of routes: [test, answer] where test is a
 * string the URL must start with, or a function of the URL, and answer is a
 * Response, an Error to throw, or a function returning either.
 */
export function fakeFetch(routes) {
  const calls = [];
  const fn = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    for (const [test, answer] of routes) {
      const hit = typeof test === "function" ? test(url, init) : url.startsWith(test);
      if (!hit) continue;
      const value = typeof answer === "function" ? await answer(url, init) : answer;
      if (value instanceof Error) throw value;
      return value instanceof Response ? value : respond(value);
    }
    throw new Error(`No fake route for ${url}`);
  };
  fn.calls = calls;
  return fn;
}

/** A network error the way undici reports one. */
export function networkError(codeName = "ECONNREFUSED") {
  const err = new TypeError("fetch failed");
  err.cause = { code: codeName };
  return err;
}

/** A viem error with a name, like TransactionNotFoundError. */
export function namedError(name, message = name) {
  const err = new Error(message);
  err.name = name;
  return err;
}

/**
 * A fake viem public client. Any option can also be a function of the call
 * number (0 for the first call to that method), for an RPC whose answer
 * changes between tries, like forno answering null and then the receipt.
 * @param {{ tx?: any, receipt?: any, keys?: any, txError?: any, receiptError?: any, readError?: any }} options
 */
export function fakeClient({ tx, receipt, keys, txError, receiptError, readError } = {}) {
  const calls = [];
  const answer = (name, args, value, error) => {
    const n = calls.filter(([called]) => called === name).length;
    calls.push([name, args]);
    const err = typeof error === "function" ? error(n) : error;
    if (err) throw err;
    return typeof value === "function" ? value(n) : value;
  };
  return {
    calls,
    async getTransaction(args) {
      return answer("getTransaction", args, tx, txError);
    },
    async getTransactionReceipt(args) {
      return answer("getTransactionReceipt", args, receipt, receiptError);
    },
    async readContract(args) {
      return answer("readContract", args, keys, readError);
    },
  };
}

/** A sleep that returns at once and keeps the waits it was asked for. */
export function fakeSleep() {
  const waits = [];
  const sleep = async (ms) => {
    waits.push(ms);
  };
  sleep.waits = waits;
  return sleep;
}

/**
 * Asserts a human readable string follows the copy rules. Code spans, URLs
 * and file names are allowed to have hyphens; prose is not.
 * @param {string} text
 */
export function assertCopy(text) {
  const prose = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\S+@\S+\.\S+/g, " ");
  assert.doesNotMatch(prose, /[‒–—―]/, `em or en dash in: ${text}`);
  assert.doesNotMatch(prose, /\p{L}-\p{L}/u, `hyphen joining words in: ${text}`);
  assert.doesNotMatch(prose, /\bAI agents?\b/i, `say agents, not AI agents: ${text}`);
  assert.doesNotMatch(prose, /KeyStore/, `write Keystore: ${text}`);
  assert.doesNotMatch(prose, /·/, `no middle dot separators: ${text}`);
  assert.doesNotMatch(prose, /smart agentic wallet/, `Smart Agentic Wallet takes title case: ${text}`);
}
