import { attributionTag } from "@altananetwork/sdk";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  KEYSTORE_ABI,
  RETRY_DELAYS_MS,
  checkAttribution,
  checkProofs,
  checkWallet,
  consistencyProblems,
  createClientFactory,
  deriveChainsAndStatus,
} from "../scripts/lib/proofs.mjs";
import { TX, WALLET, assertCopy, fakeClient, fakeSleep, goodEntry, namedError, taxonomy } from "./helpers.mjs";

const copyOk = (result) => assertCopy(`${result.message} ${result.fix ?? ""}`);
const attribution = { type: "attribution", chain: "bnb-chain", network: "mainnet", appCode: "lumen_labs", tx: TX };
const wallet = { type: "wallet", chain: "celo", network: "testnet", address: WALLET };

/** A call's data with a real SDK tag on the end. */
const tagged = (codes) => `0xa9059cbb${"00".repeat(64)}${attributionTag(codes).slice(2)}`;
const mined = (input) => ({ hash: TX, blockNumber: 123n, input });

describe("attribution proof", () => {
  /** Runs the check with a sleep that returns at once. */
  const check = (clients, sleep = fakeSleep()) => checkAttribution({ proof: attribution, taxonomy, clients, sleep });
  const good = () => ({ tx: mined(tagged(["altana", "lumen_labs"])), receipt: { status: "success" } });

  it("passes for a successful transaction tagged altana and the app code", async () => {
    const client = fakeClient(good());
    const sleep = fakeSleep();
    const result = await check([client], sleep);
    assert.equal(result.status, "pass", JSON.stringify(result));
    assert.deepEqual(client.calls.map(([name]) => name), ["getTransaction", "getTransactionReceipt"]);
    assert.equal(client.calls[0][1].hash, TX.toLowerCase());
    assert.deepEqual(sleep.waits, []);
    copyOk(result);
  });

  it("finds the tag in the middle of a relayed transaction's input", async () => {
    const wrapped = `0x12345678${tagged(["altana", "lumen_labs"]).slice(2)}${"00".repeat(40)}`;
    const client = fakeClient({ tx: mined(wrapped), receipt: { status: "success" } });
    assert.equal((await check([client])).status, "pass");
  });

  it("fails when every RPC says the transaction is not found, on every try", async () => {
    for (const make of [() => fakeClient({ txError: namedError("TransactionNotFoundError") }), () => fakeClient({ tx: null })]) {
      for (const clients of [[make()], [make(), make()]]) {
        const sleep = fakeSleep();
        const result = await check(clients, sleep);
        assert.equal(result.status, "fail");
        assert.match(result.message, /not found on BNB Chain mainnet/);
        assert.deepEqual(sleep.waits, [...RETRY_DELAYS_MS]);
        for (const client of clients) assert.equal(client.calls.length, RETRY_DELAYS_MS.length + 1);
        copyOk(result);
      }
    }
  });

  it("passes when the receipt appears on a later try", async () => {
    // forno answers null, or viem's not found error for null, for a confirmed transaction.
    const variants = [
      { receipt: (n) => (n < 2 ? null : { status: "success" }) },
      { receiptError: (n) => (n < 2 ? namedError("TransactionReceiptNotFoundError") : undefined), receipt: { status: "success" } },
    ];
    for (const variant of variants) {
      const client = fakeClient({ tx: mined(tagged(["altana", "lumen_labs"])), ...variant });
      const sleep = fakeSleep();
      const result = await check([client], sleep);
      assert.equal(result.status, "pass", JSON.stringify(result));
      assert.deepEqual(sleep.waits, RETRY_DELAYS_MS.slice(0, 2));
      assert.equal(client.calls.filter(([name]) => name === "getTransactionReceipt").length, 3);
    }
  });

  it("passes when the transaction appears on a later try", async () => {
    const variants = [
      { txError: (n) => (n === 0 ? namedError("TransactionNotFoundError") : undefined), tx: mined(tagged(["altana", "lumen_labs"])) },
      { tx: (n) => (n === 0 ? null : n === 1 ? { input: "0x", blockNumber: null } : mined(tagged(["altana", "lumen_labs"]))) },
    ];
    for (const variant of variants) {
      const sleep = fakeSleep();
      const result = await check([fakeClient({ receipt: { status: "success" }, ...variant })], sleep);
      assert.equal(result.status, "pass", JSON.stringify(result));
      assert.ok(sleep.waits.length >= 1);
    }
  });

  it("asks the fallback RPC when the first has no answer, without waiting", async () => {
    const misses = [
      fakeClient({ tx: mined("0x"), receipt: null }),
      fakeClient({ tx: mined("0x"), receiptError: namedError("TransactionReceiptNotFoundError") }),
      fakeClient({ tx: { input: "0x", blockNumber: null } }),
      fakeClient({ txError: namedError("TransactionNotFoundError") }),
      fakeClient({ txError: namedError("HttpRequestError", "HTTP request failed.") }),
    ];
    for (const first of misses) {
      const fallback = fakeClient(good());
      const sleep = fakeSleep();
      const result = await check([first, fallback], sleep);
      assert.equal(result.status, "pass", JSON.stringify(result));
      assert.deepEqual(sleep.waits, []);
      assert.equal(fallback.calls.length, 2);
    }
  });

  it("is an error, not a fail, when one RPC does not find it and the other can not be reached", async () => {
    const missing = () => fakeClient({ tx: null });
    const down = () => fakeClient({ txError: namedError("HttpRequestError", "HTTP request failed.") });
    for (const clients of [[missing(), down()], [down(), missing()]]) {
      const sleep = fakeSleep();
      const result = await check(clients, sleep);
      assert.equal(result.status, "error");
      assert.match(result.message, /^One RPC did not find transaction .* on BNB Chain mainnet, and the other could not be reached: HttpRequestError\.$/);
      assert.deepEqual(sleep.waits, [...RETRY_DELAYS_MS]);
      copyOk(result);
    }
  });

  it("fails when the transaction reverted", async () => {
    const client = fakeClient({ tx: mined(tagged(["altana", "lumen_labs"])), receipt: { status: "reverted" } });
    const result = await check([client]);
    assert.equal(result.status, "fail");
    copyOk(result);
  });

  it("fails when there is no tag", async () => {
    const client = fakeClient({ tx: mined("0xa9059cbb"), receipt: { status: "success" } });
    const result = await check([client]);
    assert.equal(result.status, "fail");
    assert.match(result.fix, /createClient\(\{ appCode: "lumen_labs" \}\)/);
    copyOk(result);
  });

  it("fails when the tag lacks altana", async () => {
    const client = fakeClient({ tx: mined(tagged(["lumen_labs"])), receipt: { status: "success" } });
    const result = await check([client]);
    assert.equal(result.status, "fail");
    assert.match(result.message, /does not include `altana`/);
    copyOk(result);
  });

  it("fails when the tag has another app code", async () => {
    const client = fakeClient({ tx: mined(tagged(["altana", "someone_else"])), receipt: { status: "success" } });
    const result = await check([client]);
    assert.equal(result.status, "fail");
    assert.match(result.message, /`someone_else`, not `lumen_labs`/);
    copyOk(result);
  });

  it("is an error when no RPC can answer, without waiting", async () => {
    const http = namedError("HttpRequestError", "HTTP request failed.");
    const cases = [
      [fakeClient({ txError: http })],
      [fakeClient({ tx: mined("0x"), receiptError: namedError("TimeoutError") })],
      [fakeClient({ txError: http }), fakeClient({ txError: namedError("TimeoutError") })],
    ];
    for (const clients of cases) {
      const sleep = fakeSleep();
      const result = await check(clients, sleep);
      assert.equal(result.status, "error");
      assert.match(result.message, /^Could not reach the BNB Chain mainnet RPC: /);
      assert.deepEqual(sleep.waits, []);
      copyOk(result);
    }
  });

  it("is an error, not a fail, while the transaction stays pending", async () => {
    const cases = [
      [fakeClient({ tx: { input: "0x", blockNumber: null } })],
      [fakeClient({ tx: mined("0x"), receiptError: namedError("TransactionReceiptNotFoundError") })],
      [fakeClient({ tx: mined("0x"), receipt: null }), fakeClient({ tx: null })],
      // Seen once without a block, then not found: still not a fail.
      [fakeClient({ tx: (n) => (n === 0 ? { input: "0x", blockNumber: null } : null) })],
    ];
    for (const clients of cases) {
      const sleep = fakeSleep();
      const result = await check(clients, sleep);
      assert.equal(result.status, "error");
      assert.match(result.message, /is not confirmed yet/);
      assert.deepEqual(sleep.waits, [...RETRY_DELAYS_MS]);
      copyOk(result);
    }
  });

  it("waits a few seconds in all before deciding", () => {
    const total = RETRY_DELAYS_MS.reduce((a, b) => a + b, 0);
    assert.ok(RETRY_DELAYS_MS.length >= 2 && total <= 10_000, `${total} ms`);
  });
});

describe("wallet proof", () => {
  it("passes with at least one key, reading the network's Keystore", async () => {
    const client = fakeClient({ keys: [`0x${"01".repeat(32)}`, `0x${"02".repeat(32)}`] });
    const result = await checkWallet({ proof: wallet, taxonomy, clients: [client] });
    assert.equal(result.status, "pass");
    assert.match(result.message, /2 active keys in the Keystore on Celo testnet/);
    const [, args] = client.calls[0];
    assert.equal(args.address, taxonomy.chains[2].networks.testnet.keyStore.toLowerCase());
    assert.equal(args.functionName, "getKeys");
    assert.deepEqual(args.args, [WALLET.toLowerCase()]);
    assert.equal(args.abi, KEYSTORE_ABI);
    copyOk(result);
  });

  it("fails with no keys", async () => {
    const result = await checkWallet({ proof: wallet, taxonomy, clients: [fakeClient({ keys: [] })] });
    assert.equal(result.status, "fail");
    assert.match(result.fix, /Smart Agentic Wallet/);
    copyOk(result);
  });

  it("asks the fallback RPC when the first can not answer", async () => {
    const first = fakeClient({ readError: namedError("HttpRequestError") });
    const result = await checkWallet({ proof: wallet, taxonomy, clients: [first, fakeClient({ keys: [`0x${"01".repeat(32)}`] })] });
    assert.equal(result.status, "pass");
    assert.equal(first.calls.length, 1);
  });

  it("is an error when no RPC can answer", async () => {
    for (const clients of [[fakeClient({ readError: namedError("HttpRequestError") })], [fakeClient({ readError: namedError("HttpRequestError") }), fakeClient({ readError: namedError("TimeoutError") })]]) {
      const result = await checkWallet({ proof: wallet, taxonomy, clients });
      assert.equal(result.status, "error");
      assert.match(result.message, /HttpRequestError/);
      copyOk(result);
    }
  });
});

describe("RPC clients", () => {
  const net = (chain, network) => taxonomy.chains.find((c) => c.id === chain).networks[network];

  it("asks Celo mainnet's forno first, then a fallback RPC", () => {
    const celo = net("celo", "mainnet");
    assert.equal(celo.rpc, "https://forno.celo.org");
    assert.ok(celo.fallbackRpc && celo.fallbackRpc !== celo.rpc);
  });

  it("has an https rpc for every network, and a different https fallbackRpc where set", () => {
    for (const chain of taxonomy.chains) {
      for (const [network, config] of Object.entries(chain.networks)) {
        assert.match(config.rpc, /^https:\/\/[^/\s]+/, `${chain.id} ${network}`);
        if ("fallbackRpc" in config) {
          assert.match(config.fallbackRpc, /^https:\/\/[^/\s]+/, `${chain.id} ${network}`);
          assert.notEqual(config.fallbackRpc, config.rpc, `${chain.id} ${network}`);
        }
      }
    }
  });

  it("makes one client per RPC, in the order to ask them, and reuses them", () => {
    const getClient = createClientFactory();
    const celo = getClient(net("celo", "mainnet"));
    assert.equal(celo.length, 2);
    assert.equal(getClient(net("bnb-chain", "mainnet")).length, 1);
    assert.deepEqual(getClient(net("celo", "mainnet")), celo);
    assert.equal(getClient({ rpc: "https://a.example", fallbackRpc: "https://a.example" }).length, 1);
    for (const client of celo) assert.equal(typeof client.getTransactionReceipt, "function");
  });
});

describe("chains and status", () => {
  it("derives unique chains in taxonomy order", () => {
    const proofs = [
      { chain: "celo", network: "testnet" },
      { chain: "bnb-chain", network: "testnet" },
      { chain: "celo", network: "testnet" },
    ];
    assert.deepEqual(deriveChainsAndStatus(proofs, taxonomy), { chains: ["bnb-chain", "celo"], status: "testnet" });
  });

  it("is mainnet when any proof is on a mainnet", () => {
    const proofs = [
      { chain: "ethereum", network: "testnet" },
      { chain: "celo", network: "mainnet" },
    ];
    assert.deepEqual(deriveChainsAndStatus(proofs, taxonomy), { chains: ["ethereum", "celo"], status: "mainnet" });
  });

  it("says what to set when the entry does not match", () => {
    const problems = consistencyProblems({ chains: ["celo", "bnb-chain"], status: "testnet" }, { chains: ["bnb-chain", "celo"], status: "mainnet" }, taxonomy);
    assert.equal(problems.length, 2);
    assert.match(problems[0].fix, /"chains": \["bnb-chain", "celo"\]/);
    assert.match(problems[0].message, /BNB Chain and Celo/);
    assert.match(problems[1].fix, /"status": "mainnet"/);
    for (const p of problems) copyOk(p);
  });

  it("finds no problem when the entry matches", () => {
    assert.deepEqual(consistencyProblems({ chains: ["celo"], status: "testnet" }, { chains: ["celo"], status: "testnet" }, taxonomy), []);
  });
});

describe("checkProofs", () => {
  const clients = {
    56: fakeClient({ tx: mined(tagged(["altana", "lumen_labs"])), receipt: { status: "success" } }),
    11142220: fakeClient({ keys: [`0x${"01".repeat(32)}`] }),
  };
  const getClient = (config) => clients[config.chainId];

  it("checks every proof on its own network and matches chains and status", async () => {
    const { proofs, consistency } = await checkProofs({ entry: goodEntry(), taxonomy, getClient });
    assert.deepEqual(proofs.map((p) => [p.label, p.status]), [
      ["Attribution on BNB Chain mainnet", "pass"],
      ["Wallet on Celo testnet", "pass"],
    ]);
    assert.deepEqual(consistency, []);
  });

  it("reports a mismatch in the same run as the proofs", async () => {
    const entry = { ...goodEntry(), chains: ["celo"], status: "testnet" };
    const { consistency } = await checkProofs({ entry, taxonomy, getClient });
    assert.deepEqual(consistency.map((p) => p.field), ["chains", "status"]);
  });

  it("asks a network's RPCs in order, like forno then the fallback on Celo mainnet", async () => {
    const entry = goodEntry();
    entry.verification.proofs = [{ type: "attribution", chain: "celo", network: "mainnet", appCode: "lumen_labs", tx: TX }];
    entry.chains = ["celo"];
    const forno = fakeClient({ tx: mined(tagged(["altana", "lumen_labs"])), receipt: null });
    const fallback = fakeClient({ tx: mined(tagged(["altana", "lumen_labs"])), receipt: { status: "success" } });
    const sleep = fakeSleep();
    const { proofs, consistency } = await checkProofs({ entry, taxonomy, getClient: (config) => (config.chainId === 42220 ? [forno, fallback] : []), sleep });
    assert.deepEqual(proofs.map((p) => [p.label, p.status]), [["Attribution on Celo mainnet", "pass"]]);
    assert.deepEqual(consistency, []);
    assert.deepEqual(sleep.waits, []);
    assert.equal(forno.calls.length, 2);
  });

  it("skips a proof with format problems", async () => {
    const entry = goodEntry();
    entry.verification.proofs[0].tx = "0x12";
    const { proofs, consistency } = await checkProofs({ entry, taxonomy, getClient });
    assert.equal(proofs[0].status, "skipped");
    assert.equal(proofs[1].status, "pass");
    assert.deepEqual(consistency, []);
  });
});
