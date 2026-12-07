import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ADDRESS_PATTERN,
  APP_CODE_PATTERN,
  DOMAIN_METHODS,
  GITHUB_LOGIN_PATTERN,
  LIMITS,
  REQUIRED_FIELDS,
  SLUG_PATTERN,
  TOP_LEVEL_FIELDS,
  TX_PATTERN,
  VERIFICATION_FIELDS,
  X_PATTERN,
  copyIssues,
  effectiveVouch,
  isPublicHostname,
  proofLogin,
  validateEntry,
} from "../scripts/lib/validate.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkCoverFile, validateAll } from "../scripts/validate-all.mjs";
import { FILE, GOOD_SVG, TX, WALLET, assertCopy, goodEntry, schema, taxonomy } from "./helpers.mjs";

const run = (entry, options = {}) =>
  validateEntry({ entry, file: FILE, taxonomy, others: [], author: "lumen-dev", logoSvg: GOOD_SVG, ...options });

const allHints = [];
const expectProblem = (problems, field, hint) => {
  allHints.push(...problems.map((p) => `${p.message} ${p.fix}`));
  const match = problems.find((p) => p.field === field && `${p.message} ${p.fix}`.includes(hint));
  assert.ok(match, `expected a problem on ${field} mentioning "${hint}", got ${JSON.stringify(problems, null, 2)}`);
  assert.ok(match.fix.length > 0, "every problem has a fix");
};

describe("validateEntry", () => {
  it("passes a good entry", () => {
    assert.deepEqual(run(goodEntry()), []);
  });

  it("passes a good entry in local mode, with no author", () => {
    assert.deepEqual(run(goodEntry(), { author: null }), []);
  });

  it("passes every entry in the repo", () => {
    for (const { file, problems } of validateAll()) assert.deepEqual(problems, [], `${file} has problems`);
  });

  it("rejects something that is not an object", () => {
    expectProblem(run([]), null, "one JSON object");
    expectProblem(run(null), null, "one JSON object");
  });

  /** [name, change the entry, field, hint, options] */
  const cases = [
    ["slug must match the file name", (e) => (e.slug = "lumen"), "slug", "Name the file `entries/lumen.json`"],
    ["slug must be lowercase words", (e) => (e.slug = "Lumen_Labs"), "slug", "lowercase letters and digits"],
    ["slug is required", (e) => delete e.slug, "slug", '"slug": "lumen-labs"'],
    ["name is required", (e) => delete e.name, "name", "team's name"],
    ["name may not be blank", (e) => (e.name = "   "), "name", "at least 1"],
    ["name has a length limit", (e) => (e.name = "x".repeat(49)), "name", "48 characters or fewer"],
    ["description has a minimum", (e) => (e.description = "Too short"), "description", "at least 10"],
    ["description has a maximum", (e) => (e.description = "a".repeat(121)), "description", "120 characters or fewer"],
    ["description must be text", (e) => (e.description = 42), "description", "double quotes"],
    ["altanaUse has a maximum", (e) => (e.altanaUse = "a".repeat(161)), "altanaUse", "160 characters or fewer"],
    ["altanaUse is required", (e) => delete e.altanaUse, "altanaUse", "how you use Altana"],
    ["no em dash", (e) => (e.description = "Agents that trade — around the clock."), "description", "comma or a period"],
    ["no en dash", (e) => (e.altanaUse = "Agents pay 9–5 from their own wallets."), "altanaUse", "comma or a period"],
    ["no hyphen joining words", (e) => (e.description = "Agents that settle every trade on-chain."), "description", "`onchain`"],
    ["no hyphen joining words in altanaUse", (e) => (e.altanaUse = "Agents use non-custodial wallets for payments."), "altanaUse", "`non-custodial`"],
    ["who must be known", (e) => (e.who = "bots"), "who", "agent-platforms"],
    ["how may not be empty", (e) => (e.how = []), "how", "at least one"],
    ["how values must be known", (e) => (e.how = ["mining"]), "how", "Use only"],
    ["how values are listed once", (e) => (e.how = ["get-paid", "get-paid"]), "how", "once"],
    ["chains must be a list", (e) => (e.chains = "celo"), "chains", "list"],
    ["chains must be known", (e) => (e.chains = ["base"]), "chains", "Use only"],
    ["status must be known", (e) => (e.status = "beta"), "status", "`mainnet` or `testnet`"],
    ["website must be https", (e) => (e.website = "http://lumen.example"), "website", "`https://`"],
    ["website must be a domain name", (e) => (e.website = "https://203.0.113.7"), "website", "domain name"],
    ["website may not be localhost", (e) => (e.website = "https://localhost"), "website", "domain name"],
    ["website is required", (e) => delete e.website, "website", "Add your website"],
    ["app must be https", (e) => (e.app = "lumen.example/app"), "app", "`https://`"],
    ["docs must be https", (e) => (e.docs = "ftp://lumen.example"), "docs", "`https://`"],
    ["x is a handle without @", (e) => (e.x = "@lumenlabs"), "x", "without the @"],
    ["x has a length limit", (e) => (e.x = "a".repeat(16)), "x", "up to 15"],
    ["keywords have a count limit", (e) => (e.keywords = Array.from({ length: 11 }, (_, i) => `word${i}`)), "keywords", "10 or fewer"],
    ["keywords have a length", (e) => (e.keywords = ["x"]), "keywords", "2 to 32"],
    ["keywords are unique ignoring case", (e) => (e.keywords = ["Data", "data"]), "keywords", "once"],
    ["keywords must be a list", (e) => (e.keywords = "data"), "keywords", "list"],
    ["notes have a length limit", (e) => (e.notes = "n".repeat(1001)), "notes", "1000 characters or fewer"],
    ["unknown fields are rejected", (e) => (e.tagline = "Fast"), "tagline", "Remove it"],
    ["unknown verification fields are rejected", (e) => (e.verification.email = "a@b.c"), "verification.email", "Remove it"],
    ["logo must be at logos/<slug>.svg", (e) => (e.logo = "logos/other.svg"), "logo", "`logos/lumen-labs.svg`"],
    ["logo is required", (e) => delete e.logo, "logo", '"logo": "logos/lumen-labs.svg"'],
    ["verification is required", (e) => delete e.verification, "verification", "verification section"],
    ["verification.github is required", (e) => delete e.verification.github, "verification.github", "Set it to `lumen-dev`"],
    ["verification.github must be the author", (e) => (e.verification.github = "someone-else"), "verification.github", "opened this pull request"],
    ["verification.github must be a username", (e) => (e.verification.github = "-bad-"), "verification.github", "valid GitHub username"],
    ["verification.domain is required", (e) => delete e.verification.domain, "verification.domain", "`dns`, `file` or `github-org`"],
    ["verification.domain must be known", (e) => (e.verification.domain = "email"), "verification.domain", "`dns`, `file` or `github-org`"],
    ["githubOrg is required for github-org", (e) => (e.verification.domain = "github-org"), "verification.githubOrg", "GitHub organization"],
    ["githubOrg only goes with github-org", (e) => (e.verification.githubOrg = "lumen"), "verification.githubOrg", "only used with"],
    ["githubOrg must be a valid name", (e) => Object.assign(e.verification, { domain: "github-org", githubOrg: "../repos" }), "verification.githubOrg", "organization name"],
    ["at least one proof", (e) => delete e.verification.proofs, "verification.proofs", "at least one attribution or wallet proof"],
    ["proofs may not be empty", (e) => (e.verification.proofs = []), "verification.proofs", "at least one attribution or wallet proof"],
    ["at most six proofs", (e) => (e.verification.proofs = Array.from({ length: 7 }, () => ({ type: "wallet", chain: "celo", network: "mainnet", address: WALLET }))), "verification.proofs", "6 or fewer"],
    ["proof type must be known", (e) => (e.verification.proofs[0].type = "signature"), "verification.proofs[0].type", "`attribution` or `wallet`"],
    ["proof fields are required", (e) => delete e.verification.proofs[0].tx, "verification.proofs[0].tx", "Add `tx`"],
    ["proof fields are limited", (e) => (e.verification.proofs[1].appCode = "x"), "verification.proofs[1].appCode", "Remove it"],
    ["proof chain must be known", (e) => (e.verification.proofs[0].chain = "solana"), "verification.proofs[0].chain", "Use one of"],
    ["proof network must be known", (e) => (e.verification.proofs[0].network = "devnet"), "verification.proofs[0].network", "`mainnet` or `testnet`"],
    ["tx must be a hash", (e) => (e.verification.proofs[0].tx = "0x1234"), "verification.proofs[0].tx", "64 hex characters"],
    ["address must be an address", (e) => (e.verification.proofs[1].address = "lumen.eth"), "verification.proofs[1].address", "40 hex characters"],
    ["appCode has a format", (e) => (e.verification.proofs[0].appCode = "Lumen-Labs"), "verification.proofs[0].appCode", "lowercase letters, digits and underscores"],
    ["appCode may not be altana", (e) => (e.verification.proofs[0].appCode = "altana"), "verification.proofs[0].appCode", "your own app code"],
    ["appCode may not be altana_mcp", (e) => (e.verification.proofs[0].appCode = "altana_mcp"), "verification.proofs[0].appCode", "ALTANA_APP_CODE"],
    ["vouchedBy must be a maintainer", (e) => (e.verification.vouchedBy = "someone"), "verification.vouchedBy", "not an Altana maintainer"],
    ["featured is for maintainers", (e) => (e.featured = true), "featured", "Only the Altana team"],
    ["caseStudy is for maintainers", (e) => (e.caseStudy = "https://lumen.example/story"), "caseStudy", "Only the Altana team"],
    ["example is for maintainers", (e) => (e.example = true), "example", "Only the Altana team"],
    ["vouchedBy is for maintainers", (e) => (e.verification.vouchedBy = "gabonaut"), "verification.vouchedBy", "Only the Altana team"],
    ["featured must be a boolean", (e) => (e.featured = "yes"), "featured", "true or false"],
    ["cover is for maintainers", (e) => (e.cover = "covers/lumen-labs.png"), "cover", "Only the Altana team"],
    ["cover is named after the slug", (e) => (e.cover = "covers/other-team.png"), "cover", "`covers/lumen-labs.png`"],
    ["cover is a raster image", (e) => (e.cover = "covers/lumen-labs.svg"), "cover", "`covers/lumen-labs.png`"],
    ["featuredOrder is for maintainers", (e) => Object.assign(e, { featured: true, featuredOrder: 1 }), "featuredOrder", "Only the Altana team"],
    ["hackathons is for maintainers", (e) => (e.hackathons = ["agents-open-for-business"]), "hackathons", "Only the Altana team"],
    ["a picture logo is for maintainers", (e) => (e.logo = "logos/lumen-labs.png"), "logo", "Only the Altana team can use a picture"],
    ["Other for who needs its words", (e) => (e.who = "other"), "whoOther", "a few words"],
    ["Other for how needs its words", (e) => e.how.push("other"), "howOther", "a few words"],
    ["whoOther is only for Other", (e) => (e.whoOther = "Payment networks"), "whoOther", "pick `other`"],
    ["howOther is only for Other", (e) => (e.howOther = "Run auctions"), "howOther", "pick `other`"],
    ["whoOther is short", (e) => Object.assign(e, { who: "other", whoOther: "ab" }), "whoOther", "at least 3"],
    ["whoOther is a few words", (e) => Object.assign(e, { who: "other", whoOther: "x".repeat(41) }), "whoOther", "40 characters or fewer"],
    ["whoOther holds no mention or link", (e) => Object.assign(e, { who: "other", whoOther: "@team see https://x.y" }), "whoOther", "letters, digits, spaces"],
    ["howOther has no hyphens", (e) => Object.assign(e, { how: ["other"], howOther: "Run on-chain auctions" }), "howOther", "no dashes or hyphens"],
  ];

  it("accepts a featured order and a picture logo from a maintainer", () => {
    const entry = { ...goodEntry(), featured: true, featuredOrder: 2, logo: "logos/lumen-labs.webp", verification: { vouchedBy: "gabonaut" } };
    assert.deepEqual(run(entry, { author: "gabonaut", logoSvg: null }), []);
  });

  it("accepts a hackathon from a maintainer, and only one from taxonomy.json", () => {
    const entry = { ...goodEntry(), hackathons: ["agents-open-for-business"] };
    entry.verification.github = "gabonaut";
    assert.deepEqual(run(entry, { author: "gabonaut" }), []);
    expectProblem(run({ ...entry, hackathons: [] }, { author: "gabonaut" }), "hackathons", "at least one hackathon");
    expectProblem(run({ ...entry, hackathons: "agents-open-for-business" }, { author: "gabonaut" }), "hackathons", "at least one hackathon");
    expectProblem(run({ ...entry, hackathons: ["build-week"] }, { author: "gabonaut" }), "hackathons", "not a hackathon in taxonomy.json");
    expectProblem(run({ ...entry, hackathons: ["agents-open-for-business", "agents-open-for-business"] }, { author: "gabonaut" }), "hackathons", "listed twice");
  });

  it("lets a maintainer edit a team's listing and keep the team's own proof", () => {
    const previous = goodEntry();
    const entry = { ...goodEntry(), hackathons: ["agents-open-for-business"] };
    assert.deepEqual(run(entry, { author: "gabonaut", previous }), []);
    const changed = { ...entry, verification: { ...entry.verification, github: "someone-else" } };
    expectProblem(run(changed, { author: "gabonaut", previous }), "verification.github", "opened this pull request");
    expectProblem(run(entry, { author: "gabonaut" }), "verification.github", "opened this pull request");
  });

  it("lets a team keep the hackathon the Altana team set", () => {
    const previous = { ...goodEntry(), hackathons: ["agents-open-for-business"] };
    assert.deepEqual(run({ ...previous, description: "Research agents that buy market data, now with alerts." }, { previous }), []);
  });

  it("needs a whole featuredOrder, and only with featured", () => {
    expectProblem(run({ ...goodEntry(), featured: true, featuredOrder: 1.5 }, { author: "gabonaut" }), "featuredOrder", "without quotes");
    expectProblem(run({ ...goodEntry(), featuredOrder: 1 }, { author: "gabonaut" }), "featuredOrder", "Set `featured` to true");
  });

  it("accepts Other with its words", () => {
    const entry = { ...goodEntry(), who: "other", whoOther: "Payment networks", how: ["pay-for-services", "other"], howOther: "Settle invoices" };
    assert.deepEqual(run(entry), []);
  });

  for (const [name, change, field, hint] of cases) {
    it(name, () => {
      const entry = goodEntry();
      change(entry);
      expectProblem(run(entry), field, hint);
    });
  }

  it("needs the logo file to exist", () => {
    expectProblem(run(goodEntry(), { logoSvg: null }), "logo", "Add your logo as an SVG file");
  });

  it("checks the logo file", () => {
    expectProblem(run(goodEntry(), { logoSvg: "<svg><script>alert(1)</script></svg>" }), "logo", "`<script>`");
  });

  it("matches verification.github to the author ignoring case", () => {
    const entry = goodEntry();
    entry.verification.github = "Lumen-Dev";
    assert.deepEqual(run(entry), []);
  });

  it("does not need website, logo, domain or proofs for a vouched entry", () => {
    const entry = goodEntry();
    delete entry.website;
    delete entry.logo;
    entry.verification = { vouchedBy: "dhernz" };
    assert.deepEqual(run(entry, { author: "gabonaut", logoSvg: null }), []);
    assert.deepEqual(run(entry, { author: null, logoSvg: null }), []);
  });

  it("lets a maintainer set maintainer only fields", () => {
    const entry = { ...goodEntry(), featured: true, example: true, caseStudy: "https://lumen.example/story", cover: "covers/lumen-labs.webp" };
    entry.verification.github = "gabonaut";
    assert.deepEqual(run(entry, { author: "GABONAUT" }), []);
  });

  it("lets a team keep maintainer only fields the Altana team set before", () => {
    const previous = { ...goodEntry(), featured: true };
    const entry = { ...goodEntry(), featured: true, description: "Research agents that buy market data, now with alerts." };
    assert.deepEqual(run(entry, { previous }), []);
    expectProblem(run({ ...entry, example: true }, { previous }), "example", "Only the Altana team");
  });

  it("skips maintainer only rules when no author is known", () => {
    assert.deepEqual(run({ ...goodEntry(), featured: true }, { author: null }), []);
  });

  it("rejects an app code another entry uses", () => {
    const other = goodEntry();
    other.slug = "other-team";
    other.verification.proofs = [{ type: "attribution", chain: "celo", network: "mainnet", appCode: "lumen_labs", tx: TX }];
    expectProblem(run(goodEntry(), { others: [{ file: "entries/other-team.json", entry: other }] }), "verification.proofs[0].appCode", "already used by `other-team`");
  });

  it("rejects a wallet another entry uses", () => {
    const other = goodEntry();
    other.slug = "other-team";
    other.verification.proofs = [{ type: "wallet", chain: "bnb-chain", network: "mainnet", address: WALLET.toUpperCase().replace("0X", "0x") }];
    expectProblem(run(goodEntry(), { others: [{ file: "entries/other-team.json", entry: other }] }), "verification.proofs[1].address", "already the proof for `other-team`");
  });

  it("rejects a slug another entry file uses", () => {
    const other = goodEntry();
    expectProblem(run(goodEntry(), { others: [{ file: "entries/lumen-labs-old.json", entry: other }] }), "slug", "Another entry already uses");
  });

  it("does not compare an entry with its own file", () => {
    assert.deepEqual(run(goodEntry(), { others: [{ file: FILE, entry: goodEntry() }] }), []);
  });

  it("writes every hint in plain copy", () => {
    assert.ok(allHints.length > 50);
    for (const hint of allHints) assertCopy(hint);
  });
});

describe("effectiveVouch", () => {
  const maintainers = taxonomy.maintainers;
  const entry = { verification: { vouchedBy: "gabonaut" } };
  it("counts a vouch from a maintainer's pull request or offline", () => {
    assert.equal(effectiveVouch({ entry, author: "dhernz", maintainers }), "gabonaut");
    assert.equal(effectiveVouch({ entry, author: null, maintainers }), "gabonaut");
  });
  it("does not count a vouch a team added", () => {
    assert.equal(effectiveVouch({ entry, author: "lumen-dev", maintainers }), null);
  });
  it("counts a vouch a team left as it was", () => {
    assert.equal(effectiveVouch({ entry, author: "lumen-dev", maintainers, previous: entry }), "gabonaut");
  });
});

describe("helpers", () => {
  it("finds copy problems", () => {
    assert.deepEqual(copyIssues("Agents pay onchain."), { dashes: false, joined: [] });
    assert.deepEqual(copyIssues("Agents pay on-chain — fast."), { dashes: true, joined: ["on-chain"] });
  });
  it("knows public hostnames", () => {
    assert.ok(isPublicHostname("example.com"));
    assert.ok(isPublicHostname("lumen.example"));
    assert.ok(isPublicHostname("xn--bcher-kva.example"));
    assert.ok(!isPublicHostname("localhost"));
    assert.ok(!isPublicHostname("10.0.0.1"));
    assert.ok(!isPublicHostname("[::1]"));
  });
});

describe("schema/entry.schema.json matches the checks", () => {
  const p = schema.properties;
  const v = p.verification.properties;
  const [attribution, wallet] = v.proofs.items.oneOf;
  it("has the same fields", () => {
    assert.deepEqual(Object.keys(p).sort(), [...TOP_LEVEL_FIELDS].sort());
    assert.deepEqual(schema.required.sort(), [...REQUIRED_FIELDS].sort());
    assert.deepEqual(Object.keys(v).sort(), [...VERIFICATION_FIELDS].sort());
  });
  it("has the same limits", () => {
    assert.equal(p.slug.maxLength, LIMITS.slug.max);
    for (const field of ["name", "description", "altanaUse"]) {
      assert.equal(p[field].minLength, LIMITS[field].min, field);
      assert.equal(p[field].maxLength, LIMITS[field].max, field);
    }
    assert.equal(p.keywords.maxItems, LIMITS.keywords.maxItems);
    assert.equal(p.keywords.items.minLength, LIMITS.keywords.min);
    assert.equal(p.keywords.items.maxLength, LIMITS.keywords.max);
    assert.equal(p.notes.maxLength, LIMITS.notes.max);
    assert.equal(v.proofs.minItems, LIMITS.proofs.min);
    assert.equal(v.proofs.maxItems, LIMITS.proofs.max);
  });
  it("has the same patterns", () => {
    assert.equal(p.slug.pattern, SLUG_PATTERN.source);
    assert.equal(p.x.pattern, X_PATTERN.source);
    assert.equal(v.github.pattern, GITHUB_LOGIN_PATTERN.source);
    assert.equal(attribution.properties.appCode.pattern, APP_CODE_PATTERN.source);
    assert.equal(attribution.properties.tx.pattern, TX_PATTERN.source);
    assert.equal(wallet.properties.address.pattern, ADDRESS_PATTERN.source);
  });
  it("has the same values as taxonomy.json", () => {
    const ids = (list) => list.map((item) => item.id);
    assert.deepEqual(p.who.enum, ids(taxonomy.who));
    assert.deepEqual(p.how.items.enum, ids(taxonomy.how));
    assert.deepEqual(p.chains.items.enum, ids(taxonomy.chains));
    assert.deepEqual(p.status.enum, ids(taxonomy.statuses));
    assert.deepEqual(p.hackathons.items.enum, ids(taxonomy.hackathons));
    assert.deepEqual(v.domain.enum, [...DOMAIN_METHODS]);
    assert.deepEqual(v.vouchedBy.enum, taxonomy.maintainers);
    assert.deepEqual(attribution.properties.chain.enum, ids(taxonomy.chains));
  });
});

describe("cover files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "covers-"));
  fs.mkdirSync(path.join(root, "covers"));
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  it("accepts an image that matches its name", () => {
    fs.writeFileSync(path.join(root, "covers/lumen-labs.png"), PNG);
    assert.deepEqual(checkCoverFile("covers/lumen-labs.png", root), []);
  });

  it("reports a missing cover", () => {
    expectProblem(checkCoverFile("covers/missing.png", root), "cover", "Add the image");
  });

  it("reports a cover saved in another format", () => {
    fs.writeFileSync(path.join(root, "covers/lumen-labs.jpg"), PNG);
    expectProblem(checkCoverFile("covers/lumen-labs.jpg", root), "cover", "format its name ends with");
  });

  it("reports a cover over 1 MB", () => {
    fs.writeFileSync(path.join(root, "covers/big.png"), Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]));
    expectProblem(checkCoverFile("covers/big.png", root), "cover", "1 MB or less");
  });
});

describe("whose domain proof counts", () => {
  const maintainers = taxonomy.maintainers;
  const previous = goodEntry();
  it("is the team's when a maintainer keeps verification.github", () => {
    assert.equal(proofLogin({ entry: goodEntry(), author: "gabonaut", maintainers, previous }), "lumen-dev");
  });
  it("is the author's otherwise", () => {
    assert.equal(proofLogin({ entry: goodEntry(), author: "gabonaut", maintainers }), "gabonaut");
    assert.equal(proofLogin({ entry: goodEntry(), author: "lumen-dev", maintainers, previous }), "lumen-dev");
    assert.equal(proofLogin({ entry: goodEntry(), author: "stranger", maintainers, previous }), "stranger");
  });
  it("is verification.github when no author is known", () => {
    assert.equal(proofLogin({ entry: goodEntry(), author: null, maintainers }), "lumen-dev");
  });
});
