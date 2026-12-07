import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkEntry, worstOutcome } from "../scripts/lib/check.mjs";
import { buildMarker, parseMarker, renderLimitComment, renderReport } from "../scripts/lib/report.mjs";
import { code } from "../scripts/lib/util.mjs";
import { FILE, GOOD_SVG, assertCopy, fakeClient, fakeFetch, goodEntry, respond, taxonomy } from "./helpers.mjs";

const result = (overrides = {}) => ({
  file: FILE,
  slug: "lumen-labs",
  vouchedBy: null,
  format: [],
  domain: { status: "pass", method: "file", message: "Found it." },
  proofs: [{ index: 0, label: "Wallet on Celo mainnet", status: "pass", message: "The wallet has 1 active key." }],
  consistency: [],
  outcome: "pass",
  ...overrides,
});

describe("marker", () => {
  it("round trips", () => {
    const marker = buildMarker("fail", ["lumen-labs"]);
    assert.equal(marker, "<!-- altana-ecosystem-check result=fail slug=lumen-labs -->");
    assert.deepEqual(parseMarker(`${marker}\n## Listing check failed`), { result: "fail", slugs: ["lumen-labs"] });
  });
  it("keeps only safe slug characters", () => {
    assert.equal(buildMarker("pass", ["a --> result=fail", "b"]), "<!-- altana-ecosystem-check result=pass slug=a-resultfail,b -->");
    assert.equal(buildMarker("error", []), "<!-- altana-ecosystem-check result=error slug=unknown -->");
  });
  it("reads only the first line", () => {
    assert.equal(parseMarker(`hello\n${buildMarker("fail", ["x"])}`), null);
    assert.equal(parseMarker(null), null);
  });
});

describe("renderReport", () => {
  it("renders a pass with the marker first", () => {
    const body = renderReport({ results: [result()], outcome: "pass", fileProblems: [] });
    assert.ok(body.startsWith("<!-- altana-ecosystem-check result=pass slug=lumen-labs -->\n## Listing check passed"));
    assert.match(body, /`lumen-labs` passed: format, website domain \(file on the website\) and Altana use \(wallet on Celo mainnet\)\./);
    assert.match(body, /review it next/);
    assert.doesNotMatch(body, /\| Check \|/, "a pass has no table of checks");
    assertCopy(body);
  });

  it("renders a fail with every fix and the attempt", () => {
    const body = renderReport({
      results: [
        result({
          format: [{ field: "x", message: "`x` is not a valid X handle.", fix: "Write the handle without the @." }],
          domain: { status: "fail", method: "dns", message: "There is no TXT record.", fix: "Add one." },
          proofs: [{ index: 0, label: "Attribution on BNB Chain mainnet", status: "fail", message: "No tag.", fix: "Send one." }],
          consistency: [{ field: "chains", message: "Chains differ.", fix: "Set them." }],
          outcome: "fail",
        }),
      ],
      outcome: "fail",
      fileProblems: [{ field: null, message: "This pull request changes `README.md`.", fix: "Change only your listing." }],
      attempt: { number: 1, closed: false },
    });
    for (const text of ["5 things to fix:", "**This pull request**", "README.md", "valid X handle", "Website domain (DNS record): There is no TXT record. Add one.", "Attribution on BNB Chain mainnet: No tag. Send one.", "Chains differ.", "Attempt 1 of 3"]) {
      assert.ok(body.includes(text), `missing ${text}`);
    }
    assertCopy(body);
  });

  it("says when the last attempt closed the pull request", () => {
    const body = renderReport({ results: [result({ outcome: "fail", format: [{ field: null, message: "Bad.", fix: "Fix it." }] })], outcome: "fail", attempt: { number: 3, closed: true } });
    assert.match(body, /attempt 3 of 3, so this pull request is now closed/);
    assert.match(body, /altana\.network\/ecosystem#contact/);
  });

  it("renders an error that does not count", () => {
    const body = renderReport({
      results: [result({ outcome: "error", domain: { status: "error", method: "dns", message: "Could not look up the record: ECONNRESET." } })],
      outcome: "error",
      fileProblems: [],
    });
    assert.match(body, /result=error/);
    assert.match(body, /Could not check/);
    assert.match(body, /does not count as an attempt/);
    assertCopy(body);
  });

  it("says the Altana team verified a vouched entry, never which maintainer", () => {
    const vouched = { vouchedBy: "gabonaut", domain: { status: "skipped", message: "Vouched" }, proofs: [] };
    const fresh = renderReport({ results: [result(vouched)], outcome: "pass" });
    assert.match(fresh, /`lumen-labs` is verified by the Altana team\./);
    const listed = renderReport({ results: [result({ ...vouched, existing: true })], outcome: "pass" });
    assert.match(listed, /`lumen-labs` is already listed and verified by the Altana team\./);
    for (const body of [fresh, listed]) {
      assert.doesNotMatch(body, /gabonaut|vouch/i);
      assertCopy(body);
    }
  });

  it("sums up many listings by how they passed, with a table to open", () => {
    const vouched = (slug, existing) => result({ slug, existing, vouchedBy: "gabonaut", domain: { status: "skipped" }, proofs: [] });
    const body = renderReport({
      results: [vouched("a-team", false), vouched("b-team", false), vouched("c-team", true), result({ slug: "d-team", existing: true })],
      outcome: "pass",
      fileProblems: [],
    });
    assert.match(body, /4 listings passed\./);
    assert.match(body, /- 2 new, verified by the Altana team/);
    assert.match(body, /- 1 already listed, verified by the Altana team/);
    assert.match(body, /- 1 already listed, with their own proofs checked again: `d-team`/);
    assert.match(body, /<details><summary>Every listing<\/summary>/);
    assert.match(body, /\| `d-team` \| Already listed, own proofs checked again: format, website domain/);
    assert.doesNotMatch(body, /gabonaut|vouch/i);
    assertCopy(body);
  });

  it("names only the failing listings and counts the rest", () => {
    const body = renderReport({
      results: [result({ outcome: "fail", format: [{ field: "x", message: "Bad.", fix: "Fix it." }] }), result({ slug: "other-team" })],
      outcome: "fail",
      fileProblems: [],
    });
    assert.match(body, /`lumen-labs` has 1 thing to fix:/);
    assert.match(body, /The other 1 listing passed\./);
    assert.doesNotMatch(body, /`other-team`: /);
  });

  it("asks the reviewers about an Other choice", () => {
    const body = renderReport({ results: [result({ otherChoices: [{ choice: "who", text: "Payment networks" }] })], outcome: "pass" });
    assert.match(body, /picked Other for who they are and wrote `Payment networks`/);
    assertCopy(body);
  });

  it("renders the local report without the marker", () => {
    const body = renderReport({ results: [result()], outcome: "pass", mode: "local" });
    assert.ok(body.startsWith("## Listing check passed"));
    assert.match(body, /Checked locally/);
  });

  it("renders several listings for a maintainer", () => {
    const body = renderReport({ results: [result(), result({ slug: "other-team" })], outcome: "pass", fileProblems: [] });
    assert.match(body, /slug=lumen-labs,other-team/);
    assert.match(body, /2 listings passed\./);
    assert.match(body, /2 new, with their own proofs checked: `lumen-labs`, `other-team`/);
  });

  it("renders the comment for an author with no attempts left", () => {
    const body = renderLimitComment({ author: "lumen-dev", slugs: ["lumen-labs"] });
    assert.match(body, /^<!-- altana-ecosystem-check result=limit slug=lumen-labs -->/);
    assert.match(body, /used all 3 attempts/);
    assertCopy(body);
  });

  it("shows values from a pull request as inline code that can not break out", () => {
    assert.equal(code("@gabonaut"), "`@gabonaut`");
    assert.equal(code("a`b\nc"), "`a'b c`");
    assert.equal(code("x".repeat(100)).length, 82);
    assert.equal(code(""), "`(empty)`");
  });
});

describe("checkEntry", () => {
  const DOH = "https://cloudflare-dns.com/dns-query";
  const getClient = (config) => (config.chainId === 56 ? fakeClient({ txError: Object.assign(new Error("x"), { name: "TransactionNotFoundError" }) }) : fakeClient({ keys: ["0x01"] }));
  // The attribution proof is never found, so the check would wait between tries.
  const sleep = async () => {};

  it("ranks outcomes: any fail, then any error", () => {
    assert.equal(worstOutcome(["pass", "error", "fail"]), "fail");
    assert.equal(worstOutcome(["pass", "error", "skipped"]), "error");
    assert.equal(worstOutcome(["pass", "skipped"]), "pass");
  });

  it("skips the network for a vouched entry", async () => {
    const entry = { ...goodEntry(), verification: { vouchedBy: "gabonaut" } };
    const fetch = fakeFetch([]);
    const out = await checkEntry({ entry, file: FILE, taxonomy, author: "gabonaut", logoSvg: GOOD_SVG, fetch, getClient: () => assert.fail("no RPC") });
    assert.equal(out.outcome, "pass");
    assert.equal(out.vouchedBy, "gabonaut");
    assert.equal(fetch.calls.length, 0);
  });

  it("does not skip the network for a vouch a team added", async () => {
    const entry = goodEntry();
    entry.verification.vouchedBy = "gabonaut";
    const fetch = fakeFetch([[DOH, { Status: 0, Answer: [{ type: 16, data: '"altana-ecosystem=lumen-dev"' }] }]]);
    const out = await checkEntry({ entry, file: FILE, taxonomy, author: "lumen-dev", logoSvg: GOOD_SVG, fetch, getClient, sleep });
    assert.equal(out.vouchedBy, null);
    assert.equal(out.domain.status, "pass");
    assert.equal(out.outcome, "fail");
  });

  it("is a fail when one check fails and another could not run", async () => {
    const fetch = fakeFetch([[DOH, respond("", { status: 503 })]]);
    const out = await checkEntry({ entry: goodEntry(), file: FILE, taxonomy, author: "lumen-dev", logoSvg: GOOD_SVG, fetch, getClient, sleep });
    assert.equal(out.domain.status, "error");
    assert.equal(out.proofs[0].status, "fail");
    assert.equal(out.outcome, "fail");
  });

  it("uses verification.github as the username when no author is known", async () => {
    const fetch = fakeFetch([[DOH, { Status: 0, Answer: [{ type: 16, data: '"altana-ecosystem=lumen-dev"' }] }]]);
    const out = await checkEntry({ entry: goodEntry(), file: FILE, taxonomy, logoSvg: GOOD_SVG, fetch, getClient, sleep });
    assert.equal(out.domain.status, "pass");
  });

  it("does not run the domain check while its fields have problems", async () => {
    const entry = goodEntry();
    entry.website = "http://lumen.example";
    const out = await checkEntry({ entry, file: FILE, taxonomy, author: "lumen-dev", logoSvg: GOOD_SVG, fetch: fakeFetch([]), getClient, sleep });
    assert.equal(out.domain.status, "skipped");
    assert.equal(out.outcome, "fail");
  });

  it("fails a file that is not valid JSON or is missing", async () => {
    const bad = await checkEntry({ file: FILE, parseError: "Unexpected token", taxonomy });
    assert.equal(bad.outcome, "fail");
    assert.match(bad.format[0].message, /not valid JSON/);
    const missing = await checkEntry({ file: FILE, readError: "`entries/lumen-labs.json` is not in this pull request.", taxonomy });
    assert.equal(missing.outcome, "fail");
  });
});
