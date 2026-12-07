#!/usr/bin/env node
/**
 * The listing bot. Runs from .github/workflows/check-listing.yml under
 * pull_request_target, with a token that can write to this repository.
 *
 *   GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/repo PR_NUMBER=12 node scripts/check-pr.mjs
 *
 * SECURITY: nothing from the pull request is ever executed, imported or
 * required. This script and everything it imports come from the base branch
 * checkout. The pull request's files are read through the GitHub API at the
 * head commit and treated as data only: entries go through JSON.parse, logos
 * are read as text.
 *
 * Exit code: 0 when the listing passed or there was nothing to check, 1 when
 * it failed, could not finish, or the author has no attempts left.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBuzzNotifier } from "./lib/buzz.mjs";
import { checkEntry, worstOutcome } from "./lib/check.mjs";
import { readEntryFiles, readTaxonomy } from "./lib/files.mjs";
import { createGitHub } from "./lib/github.mjs";
import { MAX_ATTEMPTS, contactLink, parseMarker, renderLimitComment, renderReport } from "./lib/report.mjs";
import { code, isMaintainer, sameLogin } from "./lib/util.mjs";
import { LIMITS } from "./lib/validate.mjs";

/** @typedef {import("./lib/util.mjs").Problem} Problem */

/** Comments posted with the workflow's GITHUB_TOKEN carry this login. */
export const BOT_LOGIN = "github-actions[bot]";

export const LABELS = Object.freeze({
  ready: { name: "ready-for-review", color: "0e8a16", description: "Listing checks passed, waiting for review" },
  changes: { name: "changes-needed", color: "d93f0b", description: "Listing checks failed, see the bot comment" },
  used: { name: "attempts-used", color: "b60205", description: "All three listing attempts are used" },
});

const ENTRY_PATH = /^entries\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;
const LOGO_PATH = /^logos\/([a-z0-9]+(?:-[a-z0-9]+)*)\.svg$/;
const ENTRY_MAX_BYTES = 64 * 1024;
const LOGO_MAX_BYTES = LIMITS.logoBytes;

/**
 * Counts an author's failed attempts across every pull request in the repo:
 * bot comments whose marker says `result=fail`. Comments by anyone else, and
 * markers anywhere but the first line, never count.
 *
 * @param {object} input
 * @param {string} input.author
 * @param {{ number: number, user?: { login?: string } | null }[]} input.pulls
 * @param {Map<number, { user?: { login?: string } | null, body?: string | null }[]> | Record<number, any[]>} input.commentsByPull
 * @param {string} [input.bot]
 * @returns {number}
 */
export function countFailedAttempts({ author, pulls, commentsByPull, bot = BOT_LOGIN }) {
  let count = 0;
  for (const pull of pulls) {
    if (!sameLogin(pull?.user?.login, author)) continue;
    const comments = commentsByPull instanceof Map ? commentsByPull.get(pull.number) : commentsByPull?.[pull.number];
    for (const comment of comments ?? []) {
      if (comment?.user?.login === bot && parseMarker(comment.body)?.result === "fail") count++;
    }
  }
  return count;
}

/**
 * Applies the file rules to a pull request's changed files.
 *
 * A team (not a maintainer) may only add or change `entries/<slug>.json` and
 * `logos/<slug>.svg` for one slug, may not delete or rename files, and may
 * change an existing listing only when its `verification.github` is them.
 * Maintainers may change anything; their changed entries are all checked.
 *
 * @param {object} input
 * @param {{ filename: string, status: string, previous_filename?: string }[]} input.files
 * @param {string} input.author
 * @param {boolean} input.isMaintainer
 * @param {Map<string, any>} input.baseEntries  Entries on the base branch, by file path.
 * @returns {{ problems: Problem[], slugs: string[], removedEntries: string[], checkEntries: boolean }}
 */
export function planPullRequest({ files, author, isMaintainer: maintainer, baseEntries }) {
  /** @type {Problem[]} */
  const problems = [];
  const add = (message, fix) => problems.push({ field: null, message, fix });
  const slugs = new Set();
  const removedEntries = new Set();
  const kept = new Set();
  const onlyAllowed = `Change only ${code("entries/<slug>.json")} and ${code("logos/<slug>.svg")}, and open a separate pull request for anything else.`;

  for (const file of files) {
    const filename = String(file.filename);
    if (file.status === "renamed" && file.previous_filename) {
      if (ENTRY_PATH.test(file.previous_filename)) removedEntries.add(file.previous_filename);
      if (!maintainer) {
        add(`This pull request renames ${code(file.previous_filename)} to ${code(filename)}.`, "Keep the file names as they are. Only the Altana team can rename or remove a listing.");
      }
    }
    const entry = ENTRY_PATH.exec(filename);
    const logo = LOGO_PATH.exec(filename);
    if (file.status === "removed") {
      if (entry) removedEntries.add(filename);
      if (!maintainer) add(`This pull request deletes ${code(filename)}.`, `Only the Altana team can remove a listing. ${contactLink("Contact the Altana team")} to remove yours.`);
      continue;
    }
    if (entry) {
      slugs.add(entry[1]);
      kept.add(filename);
    } else if (logo) {
      slugs.add(logo[1]);
    } else if (!maintainer) {
      add(`This pull request changes ${code(filename)}.`, onlyAllowed);
    }
  }

  // A listing removed in this pull request has nothing left to check.
  for (const slug of [...slugs]) {
    const file = `entries/${slug}.json`;
    if (removedEntries.has(file) && !kept.has(file)) slugs.delete(slug);
  }

  let checkEntries = true;
  if (!maintainer) {
    if (slugs.size > 1) {
      add(`This pull request changes ${slugs.size} listings: ${[...slugs].sort().map((s) => code(s)).join(", ")}.`, "Open one pull request per listing.");
      checkEntries = false;
    } else if (slugs.size === 0 && problems.length === 0) {
      add("This pull request changes no listing.", `Add ${code("entries/<slug>.json")} and ${code("logos/<slug>.svg")}.`);
    } else if (slugs.size === 1) {
      const [slug] = slugs;
      const file = `entries/${slug}.json`;
      if (baseEntries.has(file)) {
        const owner = baseEntries.get(file)?.verification?.github;
        if (!sameLogin(owner, author)) {
          add(
            typeof owner === "string" ? `${code(slug)} is already listed, and only ${code(owner)} can change it.` : `${code(slug)} is already listed, and only the Altana team can change it.`,
            typeof owner === "string"
              ? `Open the pull request from the ${code(owner)} account, or pick another slug for a new listing.`
              : `${contactLink("Contact the Altana team")} to change it, or pick another slug for a new listing.`,
          );
          checkEntries = false;
        }
      }
    }
  }

  return { problems, slugs: [...slugs].sort(), removedEntries: [...removedEntries], checkEntries };
}

/**
 * The author's failed attempts so far, read from GitHub.
 * @param {ReturnType<typeof createGitHub>} gh
 * @param {string} author
 */
export async function countAuthorFailures(gh, author) {
  const pulls = (await gh.listPulls()).filter((pull) => sameLogin(pull?.user?.login, author));
  const commentsByPull = new Map();
  for (const pull of pulls) commentsByPull.set(pull.number, await gh.listIssueComments(pull.number));
  return countFailedAttempts({ author, pulls, commentsByPull });
}

/**
 * Reads one listing's files at the pull request's head commit, as data.
 * @param {ReturnType<typeof createGitHub>} gh
 * @param {string} slug
 * @param {string} sha
 */
async function readListing(gh, slug, sha) {
  const file = `entries/${slug}.json`;
  const entryFile = await gh.getFileText(file, sha, ENTRY_MAX_BYTES);
  const logoFile = await gh.getFileText(`logos/${slug}.svg`, sha, LOGO_MAX_BYTES);
  /** @type {{ file: string, entry?: any, parseError?: string, readError?: string, logoSvg: string | null, logoBytes?: number }} */
  const listing = { file, logoSvg: logoFile ? logoFile.text : null, logoBytes: logoFile?.bytes };
  if (!entryFile) {
    listing.readError = `${code(file)} is not in this pull request.`;
  } else if (entryFile.truncated) {
    listing.readError = `${code(file)} is larger than ${ENTRY_MAX_BYTES / 1024} KB.`;
  } else {
    try {
      listing.entry = JSON.parse(entryFile.text);
    } catch (err) {
      listing.parseError = /** @type {Error} */ (err).message;
    }
  }
  return listing;
}

/** Where listings are reviewed and previewed before a release to main puts them on the site. */
export const REVIEW_BRANCH = "staging";

/**
 * Checks one pull request and acts on the result: comment, labels, review
 * requests, a Buzz message when a team's listing becomes ready, and closing
 * the pull request after the last attempt.
 *
 * @param {object} input
 * @param {ReturnType<typeof createGitHub>} input.gh
 * @param {number} input.prNumber
 * @param {any} input.taxonomy                 From the base branch checkout.
 * @param {Map<string, any>} input.baseEntries From the base branch checkout, by file path.
 * @param {typeof fetch} [input.fetch]
 * @param {(config: any) => any} [input.getClient]
 * @param {Function} [input.parse]
 * @param {string} [input.githubToken]
 * @param {null | ((input: { team: string, url: string }) => Promise<void>)} [input.notify]  Sends the Buzz message.
 * @param {(line: string) => void} [input.log]
 * @returns {Promise<{ outcome: "pass" | "fail" | "error" | "limit" | "skipped", body?: string }>}
 */
export async function runPullRequestCheck({ gh, prNumber, taxonomy, baseEntries, fetch, getClient, parse, githubToken, notify = null, log = console.log }) {
  const pr = await gh.getPull(prNumber);
  if (pr.state !== "open") {
    log(`Pull request #${prNumber} is ${pr.state}, nothing to do.`);
    return { outcome: "skipped" };
  }
  const author = pr.user.login;
  const headSha = pr.head.sha;
  const maintainers = taxonomy.maintainers ?? [];
  const authorIsMaintainer = isMaintainer(author, maintainers);
  // Labels as they were before this run, so a push to a listing that already
  // passed does not ping the team again.
  const wasReady = (pr.labels ?? []).some((label) => label?.name === LABELS.ready.name);

  // Teams list themselves on staging, like every other change. A team pull
  // request opened into another branch is moved there before its files are
  // read, so they are compared with staging.
  let retargeted = false;
  if (!authorIsMaintainer && pr.base?.ref && pr.base.ref !== REVIEW_BRANCH) {
    try {
      await gh.setBase(prNumber, REVIEW_BRANCH);
      retargeted = true;
      log(`Moved #${prNumber} from ${pr.base.ref} to ${REVIEW_BRANCH}.`);
    } catch (err) {
      log(`Could not move #${prNumber} to ${REVIEW_BRANCH}: ${/** @type {Error} */ (err).message}`);
    }
  }

  const files = await gh.listPullFiles(prNumber);
  const plan = planPullRequest({ files, author, isMaintainer: authorIsMaintainer, baseEntries });

  for (const label of Object.values(LABELS)) await gh.ensureLabel(label);

  let priorFailures = 0;
  if (!authorIsMaintainer) {
    priorFailures = await countAuthorFailures(gh, author);
    if (priorFailures >= MAX_ATTEMPTS) {
      const body = renderLimitComment({ author, slugs: plan.slugs });
      await gh.createComment(prNumber, body);
      await gh.addLabels(prNumber, [LABELS.used.name]);
      await gh.removeLabel(prNumber, LABELS.ready.name);
      await gh.closePull(prNumber);
      await gh.setStatus(headSha, "failure", "No attempts left. Contact the Altana team at altana.network/ecosystem.");
      log(`${author} has no attempts left. Closed #${prNumber}.`);
      return { outcome: "limit", body };
    }
  }

  if (plan.slugs.length === 0 && plan.problems.length === 0) {
    log("No listing changed, nothing to check.");
    return { outcome: "skipped" };
  }

  const results = [];
  const listings = new Map();
  if (plan.checkEntries) {
    for (const slug of plan.slugs) listings.set(slug, await readListing(gh, slug, headSha));

    // The registry as it would be after this pull request.
    const registry = new Map(baseEntries);
    for (const file of plan.removedEntries) registry.delete(file);
    for (const listing of listings.values()) if (listing.entry !== undefined) registry.set(listing.file, listing.entry);
    const others = [...registry].map(([file, entry]) => ({ file, entry }));

    for (const slug of plan.slugs) {
      const listing = listings.get(slug);
      results.push(
        await checkEntry({
          ...listing,
          taxonomy,
          others,
          author,
          previous: baseEntries.get(listing.file),
          fetch,
          getClient,
          parse,
          githubToken,
        }),
      );
    }
  }

  const outcome = worstOutcome([plan.problems.length ? "fail" : "pass", ...results.map((r) => r.outcome)]);
  const slugs = results.length ? results.map((r) => r.slug) : plan.slugs;

  if (outcome === "pass") {
    const body = renderReport({ results, outcome, fileProblems: plan.problems, retargeted });
    await gh.createComment(prNumber, body);
    await gh.addLabels(prNumber, [LABELS.ready.name]);
    await gh.removeLabel(prNumber, LABELS.changes.name);
    const reviewers = maintainers.filter((m) => !sameLogin(m, author));
    if (reviewers.length) {
      try {
        await gh.requestReviewers(prNumber, reviewers);
      } catch (err) {
        log(`Could not request reviews from ${reviewers.join(", ")}: ${/** @type {Error} */ (err).message}`);
      }
    }
    await gh.setStatus(headSha, "success", "Checks passed. Waiting for review by the Altana team.");
    // Maintainers opened their own pull request, so only team listings ping.
    if (notify && !authorIsMaintainer && !wasReady) {
      const team = slugs.map((slug) => listings.get(slug)?.entry?.name ?? slug).join(", ");
      try {
        await notify({ team, url: pr.html_url });
        log("Told the Altana team in Buzz.");
      } catch (err) {
        log(`Could not reach Buzz: ${/** @type {Error} */ (err).message}`);
      }
    }
    log(`Passed: ${slugs.join(", ")}.`);
    return { outcome, body };
  }

  if (outcome === "error") {
    const body = renderReport({ results, outcome, fileProblems: plan.problems, retargeted });
    await gh.createComment(prNumber, body);
    await gh.setStatus(headSha, "error", "A service could not be reached. This run does not count.");
    log(`Could not finish: ${slugs.join(", ")}. Not counted as an attempt.`);
    return { outcome, body };
  }

  const number = priorFailures + 1;
  const attempt = authorIsMaintainer ? null : { number, closed: number >= MAX_ATTEMPTS };
  const body = renderReport({ results, outcome, fileProblems: plan.problems, attempt, retargeted });
  await gh.createComment(prNumber, body);
  await gh.addLabels(prNumber, attempt?.closed ? [LABELS.changes.name, LABELS.used.name] : [LABELS.changes.name]);
  await gh.removeLabel(prNumber, LABELS.ready.name);
  if (attempt?.closed) await gh.closePull(prNumber);
  await gh.setStatus(headSha, "failure", "Checks failed. The comment on the pull request says how to fix them.");
  log(`Failed: ${slugs.join(", ") || "pull request files"}${attempt ? `, attempt ${number} of ${MAX_ATTEMPTS}` : ""}.`);
  return { outcome, body };
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, PR_NUMBER: prNumber } = process.env;
  if (!token || !repo || !/^\d+$/.test(prNumber ?? "")) {
    console.error("Set GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER.");
    process.exit(2);
  }
  const taxonomy = readTaxonomy();
  const baseEntries = new Map(readEntryFiles().filter((f) => f.entry !== undefined).map((f) => [f.file, f.entry]));
  const gh = createGitHub({ token, repo });
  // Buzz is optional: without its secrets, or with a URL that is not a Buzz
  // webhook, the checks still run and only the message is skipped.
  let notify = null;
  try {
    notify = createBuzzNotifier({ url: process.env.BUZZ_WEBHOOK_URL, secret: process.env.BUZZ_WEBHOOK_SECRET });
  } catch (err) {
    console.log(`Not sending Buzz messages: ${/** @type {Error} */ (err).message}`);
  }
  const { outcome } = await runPullRequestCheck({ gh, prNumber: Number(prNumber), taxonomy, baseEntries, githubToken: token, notify });
  process.exit(outcome === "pass" || outcome === "skipped" ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
