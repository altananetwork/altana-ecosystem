/**
 * Runs every check for one entry: format, website domain, Altana use, and
 * whether chains and status match the proofs. Used by the local CLI and by
 * the pull request bot, so both print the same report.
 */
import { checkDomain } from "./domain.mjs";
import { checkProofs } from "./proofs.mjs";
import { code, isPlainObject } from "./util.mjs";
import { DOMAIN_METHODS, GITHUB_LOGIN_PATTERN, OTHER, effectiveVouch, isPublicHostname, parseHttpsUrl, proofLogin, validateEntry } from "./validate.mjs";

/** @typedef {import("./util.mjs").Problem} Problem */
/** @typedef {import("./domain.mjs").DomainResult} DomainResult */
/** @typedef {import("./proofs.mjs").ProofResult} ProofResult */

/**
 * @typedef {object} EntryResult
 * @property {string} file
 * @property {string} slug
 * @property {string | null} vouchedBy
 * @property {boolean} [existing]  True when the listing is already in the registry and this change edits it.
 * @property {Problem[]} format
 * @property {DomainResult | null} domain
 * @property {ProofResult[]} proofs
 * @property {Problem[]} consistency
 * @property {{ choice: "who" | "how", text: string }[]} otherChoices  What the team wrote for Other, for the reviewers.
 * @property {"pass" | "fail" | "error"} outcome
 */

/**
 * The worst of several outcomes: any fail is a fail, then any error.
 * A definite fail counts as an attempt even when another check could not run.
 * @param {string[]} statuses
 * @returns {"pass" | "fail" | "error"}
 */
/**
 * What a team wrote for Other in who or how, once the format check accepts
 * it, so the report can show the reviewers the new kind of team or use.
 * @param {unknown} entry
 * @param {Problem[]} format
 * @returns {{ choice: "who" | "how", text: string }[]}
 */
export function otherChoices(entry, format) {
  if (!isPlainObject(entry)) return [];
  const e = /** @type {Record<string, unknown>} */ (entry);
  const bad = new Set(format.map((problem) => problem.field));
  const found = [];
  if (e.who === OTHER && typeof e.whoOther === "string" && !bad.has("whoOther")) {
    found.push({ choice: /** @type {const} */ ("who"), text: e.whoOther });
  }
  if (Array.isArray(e.how) && e.how.includes(OTHER) && typeof e.howOther === "string" && !bad.has("howOther")) {
    found.push({ choice: /** @type {const} */ ("how"), text: e.howOther });
  }
  return found;
}

export function worstOutcome(statuses) {
  if (statuses.includes("fail")) return "fail";
  if (statuses.includes("error")) return "error";
  return "pass";
}

/** Whether the fields the domain check needs are all usable. */
function domainReady(entry, login) {
  const v = entry.verification;
  const url = parseHttpsUrl(entry.website);
  if (!url || !isPublicHostname(url.hostname)) return false;
  if (!isPlainObject(v) || !DOMAIN_METHODS.includes(v.domain)) return false;
  if (typeof login !== "string" || !GITHUB_LOGIN_PATTERN.test(login)) return false;
  if (v.domain === "github-org" && (typeof v.githubOrg !== "string" || !GITHUB_LOGIN_PATTERN.test(v.githubOrg))) return false;
  return true;
}

/**
 * @param {object} input
 * @param {unknown} input.entry            The parsed entry (ignored when parseError is set).
 * @param {string} input.file              Like `entries/my-team.json`.
 * @param {string} [input.parseError]      Why the file is not valid JSON.
 * @param {string} [input.readError]       Why the file could not be read at all.
 * @param {any} input.taxonomy
 * @param {{ file: string, entry: any }[]} [input.others]
 * @param {string | null} [input.author]
 * @param {any} [input.previous]           The entry on the base branch, when it exists.
 * @param {string | null} [input.logoSvg]
 * @param {number} [input.logoBytes]       The logo's real size, when only part of it was read.
 * @param {typeof fetch} [input.fetch]
 * @param {(config: any) => any} [input.getClient]
 * @param {string} [input.githubToken]
 * @param {Function} [input.parse]         Attribution parser, for tests.
 * @param {(ms: number) => Promise<void>} [input.sleep]  Waits between RPC tries, for tests.
 * @returns {Promise<EntryResult>}
 */
export async function checkEntry({
  entry,
  file,
  parseError,
  readError,
  taxonomy,
  others = [],
  author = null,
  previous,
  logoSvg = null,
  logoBytes,
  fetch = globalThis.fetch,
  getClient,
  githubToken,
  parse,
  sleep,
}) {
  const stem = String(file).replace(/\\/g, "/").split("/").pop()?.replace(/\.json$/, "") ?? "";
  /** @type {EntryResult} */
  const result = {
    file,
    slug: isPlainObject(entry) && typeof entry.slug === "string" ? entry.slug : stem,
    vouchedBy: null,
    existing: isPlainObject(previous),
    format: [],
    domain: null,
    proofs: [],
    consistency: [],
    otherChoices: [],
    outcome: "pass",
  };

  if (readError) {
    result.format = [{ field: null, message: readError, fix: `Add the file ${code(file)}.` }];
    result.outcome = "fail";
    return result;
  }
  if (parseError) {
    result.format = [{ field: null, message: `${code(file)} is not valid JSON: ${code(parseError)}.`, fix: "Fix the JSON. Look for a missing comma, quote or bracket." }];
    result.outcome = "fail";
    return result;
  }

  const maintainers = taxonomy.maintainers ?? [];
  result.format = validateEntry({ entry, file, taxonomy, others, author, maintainers, logoSvg, logoBytes, previous });
  result.otherChoices = otherChoices(entry, result.format);
  if (!isPlainObject(entry)) {
    result.outcome = "fail";
    return result;
  }

  result.vouchedBy = effectiveVouch({ entry, author, maintainers, previous });
  if (result.vouchedBy) {
    result.domain = { status: "skipped", message: `Vouched by ${code(result.vouchedBy)}.` };
  } else {
    // A team proves its own domain, also when a maintainer edits its listing.
    const login = proofLogin({ entry, author, maintainers, previous });
    const [domain, proofs] = await Promise.all([
      domainReady(entry, login)
        ? checkDomain({ entry, login: /** @type {string} */ (login), fetch, token: githubToken })
        : Promise.resolve(/** @type {DomainResult} */ ({ status: "skipped", message: "Not checked until the format problems are fixed." })),
      checkProofs({ entry, taxonomy, ...(getClient ? { getClient } : {}), ...(parse ? { parse } : {}), ...(sleep ? { sleep } : {}) }),
    ]);
    result.domain = domain;
    result.proofs = proofs.proofs;
    result.consistency = proofs.consistency;
  }

  result.outcome = worstOutcome([
    result.format.length ? "fail" : "pass",
    result.domain?.status ?? "pass",
    ...result.proofs.map((p) => p.status),
    result.consistency.length ? "fail" : "pass",
  ]);
  return result;
}
