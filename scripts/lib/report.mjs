/**
 * Turns check results into the markdown report the bot posts on a pull
 * request and the local CLI prints. Pure.
 *
 * Every bot comment starts with a hidden marker:
 *
 *   <!-- altana-ecosystem-check result=pass|fail|error slug=<slug> -->
 *
 * Failed attempts are counted from these markers, so the marker is always the
 * first line and only the first line is read back.
 */
import { METHOD_LABELS } from "./domain.mjs";
import { code } from "./util.mjs";

/** @typedef {import("./util.mjs").Problem} Problem */
/** @typedef {import("./check.mjs").EntryResult} EntryResult */

export const MAX_ATTEMPTS = 3;
/** The contact form on the site, which sends the message itself, so the address is never posted here. */
export const CONTACT_URL = "https://altana.network/ecosystem#contact";
/** A markdown link to the contact flow, with the given words. */
export const contactLink = (words) => `[${words}](${CONTACT_URL})`;
export const MARKER_NAME = "altana-ecosystem-check";

/**
 * @param {"pass" | "fail" | "error" | "limit"} result
 * @param {string[]} slugs
 */
export function buildMarker(result, slugs) {
  const safe = slugs.map((s) => String(s).toLowerCase().replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-")).filter(Boolean);
  return `<!-- ${MARKER_NAME} result=${result} slug=${safe.join(",") || "unknown"} -->`;
}

/**
 * Reads the marker on the first line of a comment, or null.
 * @param {unknown} body
 * @returns {{ result: string, slugs: string[] } | null}
 */
export function parseMarker(body) {
  const match = /^<!-- altana-ecosystem-check result=([a-z]+) slug=([a-z0-9,-]*) -->/.exec(String(body ?? "").trimStart());
  return match ? { result: match[1], slugs: match[2].split(",").filter(Boolean) } : null;
}

/** @param {Problem} problem */
const problemLine = (problem) => `${problem.message} ${problem.fix}`.trim();

const lower = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const andList = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** @param {EntryResult} result */
function domainLabel(result) {
  const method = result.domain?.method;
  return method && METHOD_LABELS[method] ? `Website domain (${METHOD_LABELS[method]})` : "Website domain";
}

/**
 * What a listing passed, in one phrase: "format, website domain (DNS record)
 * and Altana use (wallet on Celo mainnet)".
 * @param {EntryResult} result
 */
function passedChecks(result) {
  const parts = ["format"];
  if (result.domain?.status === "pass") parts.push(lower(domainLabel(result)));
  const proofs = result.proofs.filter((p) => p.status === "pass").map((p) => lower(p.label));
  if (proofs.length) parts.push(`Altana use (${proofs.join(", ")})`);
  return andList(parts);
}

/**
 * How a passing listing passed. A listing the Altana team verified by hand
 * says so, never which maintainer: the domain and Altana use checks are
 * replaced by that review, not waived by a person.
 */
const KINDS = Object.freeze([
  { id: "new-verified", summary: "new, verified by the Altana team", table: "New, verified by the Altana team", names: false },
  { id: "listed-verified", summary: "already listed, verified by the Altana team", table: "Already listed, verified by the Altana team", names: false },
  { id: "new-checked", summary: "new, with their own proofs checked", table: "New, own proofs checked", names: true },
  { id: "listed-checked", summary: "already listed, with their own proofs checked again", table: "Already listed, own proofs checked again", names: true },
]);

/** @param {EntryResult} result */
const kindOf = (result) => KINDS.find((k) => k.id === `${result.existing ? "listed" : "new"}-${result.vouchedBy ? "verified" : "checked"}`) ?? KINDS[0];

/**
 * What to fix, what could not be checked, and what reviewers should look at.
 * @param {EntryResult} result
 */
function entryNotes(result) {
  const fixes = result.format.map(problemLine);
  const errors = [];
  const reviewers = [];
  for (const { choice, text } of result.otherChoices ?? []) {
    const what = choice === "who" ? "who they are" : "what their agents do";
    reviewers.push(`The team picked Other for ${what} and wrote ${code(text)}. Decide whether it fits an existing choice or needs a new one.`);
  }
  if (result.vouchedBy) return { fixes, errors, reviewers };

  const domain = result.domain;
  if (domain) {
    const label = domainLabel(result);
    if (domain.status === "fail") fixes.push(`${label}: ${domain.message} ${domain.fix ?? ""}`.trim());
    if (domain.status === "error") errors.push(`${label}: ${domain.message}`);
    if (domain.method === "github-org" && domain.status === "pass") {
      reviewers.push("GitHub shows only that the organization verified a domain, so open its page and check that the verified domain is this website.");
    }
  }
  for (const proof of result.proofs) {
    if (proof.status === "fail") fixes.push(`${proof.label}: ${proof.message} ${proof.fix ?? ""}`.trim());
    if (proof.status === "error") errors.push(`${proof.label}: ${proof.message}`);
  }
  fixes.push(...result.consistency.map(problemLine));
  return { fixes, errors, reviewers };
}

/**
 * Renders the report: one line when everything passed, the fixes when
 * something failed, and nothing a reader does not need.
 * @param {object} input
 * @param {EntryResult[]} input.results
 * @param {"pass" | "fail" | "error"} input.outcome
 * @param {Problem[] | null} [input.fileProblems]  Problems with the pull request's files, or null in local mode.
 * @param {{ number: number, closed: boolean } | null} [input.attempt]  The attempt this run used, null when attempts do not apply.
 * @param {"pr" | "local"} [input.mode]
 * @param {boolean} [input.retargeted]  True when the bot moved this pull request to staging.
 * @returns {string}
 */
export function renderReport({ results, outcome, fileProblems = null, attempt = null, mode = "pr", retargeted = false }) {
  const slugs = results.map((r) => r.slug);
  const lines = [];
  if (mode === "pr") lines.push(buildMarker(outcome, slugs));

  const title = { pass: "Listing check passed", fail: "Listing check failed", error: "Listing check could not finish" }[outcome];
  lines.push(`## ${title}`, "");

  const multiple = results.length > 1;
  const notes = results.map((result) => ({ result, ...entryNotes(result) }));
  const prefix = (result) => (multiple ? `${code(result.slug)}: ` : "");
  const reviewers = notes.flatMap((n) => n.reviewers.map((r) => `${prefix(n.result)}${r}`));
  const errors = notes.flatMap((n) => n.errors.map((e) => `${prefix(n.result)}${e}`));

  if (outcome === "pass") {
    if (results.length === 0) {
      lines.push("This pull request changes no listing.");
    } else if (!multiple) {
      const [only] = results;
      lines.push(
        only.vouchedBy
          ? `${code(only.slug)} is ${only.existing ? "already listed and " : ""}verified by the Altana team.`
          : `${code(only.slug)} passed: ${passedChecks(only)}.`,
      );
    } else {
      lines.push(`${count(results.length, "listing", "listings")} passed.`);
      for (const kind of KINDS) {
        const of = results.filter((r) => kindOf(r) === kind);
        if (of.length === 0) continue;
        const names = kind.names ? `: ${of.map((r) => code(r.slug)).join(", ")}` : "";
        lines.push(`- ${of.length} ${kind.summary}${names}`);
      }
      lines.push(
        "",
        "<details><summary>Every listing</summary>",
        "",
        "| Listing | Result |",
        "| --- | --- |",
        ...results.map((r) => {
          const kind = kindOf(r);
          return `| ${code(r.slug)} | ${kind.table}${kind.names ? `: ${passedChecks(r)}` : ""} |`;
        }),
        "",
        "</details>",
      );
    }
    lines.push("");
  } else if (outcome === "fail") {
    const groups = [];
    if (fileProblems?.length) groups.push({ heading: "This pull request", items: fileProblems.map(problemLine) });
    for (const n of notes) if (n.fixes.length) groups.push({ heading: code(n.result.slug), items: n.fixes });
    const total = groups.reduce((sum, g) => sum + g.items.length, 0);
    if (groups.length === 1) {
      lines.push(`${groups[0].heading} has ${count(total, "thing", "things")} to fix:`, "");
      groups[0].items.forEach((item, i) => lines.push(`${i + 1}. ${item}`));
      lines.push("");
    } else {
      lines.push(`${count(total, "thing", "things")} to fix:`, "");
      for (const group of groups) {
        lines.push(`**${group.heading}**`, "");
        group.items.forEach((item, i) => lines.push(`${i + 1}. ${item}`));
        lines.push("");
      }
    }
    const passed = results.filter((r) => r.outcome === "pass").length;
    if (multiple && passed) lines.push(`The other ${count(passed, "listing", "listings")} passed.`, "");
    if (errors.length) lines.push("Could not check:", "", ...errors.map((e) => `- ${e}`), "");
  } else {
    lines.push("A service the check needs did not answer, so this run does not count as an attempt.", "");
    if (errors.length) lines.push("Could not check:", "", ...errors.map((e) => `- ${e}`), "");
  }

  if (reviewers.length && outcome !== "fail") lines.push("For reviewers:", "", ...reviewers.map((r) => `- ${r}`), "");
  if (retargeted) lines.push("This pull request now targets `staging`, where the Altana team reviews listings before they go live.", "");

  if (mode === "local") {
    lines.push(`Checked locally. On a pull request, a failed check uses one of ${MAX_ATTEMPTS} attempts.`);
  } else if (outcome === "pass") {
    lines.push(`The Altana team will review ${multiple ? "them" : "it"} next.`);
  } else if (outcome === "error") {
    lines.push("Push a new commit to run the check again, or wait a few minutes first.");
  } else if (attempt?.closed) {
    lines.push(`That was attempt ${attempt.number} of ${MAX_ATTEMPTS}, so this pull request is now closed. If you think a check got it wrong, ${contactLink("contact the Altana team")}.`);
  } else if (attempt) {
    lines.push(`Attempt ${attempt.number} of ${MAX_ATTEMPTS}. Push a fix and the check runs again.`);
  } else {
    lines.push("Push a fix and the check runs again.");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * The comment on a pull request opened after all attempts are used.
 * @param {{ author: string, slugs: string[] }} input
 */
export function renderLimitComment({ author, slugs }) {
  return [
    buildMarker("limit", slugs),
    "## Listing check: no attempts left",
    "",
    `${code(author)} has used all ${MAX_ATTEMPTS} attempts, so this pull request is closed. ${contactLink("Contact the Altana team")} and they will help you get listed.`,
    "",
  ].join("\n");
}
