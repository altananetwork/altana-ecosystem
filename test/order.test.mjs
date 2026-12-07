import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareEntries, hasOwnDomain } from "../scripts/build-registry.mjs";

const team = (name, extra = {}) => ({ name, status: "testnet", ...extra });

describe("listing order", () => {
  it("knows a team's own domain from a free hosting subdomain", () => {
    assert.equal(hasOwnDomain(team("A", { website: "https://kattegat.xyz" })), true);
    assert.equal(hasOwnDomain(team("A", { website: "https://www.mandatemarkets.com/" })), true);
    assert.equal(hasOwnDomain(team("A", { website: "https://deck-ruddy.vercel.app" })), false);
    assert.equal(hasOwnDomain(team("A", { website: "https://someone.github.io/vouch/" })), false);
    assert.equal(hasOwnDomain(team("A", { website: "https://grabit.gana003.workers.dev" })), false);
    assert.equal(hasOwnDomain(team("A", { website: "https://github.com/someone/agent" })), false);
    assert.equal(hasOwnDomain(team("A", { website: "https://agent.duckdns.org/" })), false);
    assert.equal(hasOwnDomain(team("A")), false);
  });

  it("puts featured teams first, then own domains, then mainnet, then names", () => {
    const entries = [
      team("Zeta hosted mainnet", { website: "https://zeta.vercel.app", status: "mainnet" }),
      team("Beta own testnet", { website: "https://beta.xyz" }),
      team("Alpha own mainnet", { website: "https://alpha.xyz", status: "mainnet" }),
      team("Gamma hosted testnet", { website: "https://gamma.onrender.com" }),
      team("Featured second", { featured: true, featuredOrder: 2, website: "https://f2.vercel.app" }),
      team("Featured first", { featured: true, featuredOrder: 1 }),
    ];
    assert.deepEqual(entries.sort(compareEntries).map((e) => e.name), [
      "Featured first",
      "Featured second",
      "Alpha own mainnet",
      "Beta own testnet",
      "Zeta hosted mainnet",
      "Gamma hosted testnet",
    ]);
  });
});
