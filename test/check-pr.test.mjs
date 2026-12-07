import { attributionTag } from "@altananetwork/sdk";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BOT_LOGIN, LABELS, countFailedAttempts, planPullRequest, runPullRequestCheck } from "../scripts/check-pr.mjs";
import { buildMarker } from "../scripts/lib/report.mjs";
import { GOOD_SVG, assertCopy, fakeClient, fakeFetch, goodEntry, respond, taxonomy } from "./helpers.mjs";

const files = (...list) => list.map(([filename, status = "added", previous_filename]) => ({ filename, status, previous_filename }));
const plan = (fileList, { author = "lumen-dev", maintainer = false, base = new Map() } = {}) =>
  planPullRequest({ files: fileList, author, isMaintainer: maintainer, baseEntries: base });

describe("file rules", () => {
  it("lets a team add one listing", () => {
    const result = plan(files(["entries/lumen-labs.json"], ["logos/lumen-labs.svg"]));
    assert.deepEqual(result, { problems: [], slugs: ["lumen-labs"], removedEntries: [], checkEntries: true });
  });

  it("lets a team change only its logo", () => {
    const base = new Map([["entries/lumen-labs.json", goodEntry()]]);
    assert.deepEqual(plan(files(["logos/lumen-labs.svg", "modified"]), { base }).problems, []);
  });

  it("rejects files outside entries and logos", () => {
    const result = plan(files(["entries/lumen-labs.json"], ["README.md", "modified"], ["scripts/check-pr.mjs", "modified"]));
    assert.equal(result.problems.length, 2);
    assert.match(result.problems[0].message, /`README.md`/);
    assert.equal(result.checkEntries, true);
  });

  it("rejects wrong file names in entries and logos", () => {
    const result = plan(files(["entries/Lumen.json"], ["logos/lumen-labs.png"]));
    assert.equal(result.problems.length, 2);
  });

  it("rejects more than one listing", () => {
    const result = plan(files(["entries/lumen-labs.json"], ["entries/other-team.json"]));
    assert.match(result.problems[0].message, /2 listings/);
    assert.equal(result.checkEntries, false);
  });

  it("rejects deleting or renaming", () => {
    const removed = plan(files(["entries/askbots.json", "removed"]));
    assert.match(removed.problems[0].message, /deletes `entries\/askbots.json`/);
    const renamed = plan(files(["entries/lumen-labs.json", "renamed", "entries/lumen.json"]));
    assert.match(renamed.problems[0].message, /renames/);
  });

  it("lets a team edit its own listing, ignoring case", () => {
    const base = new Map([["entries/lumen-labs.json", goodEntry()]]);
    const result = plan(files(["entries/lumen-labs.json", "modified"]), { author: "LUMEN-DEV", base });
    assert.deepEqual(result.problems, []);
  });

  it("rejects editing someone else's listing", () => {
    const base = new Map([["entries/lumen-labs.json", goodEntry()]]);
    const result = plan(files(["entries/lumen-labs.json", "modified"]), { author: "intruder", base });
    assert.match(result.problems[0].message, /only `lumen-dev` can change it/);
    assert.equal(result.checkEntries, false);
  });

  it("treats a new file over an existing listing as an edit", () => {
    const base = new Map([["entries/lumen-labs.json", goodEntry()]]);
    const result = plan(files(["entries/lumen-labs.json", "added"]), { author: "intruder", base });
    assert.equal(result.checkEntries, false);
  });

  it("rejects editing a vouched listing with no owner", () => {
    const base = new Map([["entries/askbots.json", { slug: "askbots", verification: { vouchedBy: "gabonaut" } }]]);
    const result = plan(files(["entries/askbots.json", "modified"]), { base });
    assert.match(result.problems[0].message, /only the Altana team can change it/);
  });

  it("lets maintainers change anything and checks every changed listing", () => {
    const result = plan(
      files(["entries/a.json", "modified"], ["logos/b.svg", "modified"], ["entries/c.json", "removed"], ["logos/c.svg", "removed"], ["taxonomy.json", "modified"]),
      { author: "dhernz", maintainer: true },
    );
    assert.deepEqual(result, { problems: [], slugs: ["a", "b"], removedEntries: ["entries/c.json"], checkEntries: true });
  });

  it("writes every file problem in plain copy", () => {
    const base = new Map([["entries/lumen-labs.json", goodEntry()]]);
    const all = [
      ...plan(files(["README.md"], ["entries/x.json", "removed"], ["entries/y.json", "renamed", "entries/z.json"])).problems,
      ...plan(files(["entries/lumen-labs.json", "modified"]), { author: "intruder", base }).problems,
      ...plan([]).problems,
    ];
    for (const p of all) assertCopy(`${p.message} ${p.fix}`);
  });
});

describe("countFailedAttempts", () => {
  const bot = (result, prefix = "") => ({ user: { login: BOT_LOGIN }, body: `${prefix}${buildMarker(result, ["lumen-labs"])}\n## Listing check` });
  const pulls = [
    { number: 1, user: { login: "lumen-dev" } },
    { number: 2, user: { login: "Lumen-Dev" } },
    { number: 3, user: { login: "someone" } },
  ];

  it("counts bot fail markers across the author's pull requests", () => {
    const commentsByPull = new Map([
      [1, [bot("fail"), bot("pass"), bot("error")]],
      [2, [bot("fail"), { user: { login: "lumen-dev" }, body: "thanks" }]],
      [3, [bot("fail"), bot("fail")]],
    ]);
    assert.equal(countFailedAttempts({ author: "lumen-dev", pulls, commentsByPull }), 2);
    assert.equal(countFailedAttempts({ author: "someone", pulls, commentsByPull }), 2);
    assert.equal(countFailedAttempts({ author: "nobody", pulls, commentsByPull }), 0);
  });

  it("ignores markers written by anyone but the bot", () => {
    const fake = { user: { login: "lumen-dev" }, body: buildMarker("fail", ["x"]) };
    const lookalike = { user: { login: "github-actions" }, body: buildMarker("fail", ["x"]) };
    assert.equal(countFailedAttempts({ author: "lumen-dev", pulls, commentsByPull: { 1: [fake, lookalike] } }), 0);
  });

  it("only reads the marker on the first line", () => {
    const quoted = { user: { login: BOT_LOGIN }, body: `## Listing check\n${buildMarker("fail", ["x"])}` };
    assert.equal(countFailedAttempts({ author: "lumen-dev", pulls, commentsByPull: { 1: [quoted] } }), 0);
  });

  it("does not count limit comments", () => {
    assert.equal(countFailedAttempts({ author: "lumen-dev", pulls, commentsByPull: { 1: [bot("limit")] } }), 0);
  });
});

// Full runs against a fake GitHub ------------------------------------------

const HEAD = "head123";
const DOH = "https://cloudflare-dns.com/dns-query";
const tagged = `0xa9059cbb${"00".repeat(64)}${attributionTag(["altana", "lumen_labs"]).slice(2)}`;
const getClient = (config) =>
  config.chainId === 56 ? fakeClient({ tx: { blockNumber: 1n, input: tagged }, receipt: { status: "success" } }) : fakeClient({ keys: [`0x${"01".repeat(32)}`] });
const dnsOk = fakeFetch([[DOH, { Status: 0, Answer: [{ type: 16, data: '"altana-ecosystem=lumen-dev"' }] }]]);
const dnsMissing = fakeFetch([[DOH, { Status: 3 }]]);
const dnsDown = fakeFetch([[DOH, respond("", { status: 503 })]]);

function fakeGitHub({ author = "lumen-dev", state = "open", base = "staging", changed, contents = {}, pulls = [], comments = {}, labels = [] }) {
  const calls = [];
  const record =
    (name) =>
    async (...args) => {
      calls.push([name, ...args]);
      return null;
    };
  return {
    calls,
    named: (name) => calls.filter(([n]) => n === name).map(([, ...args]) => args),
    getPull: async (n) => ({ number: n, state, base: { ref: base }, user: { login: author }, head: { sha: HEAD }, labels: labels.map((name) => ({ name })), html_url: `https://github.com/altananetwork/altana-ecosystem/pull/${n}` }),
    listPullFiles: async () => changed,
    listPulls: async () => {
      calls.push(["listPulls"]);
      return pulls;
    },
    listIssueComments: async (n) => comments[n] ?? [],
    getFileText: async (path, ref) => {
      calls.push(["getFileText", path, ref]);
      const text = contents[path];
      return text == null ? null : { text, bytes: Buffer.byteLength(text), truncated: false };
    },
    createComment: record("createComment"),
    addLabels: record("addLabels"),
    removeLabel: record("removeLabel"),
    ensureLabel: record("ensureLabel"),
    closePull: record("closePull"),
    setBase: record("setBase"),
    requestReviewers: record("requestReviewers"),
    setStatus: record("setStatus"),
  };
}

const listing = (entry = goodEntry()) => ({ "entries/lumen-labs.json": JSON.stringify(entry), "logos/lumen-labs.svg": GOOD_SVG });
const newListing = files(["entries/lumen-labs.json"], ["logos/lumen-labs.svg"]);
const priorFails = (count) => ({
  pulls: [{ number: 1, user: { login: "lumen-dev" } }],
  comments: { 1: Array.from({ length: count }, () => ({ user: { login: BOT_LOGIN }, body: buildMarker("fail", ["lumen-labs"]) })) },
});
const baseEntries = new Map();
const run = (gh, fetch, extra = {}) => runPullRequestCheck({ gh, prNumber: 7, taxonomy, baseEntries, fetch, getClient, log: () => {}, ...extra });

describe("runPullRequestCheck", () => {
  it("passes: comments, labels ready-for-review and asks both maintainers to review", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing() });
    const { outcome, body } = await run(gh, dnsOk);
    assert.equal(outcome, "pass", body);
    assert.match(body, /^<!-- altana-ecosystem-check result=pass slug=lumen-labs -->/);
    assert.deepEqual(gh.named("addLabels"), [[7, [LABELS.ready.name]]]);
    assert.deepEqual(gh.named("removeLabel"), [[7, LABELS.changes.name]]);
    assert.deepEqual(gh.named("requestReviewers"), [[7, ["gabonaut", "dhernz"]]]);
    assert.deepEqual(gh.named("closePull"), []);
    assert.equal(gh.named("ensureLabel").length, 3);
    assert.ok(gh.named("getFileText").every(([, ref]) => ref === HEAD), "reads files at the head commit");
    assert.deepEqual(gh.named("setStatus").map(([sha, state]) => [sha, state]), [[HEAD, "success"]]);
    gh.named("setStatus").forEach(([, , text]) => assertCopy(text));
    assertCopy(body);
  });

  it("fails: comments every problem with the attempt number and labels changes-needed", async () => {
    const entry = goodEntry();
    entry.description = "Too short";
    const gh = fakeGitHub({ changed: newListing, contents: listing(entry) });
    const { outcome, body } = await run(gh, dnsMissing);
    assert.equal(outcome, "fail");
    assert.match(body, /result=fail slug=lumen-labs/);
    assert.match(body, /Write at least 10 characters/);
    assert.match(body, /There is no TXT record/);
    assert.match(body, /Attempt 1 of 3/);
    assert.deepEqual(gh.named("setStatus").map(([sha, state]) => [sha, state]), [[HEAD, "failure"]]);
    assert.deepEqual(gh.named("addLabels"), [[7, [LABELS.changes.name]]]);
    assert.deepEqual(gh.named("removeLabel"), [[7, LABELS.ready.name]]);
    assert.deepEqual(gh.named("closePull"), []);
    assertCopy(body);
  });

  it("closes the pull request on the third failure", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing(), ...priorFails(2) });
    const { outcome, body } = await run(gh, dnsMissing);
    assert.equal(outcome, "fail");
    assert.match(body, /attempt 3 of 3, so this pull request is now closed/);
    assert.match(body, /altana\.network\/ecosystem#contact/);
    assert.deepEqual(gh.named("addLabels"), [[7, [LABELS.changes.name, LABELS.used.name]]]);
    assert.deepEqual(gh.named("closePull"), [[7]]);
  });

  it("closes a pull request at once when the author has no attempts left", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing(), ...priorFails(3) });
    const { outcome, body } = await run(gh, dnsOk);
    assert.equal(outcome, "limit");
    assert.match(body, /^<!-- altana-ecosystem-check result=limit/);
    assert.match(body, /altana\.network\/ecosystem#contact/);
    assert.deepEqual(gh.named("closePull"), [[7]]);
    assert.deepEqual(gh.named("addLabels"), [[7, [LABELS.used.name]]]);
    assert.deepEqual(gh.named("getFileText"), [], "does not run the checks");
    assert.deepEqual(gh.named("setStatus").map(([sha, state]) => [sha, state]), [[HEAD, "failure"]]);
    assertCopy(body);
  });

  it("errors: says the run does not count and changes no labels", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing() });
    const { outcome, body } = await run(gh, dnsDown);
    assert.equal(outcome, "error");
    assert.match(body, /result=error/);
    assert.match(body, /does not count as an attempt/);
    assert.deepEqual(gh.named("setStatus").map(([sha, state]) => [sha, state]), [[HEAD, "error"]]);
    gh.named("setStatus").forEach(([, , text]) => assertCopy(text));
    assert.deepEqual(gh.named("addLabels"), []);
    assert.deepEqual(gh.named("removeLabel"), []);
    assert.deepEqual(gh.named("closePull"), []);
    assertCopy(body);
  });

  it("fails on file rules, counting the attempt", async () => {
    const gh = fakeGitHub({ changed: [...newListing, ...files(["README.md", "modified"])], contents: listing(), ...priorFails(1) });
    const { outcome, body } = await run(gh, dnsOk);
    assert.equal(outcome, "fail");
    assert.match(body, /This pull request has 1 thing to fix:/);
    assert.match(body, /Attempt 2 of 3/);
  });

  it("fails an entry that is not valid JSON", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: { "entries/lumen-labs.json": "{ nope", "logos/lumen-labs.svg": GOOD_SVG } });
    const { outcome, body } = await run(gh, dnsOk);
    assert.equal(outcome, "fail");
    assert.match(body, /is not valid JSON/);
  });

  it("moves a team's pull request from main to staging, and says so", async () => {
    const gh = fakeGitHub({ base: "main", changed: newListing, contents: listing() });
    const { outcome, body } = await run(gh, dnsOk);
    assert.equal(outcome, "pass", body);
    assert.deepEqual(gh.named("setBase"), [[7, "staging"]]);
    assert.match(body, /now targets `staging`/);
    assertCopy(body);
  });

  it("leaves a pull request into staging, and a maintainer's into main, where they are", async () => {
    const team = fakeGitHub({ changed: newListing, contents: listing() });
    const teamRun = await run(team, dnsOk);
    assert.deepEqual(team.named("setBase"), []);
    assert.doesNotMatch(teamRun.body, /now targets/);
    const vouched = { ...goodEntry(), verification: { vouchedBy: "gabonaut" } };
    const release = fakeGitHub({ author: "gabonaut", base: "main", changed: newListing, contents: listing(vouched) });
    await run(release, fakeFetch([]));
    assert.deepEqual(release.named("setBase"), []);
  });

  it("checks a maintainer's changed listings without counting attempts", async () => {
    const vouched = { ...goodEntry(), featured: true, verification: { vouchedBy: "gabonaut" } };
    const gh = fakeGitHub({ author: "gabonaut", changed: files(["entries/lumen-labs.json", "modified"], ["taxonomy.json", "modified"]), contents: listing(vouched) });
    const { outcome, body } = await run(gh, fakeFetch([]));
    assert.equal(outcome, "pass", body);
    assert.match(body, /`lumen-labs` is verified by the Altana team\./);
    assert.doesNotMatch(body, /gabonaut/);
    assert.deepEqual(gh.named("requestReviewers"), [[7, ["dhernz"]]]);
    assert.ok(!gh.calls.some(([name]) => name === "listPulls"), "maintainers are exempt from the attempt limit");
  });

  it("does nothing for a closed pull request", async () => {
    const gh = fakeGitHub({ state: "closed", changed: newListing });
    assert.equal((await run(gh, dnsOk)).outcome, "skipped");
    assert.deepEqual(gh.named("createComment"), []);
  });

  it("tells the team in Buzz when a team's listing passes", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing() });
    const sent = [];
    const notify = async (message) => {
      sent.push(message);
    };
    assert.equal((await run(gh, dnsOk, { notify })).outcome, "pass");
    assert.deepEqual(sent, [{ team: goodEntry().name, url: "https://github.com/altananetwork/altana-ecosystem/pull/7" }]);
  });

  it("does not post in Buzz again for a listing that already passed", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing(), labels: [LABELS.ready.name] });
    let sent = 0;
    assert.equal((await run(gh, dnsOk, { notify: async () => void sent++ })).outcome, "pass");
    assert.equal(sent, 0);
  });

  it("does not post in Buzz for failures or for maintainers", async () => {
    let sent = 0;
    const notify = async () => void sent++;
    const entry = goodEntry();
    entry.description = "Too short";
    assert.equal((await run(fakeGitHub({ changed: newListing, contents: listing(entry) }), dnsOk, { notify })).outcome, "fail");
    const vouched = { ...goodEntry(), verification: { vouchedBy: "gabonaut" } };
    const mine = fakeGitHub({ author: "gabonaut", changed: files(["entries/lumen-labs.json", "modified"]), contents: listing(vouched) });
    assert.equal((await run(mine, fakeFetch([]), { notify })).outcome, "pass");
    assert.equal(sent, 0);
  });

  it("still passes when Buzz cannot be reached", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing() });
    const notify = async () => {
      throw new Error("Buzz answered 503 for community.buzz.example");
    };
    assert.equal((await run(gh, dnsOk, { notify })).outcome, "pass");
    assert.deepEqual(gh.named("setStatus").map(([, state]) => state), ["success"]);
  });

  it("does not fail when review requests are refused", async () => {
    const gh = fakeGitHub({ changed: newListing, contents: listing() });
    gh.requestReviewers = async () => {
      throw new Error("Reviews may only be requested from collaborators.");
    };
    assert.equal((await run(gh, dnsOk)).outcome, "pass");
  });
});
