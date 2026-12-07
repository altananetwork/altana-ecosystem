/**
 * Format checks for one ecosystem entry and its logo. Pure: no network and no
 * file system, so the same checks run offline in CI, locally and in the bot.
 *
 * These checks are the authority. schema/entry.schema.json mirrors them for
 * editor autocomplete, and test/validate.test.mjs keeps the two in step.
 */
import { code, equalsIgnoreCase, getPath, isMaintainer, isPlainObject, jsonEqual, networkConfig, sameLogin } from "./util.mjs";

/** @typedef {import("./util.mjs").Problem} Problem */

export const LIMITS = Object.freeze({
  slug: { max: 48 },
  name: { min: 1, max: 48 },
  description: { min: 10, max: 120 },
  altanaUse: { min: 10, max: 160 },
  keywords: { maxItems: 10, min: 2, max: 32 },
  notes: { max: 1000 },
  other: { min: 3, max: 40 },
  proofs: { min: 1, max: 6 },
  logoBytes: 100 * 1024,
});

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** The id of the Other choice in who and how. Its text goes in whoOther or howOther. */
export const OTHER = "other";
/** Words, digits, spaces and a little punctuation: no @, links, markup or line breaks. */
export const OTHER_TEXT_PATTERN = /^[\p{L}\p{N} &,.'+/()]+$/u;
export const X_PATTERN = /^[A-Za-z0-9_]{1,15}$/;
export const GITHUB_LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
export const APP_CODE_PATTERN = /^[a-z0-9_]{1,32}$/;
export const TX_PATTERN = /^0x[0-9a-fA-F]{64}$/;
export const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
export const NETWORKS = Object.freeze(["mainnet", "testnet"]);
export const DOMAIN_METHODS = Object.freeze(["dns", "file", "github-org"]);

/** Fields only a maintainer may set, in a pull request a maintainer opens. */
export const MAINTAINER_ONLY_FIELDS = Object.freeze(["featured", "featuredOrder", "caseStudy", "cover", "example", "hackathons", "verification.vouchedBy"]);

/** A featured team's own graphic, as a raster image next to its logo. */
export const COVER_PATTERN = /^covers\/([a-z0-9]+(?:-[a-z0-9]+)*)\.(png|jpg|webp)$/;

/** A logo as a picture, for a team that has no SVG. Only the Altana team sets one. */
export const LOGO_PICTURE_PATTERN = /^logos\/([a-z0-9]+(?:-[a-z0-9]+)*)\.(png|jpg|webp)$/;

export const TOP_LEVEL_FIELDS = Object.freeze([
  "$schema",
  "slug",
  "name",
  "description",
  "altanaUse",
  "who",
  "whoOther",
  "how",
  "howOther",
  "chains",
  "status",
  "website",
  "app",
  "x",
  "docs",
  "logo",
  "cover",
  "keywords",
  "hackathons",
  "featured",
  "featuredOrder",
  "caseStudy",
  "example",
  "notes",
  "verification",
]);
export const REQUIRED_FIELDS = Object.freeze([
  "slug",
  "name",
  "description",
  "altanaUse",
  "who",
  "how",
  "chains",
  "status",
  "verification",
]);
export const VERIFICATION_FIELDS = Object.freeze(["github", "domain", "githubOrg", "proofs", "vouchedBy"]);
export const PROOF_FIELDS = Object.freeze({
  attribution: ["type", "chain", "network", "appCode", "tx"],
  wallet: ["type", "chain", "network", "address"],
});

/**
 * Codes Altana sends for everyone, so none of them can stand for one team:
 * `altana` is on every SDK transaction, and `altana_mcp` on every transaction
 * sent through the Altana MCP server.
 */
const SHARED_APP_CODES = Object.freeze({
  altana: {
    message: "is the code every Altana transaction carries.",
    fix: "Use your own app code, the appCode you pass to createClient.",
  },
  altana_mcp: {
    message: "is the code the Altana MCP server sends for every agent that uses it.",
    fix: "Use your own app code. On the MCP server, set ALTANA_APP_CODE to add it.",
  },
});
const isSharedAppCode = (value) => Object.hasOwn(SHARED_APP_CODES, value);

const ids = (list) => (Array.isArray(list) ? list.map((item) => item.id) : []);
const listOf = (values) => values.map((v) => code(v)).join(", ");
const orList = (values) => {
  const shown = values.map((v) => code(v));
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} or ${shown[shown.length - 1]}`;
};

/**
 * The maintainer whose vouch counts for this entry, or null.
 *
 * A vouch counts when `verification.vouchedBy` names a maintainer and either
 * no author is known (local and offline checks), the author is a maintainer,
 * or a team left an existing vouch exactly as it was.
 *
 * @param {{ entry: any, author?: string | null, maintainers: readonly string[], previous?: any }} input
 * @returns {string | null}
 */
export function effectiveVouch({ entry, author, maintainers, previous }) {
  const by = getPath(entry, "verification.vouchedBy");
  if (typeof by !== "string" || !maintainers.includes(by)) return null;
  if (author == null || isMaintainer(author, maintainers)) return by;
  return getPath(previous, "verification.vouchedBy") === by ? by : null;
}

/**
 * True when a maintainer edits a team's listing and leaves
 * `verification.github` as the team set it, so the team's own domain proof
 * still counts, for example when the Altana team adds a hackathon tag.
 *
 * @param {{ entry: any, author?: string | null, maintainers: readonly string[], previous?: any }} input
 */
export function maintainerKeptTeamProof({ entry, author, maintainers, previous }) {
  const github = getPath(entry, "verification.github");
  const before = getPath(previous, "verification.github");
  return isMaintainer(author, maintainers) && typeof github === "string" && typeof before === "string" && sameLogin(github, before);
}

/**
 * The GitHub account whose domain proof counts: the team's own when a
 * maintainer kept it, otherwise the account that opened the pull request, or
 * `verification.github` when no author is known.
 *
 * @param {{ entry: any, author?: string | null, maintainers: readonly string[], previous?: any }} input
 * @returns {string | null}
 */
export function proofLogin({ entry, author, maintainers, previous }) {
  const github = getPath(entry, "verification.github");
  if (maintainerKeptTeamProof({ entry, author, maintainers, previous })) return github;
  return author ?? (typeof github === "string" ? github : null);
}

/**
 * Whether a hostname is a public domain name: at least one dot, letters in
 * the last label, no IP address, no localhost.
 * @param {string} hostname
 */
export function isPublicHostname(hostname) {
  return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname);
}

/**
 * Parses a URL the way the checks accept it: https, no user name or password.
 * @param {unknown} value
 * @returns {URL | null}
 */
export function parseHttpsUrl(value) {
  if (typeof value !== "string" || !value.startsWith("https://") || /\s/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Finds what the copy rules forbid in a line of text: em and en dashes, and
 * hyphens joining two words.
 * @param {string} text
 * @returns {{ dashes: boolean, joined: string[] }}
 */
export function copyIssues(text) {
  const dashes = /[‒–—―−]/.test(text);
  const joined = [...new Set(text.match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu) ?? [])];
  return { dashes, joined };
}

/**
 * Validates one entry. Returns every problem found, each with a plain fix.
 *
 * @param {object} input
 * @param {unknown} input.entry          The parsed entry.
 * @param {string} input.file            Its path, like `entries/my-team.json`.
 * @param {any} input.taxonomy           taxonomy.json.
 * @param {{ file: string, entry: any }[]} [input.others]  Every other entry in the registry.
 * @param {string | null} [input.author] Who opened the pull request. Unknown in local mode.
 * @param {readonly string[]} [input.maintainers]  Defaults to taxonomy.json `maintainers`.
 * @param {string | null} [input.logoSvg] The logo file's text, or null when it does not exist.
 * @param {number} [input.logoBytes]     The logo's real size, when only part of it was read.
 * @param {any} [input.previous]         The entry as it is on the base branch, when it already exists.
 * @returns {Problem[]}
 */
export function validateEntry({ entry, file, taxonomy, others = [], author = null, maintainers, logoSvg = null, logoBytes, previous }) {
  /** @type {Problem[]} */
  const problems = [];
  const add = (field, message, fix) => problems.push({ field, message, fix });
  maintainers = maintainers ?? taxonomy?.maintainers ?? [];

  const base = String(file ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  const stem = base.replace(/\.json$/, "");

  if (!isPlainObject(entry)) {
    add(null, "The file must hold one JSON object.", "Start the file with { and end it with }, like the example in the README.");
    return problems;
  }
  /** @type {Record<string, any>} */
  const e = entry;

  const slug = typeof e.slug === "string" && SLUG_PATTERN.test(e.slug) ? e.slug : null;
  const pathSlug = slug ?? (SLUG_PATTERN.test(stem) ? stem : "your-slug");
  const vouchedBy = effectiveVouch({ entry: e, author, maintainers, previous });
  const authorIsMaintainer = isMaintainer(author, maintainers);

  // Unknown fields.
  if (e.$schema !== undefined && typeof e.$schema !== "string") add("$schema", `${code("$schema")} must be text.`, `Set it to ${code("../schema/entry.schema.json")} or remove it.`);
  for (const key of Object.keys(e)) {
    if (!TOP_LEVEL_FIELDS.includes(key)) add(key, `${code(key)} is not a field an entry can have.`, "Remove it. The README lists every field.");
  }

  // Required fields.
  const requiredFix = {
    slug: `Add ${code(`"slug": "${pathSlug}"`)}, the same as the file name.`,
    name: "Add your team's name.",
    description: "Add one line of 10 to 120 characters on what your team does.",
    altanaUse: "Add one line of 10 to 160 characters on how you use Altana.",
    who: `Add one of: ${listOf(ids(taxonomy?.who))}.`,
    how: `Add a list with at least one of: ${listOf(ids(taxonomy?.how))}.`,
    chains: `Add the chains your proofs are on, like ${code('["bnb-chain"]')}.`,
    status: `Add ${code('"mainnet"')} or ${code('"testnet"')}.`,
    verification: "Add a verification section. The README shows how.",
  };
  for (const field of REQUIRED_FIELDS) {
    if (e[field] === undefined) add(field, `${code(field)} is missing.`, requiredFix[field]);
  }

  // Strings with lengths.
  const checkText = (field, { min = 0, max }) => {
    const value = e[field];
    if (value === undefined) return false;
    if (typeof value !== "string") {
      add(field, `${code(field)} must be text.`, "Write it in double quotes.");
      return false;
    }
    const length = [...value].length;
    if (min > 0 && value.trim() === "") {
      add(field, `${code(field)} is empty.`, `Write at least ${min} characters.`);
    } else if (length < min) {
      add(field, `${code(field)} has ${length} characters.`, `Write at least ${min} characters.`);
    } else if (length > max) {
      add(field, `${code(field)} has ${length} characters.`, `Shorten it to ${max} characters or fewer.`);
    }
    return true;
  };

  // slug
  if (e.slug !== undefined) {
    if (typeof e.slug !== "string" || !SLUG_PATTERN.test(e.slug) || e.slug.length > LIMITS.slug.max) {
      add(
        "slug",
        `${code(e.slug)} is not a valid slug.`,
        `Use up to ${LIMITS.slug.max} lowercase letters and digits, with single hyphens between words, like ${code("my-team")}.`,
      );
    } else if (e.slug !== stem) {
      add("slug", `The file is named ${code(base)}, but slug is ${code(e.slug)}.`, `Name the file ${code(`entries/${e.slug}.json`)}, or change slug to match the file name.`);
    }
  }

  checkText("name", LIMITS.name);
  for (const field of ["description", "altanaUse"]) {
    if (checkText(field, LIMITS[field])) {
      const { dashes, joined } = copyIssues(e[field]);
      if (dashes) add(field, `${code(field)} has an em dash or an en dash.`, "Use a comma or a period instead.");
      if (joined.length) {
        add(
          field,
          `${code(field)} joins words with a hyphen: ${listOf(joined)}.`,
          `Write them as one word or as two, like ${code("onchain")}, not ${code("on-chain")}.`,
        );
      }
    }
  }

  // who
  if (e.who !== undefined && !ids(taxonomy?.who).includes(e.who)) {
    add("who", `${code(e.who)} is not a known category.`, `Use one of: ${listOf(ids(taxonomy?.who))}.`);
  }

  // Other, with its text: required with the choice, and only with it.
  const checkOther = (field, chosen, choice) => {
    if (chosen) {
      if (e[field] === undefined) {
        add(field, `You picked ${code(OTHER)} for ${code(choice)}, but ${code(field)} is missing.`, `Add ${code(field)} with a few words, up to ${LIMITS.other.max} characters. The Altana team reviews it.`);
      } else if (checkText(field, LIMITS.other)) {
        const value = e[field];
        if (!OTHER_TEXT_PATTERN.test(value)) {
          add(field, `${code(field)} has characters it can not hold.`, `Use only letters, digits, spaces and & , . ' + / ( ), with no dashes or hyphens: write ${code("onchain")}, not ${code("on-chain")}.`);
        }
      }
    } else if (e[field] !== undefined) {
      add(field, `${code(field)} is only for ${code(choice)} with ${code(OTHER)}.`, `Remove ${code(field)}, or pick ${code(OTHER)} for ${code(choice)}.`);
    }
  };
  checkOther("whoOther", e.who === OTHER, "who");
  checkOther("howOther", Array.isArray(e.how) && e.how.includes(OTHER), "how");

  // how and chains
  const checkIdList = (field, allowed, example) => {
    const value = e[field];
    if (value === undefined) return;
    if (!Array.isArray(value)) {
      add(field, `${code(field)} must be a list.`, `Write it as a list, like ${code(example)}.`);
      return;
    }
    if (value.length === 0) add(field, `${code(field)} is empty.`, `Add at least one of: ${listOf(allowed)}.`);
    const seen = new Set();
    for (const item of value) {
      if (!allowed.includes(item)) add(field, `${code(item)} is not a known value for ${code(field)}.`, `Use only: ${listOf(allowed)}.`);
      else if (seen.has(item)) add(field, `${code(item)} is listed twice in ${code(field)}.`, "List each value once.");
      seen.add(item);
    }
  };
  checkIdList("how", ids(taxonomy?.how), '["pay-for-services"]');
  checkIdList("chains", ids(taxonomy?.chains), '["bnb-chain"]');

  // status
  if (e.status !== undefined && !ids(taxonomy?.statuses).includes(e.status)) {
    add("status", `${code(e.status)} is not a known status.`, `Use ${code("mainnet")} or ${code("testnet")}.`);
  }

  // URLs
  for (const field of ["website", "app", "docs", "caseStudy"]) {
    if (e[field] === undefined) continue;
    const url = parseHttpsUrl(e[field]);
    if (!url) {
      add(field, `${code(e[field])} is not a full https address.`, `Use an address that starts with ${code("https://")}, like ${code("https://example.com")}.`);
    } else if (field === "website" && !isPublicHostname(url.hostname)) {
      add(field, `${code(url.hostname)} is not a public domain name.`, `Use your website's domain name, like ${code("https://example.com")}.`);
    }
  }
  if (e.website === undefined && !vouchedBy) {
    add("website", `${code("website")} is missing.`, `Add your website, like ${code("https://example.com")}.`);
  }

  // x
  if (e.x !== undefined && (typeof e.x !== "string" || !X_PATTERN.test(e.x))) {
    add("x", `${code(e.x)} is not a valid X handle.`, "Write the handle without the @: up to 15 letters, digits or underscores.");
  }

  // keywords
  if (e.keywords !== undefined) {
    const { maxItems, min, max } = LIMITS.keywords;
    if (!Array.isArray(e.keywords)) {
      add("keywords", `${code("keywords")} must be a list.`, `Write it as a list, like ${code('["payments", "x402"]')}.`);
    } else {
      if (e.keywords.length > maxItems) add("keywords", `There are ${e.keywords.length} keywords.`, `Keep ${maxItems} or fewer.`);
      const seen = new Set();
      for (const keyword of e.keywords) {
        if (typeof keyword !== "string") {
          add("keywords", `${code(keyword)} is not text.`, "Write each keyword in double quotes.");
          continue;
        }
        const length = [...keyword].length;
        if (length < min || length > max) add("keywords", `The keyword ${code(keyword)} has ${length} characters.`, `Use ${min} to ${max} characters.`);
        const key = keyword.toLowerCase();
        if (seen.has(key)) add("keywords", `The keyword ${code(keyword)} is listed twice.`, "List each keyword once.");
        seen.add(key);
      }
    }
  }

  // hackathons: the hackathons the team entered, by id from taxonomy.json. Set by the Altana team.
  if (e.hackathons !== undefined) {
    const known = ids(taxonomy?.hackathons);
    if (!Array.isArray(e.hackathons) || e.hackathons.length === 0) {
      add("hackathons", `${code("hackathons")} must be a list with at least one hackathon.`, `Write it as a list, like ${code('["agents-open-for-business"]')}, or remove it.`);
    } else {
      const seen = new Set();
      for (const id of e.hackathons) {
        if (!known.includes(id)) add("hackathons", `${code(id)} is not a hackathon in taxonomy.json.`, `Use one of ${listOf(known)}.`);
        else if (seen.has(id)) add("hackathons", `${code(id)} is listed twice.`, "List each hackathon once.");
        seen.add(id);
      }
    }
  }

  // booleans and notes
  for (const field of ["featured", "example"]) {
    if (e[field] !== undefined && typeof e[field] !== "boolean") add(field, `${code(field)} must be true or false.`, "Write true or false without quotes.");
  }
  checkText("notes", LIMITS.notes);

  // featuredOrder: where a featured team sits among the others, 1 first.
  if (e.featuredOrder !== undefined) {
    if (!Number.isInteger(e.featuredOrder) || e.featuredOrder < 1 || e.featuredOrder > 99) {
      add("featuredOrder", `${code("featuredOrder")} must be a whole number from 1 to 99.`, "Write it without quotes, like 1.");
    } else if (e.featured !== true) {
      add("featuredOrder", `${code("featuredOrder")} is only for featured teams.`, `Set ${code("featured")} to true, or remove ${code("featuredOrder")}.`);
    }
  }

  // logo: an SVG, or a picture the Altana team set (checked on disk by validate-all).
  const expectedLogo = `logos/${pathSlug}.svg`;
  const picture = typeof e.logo === "string" ? LOGO_PICTURE_PATTERN.exec(e.logo) : null;
  if (picture && picture[1] === pathSlug) {
    if (author != null && !authorIsMaintainer && !jsonEqual(e.logo, getPath(previous, "logo"))) {
      add("logo", "Only the Altana team can use a picture as a logo.", `Export your logo as an SVG file at ${code(expectedLogo)}.`);
    }
  } else if (e.logo !== undefined) {
    if (e.logo !== expectedLogo) {
      add("logo", `${code("logo")} is ${code(e.logo)}.`, `Set it to ${code(expectedLogo)} and put your SVG logo at that path.`);
    } else if (logoSvg == null) {
      add("logo", `${code(expectedLogo)} is missing.`, `Add your logo as an SVG file at ${code(expectedLogo)}.`);
    } else {
      problems.push(...validateSvg(logoSvg, { bytes: logoBytes }));
    }
  } else if (!vouchedBy) {
    add("logo", `${code("logo")} is missing.`, `Add ${code(`"logo": "${expectedLogo}"`)} and put your SVG logo at that path.`);
  }

  // cover: the team's own graphic for the featured row. Checked on disk by validate-all.
  if (e.cover !== undefined) {
    const match = typeof e.cover === "string" ? COVER_PATTERN.exec(e.cover) : null;
    if (!match || match[1] !== pathSlug) {
      add("cover", `${code("cover")} is ${code(e.cover)}.`, `Set it to ${code(`covers/${pathSlug}.png`)}, or the same name ending in .jpg or .webp.`);
    }
  }

  // Fields only maintainers set. A team may keep a value the Altana team set before.
  if (author != null && !authorIsMaintainer) {
    for (const field of MAINTAINER_ONLY_FIELDS) {
      const value = getPath(e, field);
      if (value !== undefined && !jsonEqual(value, getPath(previous, field))) {
        add(field, `Only the Altana team can set ${code(field)}.`, `Remove ${code(field)} from your entry.`);
      }
    }
  }

  // verification
  const v = e.verification;
  if (v !== undefined && !isPlainObject(v)) {
    add("verification", `${code("verification")} must be an object.`, "Write it as an object, like the example in the README.");
  } else if (isPlainObject(v)) {
    const keptTeamProof = maintainerKeptTeamProof({ entry: e, author, maintainers, previous });
    validateVerification({ v, add, taxonomy, maintainers, author, vouchedBy, keptTeamProof });
  }

  // Unique across the registry.
  const mine = base;
  const rest = others.filter((other) => String(other.file).replace(/\\/g, "/").split("/").pop() !== mine && isPlainObject(other.entry));
  if (slug) {
    const clash = rest.find((other) => other.entry.slug === slug);
    if (clash) add("slug", `Another entry already uses the slug ${code(slug)}.`, "Pick a different slug and rename both files to match.");
  }
  const proofs = Array.isArray(v?.proofs) ? v.proofs : [];
  proofs.forEach((proof, i) => {
    if (!isPlainObject(proof)) return;
    if (proof.type === "attribution" && typeof proof.appCode === "string" && !isSharedAppCode(proof.appCode)) {
      const owner = rest.find((other) => otherProofs(other.entry).some((p) => p?.type === "attribution" && p.appCode === proof.appCode));
      if (owner) {
        add(
          `verification.proofs[${i}].appCode`,
          `The app code ${code(proof.appCode)} is already used by ${code(owner.entry.slug)}.`,
          "Use the app code your own app sends.",
        );
      }
    }
    if (proof.type === "wallet" && typeof proof.address === "string") {
      const owner = rest.find((other) => otherProofs(other.entry).some((p) => p?.type === "wallet" && equalsIgnoreCase(p.address, proof.address)));
      if (owner) {
        add(
          `verification.proofs[${i}].address`,
          `The wallet ${code(proof.address)} is already the proof for ${code(owner.entry.slug)}.`,
          "Use a Smart Agentic Wallet your own team runs.",
        );
      }
    }
  });

  return problems;
}

/** @param {any} entry */
function otherProofs(entry) {
  const proofs = getPath(entry, "verification.proofs");
  return Array.isArray(proofs) ? proofs : [];
}

/**
 * @param {{ v: Record<string, any>, add: Function, taxonomy: any, maintainers: readonly string[], author: string | null, vouchedBy: string | null, keptTeamProof?: boolean }} input
 */
function validateVerification({ v, add, taxonomy, maintainers, author, vouchedBy, keptTeamProof = false }) {
  for (const key of Object.keys(v)) {
    if (!VERIFICATION_FIELDS.includes(key)) {
      add(`verification.${key}`, `${code(`verification.${key}`)} is not a field verification can have.`, "Remove it. The README lists every field.");
    }
  }

  if (v.vouchedBy !== undefined && !maintainers.includes(v.vouchedBy)) {
    add("verification.vouchedBy", `${code(v.vouchedBy)} is not an Altana maintainer.`, "Remove verification.vouchedBy. Only the Altana team sets it.");
  }

  // github
  if (v.github !== undefined && (typeof v.github !== "string" || !GITHUB_LOGIN_PATTERN.test(v.github))) {
    add("verification.github", `${code(v.github)} is not a valid GitHub username.`, "Use the GitHub username that opens the pull request.");
  } else if (!vouchedBy) {
    if (v.github === undefined) {
      add(
        "verification.github",
        `${code("verification.github")} is missing.`,
        author ? `Set it to ${code(author)}, the account that opened this pull request.` : "Add the GitHub username that opens the pull request.",
      );
    } else if (author && !sameLogin(v.github, author) && !keptTeamProof) {
      add(
        "verification.github",
        `${code("verification.github")} is ${code(v.github)}, but ${code(author)} opened this pull request.`,
        `Set it to ${code(author)}, or open the pull request from the ${code(v.github)} account.`,
      );
    }
  }

  // domain and githubOrg
  const methodsFix = `Set it to ${orList(DOMAIN_METHODS)}. The README explains each one.`;
  if (v.domain !== undefined && !DOMAIN_METHODS.includes(v.domain)) {
    add("verification.domain", `${code(v.domain)} is not a way to prove your domain.`, methodsFix);
  } else if (v.domain === undefined && !vouchedBy) {
    add("verification.domain", `${code("verification.domain")} is missing.`, methodsFix);
  }
  if (v.domain === "github-org") {
    if (v.githubOrg === undefined) {
      add("verification.githubOrg", `${code("verification.githubOrg")} is missing.`, "Add the GitHub organization that owns your website's domain.");
    }
  } else if (v.githubOrg !== undefined && DOMAIN_METHODS.includes(v.domain)) {
    add("verification.githubOrg", `${code("verification.githubOrg")} is only used with ${code("github-org")}.`, `Remove it, or set ${code("verification.domain")} to ${code("github-org")}.`);
  }
  if (v.githubOrg !== undefined && (typeof v.githubOrg !== "string" || !GITHUB_LOGIN_PATTERN.test(v.githubOrg))) {
    add("verification.githubOrg", `${code(v.githubOrg)} is not a valid GitHub organization name.`, `Use the name from the organization's GitHub address, like ${code("my-org")} in ${code("github.com/my-org")}.`);
  }

  // proofs
  const { min, max } = LIMITS.proofs;
  if (v.proofs === undefined) {
    if (!vouchedBy) add("verification.proofs", "There is no proof that you use Altana.", "Add at least one attribution or wallet proof. The README shows both.");
    return;
  }
  if (!Array.isArray(v.proofs)) {
    add("verification.proofs", `${code("verification.proofs")} must be a list.`, "Write it as a list of proofs, like the example in the README.");
    return;
  }
  if (v.proofs.length < min) {
    if (vouchedBy) add("verification.proofs", `${code("verification.proofs")} is empty.`, "Remove it, or add a proof.");
    else add("verification.proofs", "There is no proof that you use Altana.", "Add at least one attribution or wallet proof. The README shows both.");
  }
  if (v.proofs.length > max) add("verification.proofs", `There are ${v.proofs.length} proofs.`, `Keep ${max} or fewer, one per chain is enough.`);

  const chainIds = ids(taxonomy?.chains);
  v.proofs.forEach((proof, i) => {
    const at = `verification.proofs[${i}]`;
    if (!isPlainObject(proof)) {
      add(at, `Proof ${i + 1} must be an object.`, "Write each proof as an object, like the examples in the README.");
      return;
    }
    const fields = PROOF_FIELDS[proof.type];
    if (!fields) {
      add(`${at}.type`, `${code(proof.type)} is not a kind of proof.`, `Use ${code("attribution")} or ${code("wallet")}.`);
      return;
    }
    for (const key of Object.keys(proof)) {
      if (!fields.includes(key)) add(`${at}.${key}`, `A ${proof.type} proof can not have ${code(key)}.`, `Remove it. A ${proof.type} proof has ${listOf(fields)}.`);
    }
    for (const key of fields) {
      if (proof[key] === undefined) add(`${at}.${key}`, `Proof ${i + 1} has no ${code(key)}.`, `Add ${code(key)}. A ${proof.type} proof has ${listOf(fields)}.`);
    }
    if (proof.chain !== undefined && !chainIds.includes(proof.chain)) {
      add(`${at}.chain`, `${code(proof.chain)} is not a chain Altana serves.`, `Use one of: ${listOf(chainIds)}.`);
    }
    if (proof.network !== undefined && !NETWORKS.includes(proof.network)) {
      add(`${at}.network`, `${code(proof.network)} is not a network.`, `Use ${code("mainnet")} or ${code("testnet")}.`);
    } else if (chainIds.includes(proof.chain) && proof.network !== undefined && !networkConfig(taxonomy, proof.chain, proof.network)) {
      add(`${at}.network`, `Altana does not serve ${code(proof.chain)} ${code(proof.network)}.`, "Use a chain and network listed in taxonomy.json.");
    }
    if (proof.type === "attribution") {
      if (proof.appCode !== undefined && (typeof proof.appCode !== "string" || !APP_CODE_PATTERN.test(proof.appCode))) {
        add(`${at}.appCode`, `${code(proof.appCode)} is not a valid app code.`, "Use the appCode you pass to createClient: up to 32 lowercase letters, digits and underscores.");
      } else if (isSharedAppCode(proof.appCode)) {
        const shared = SHARED_APP_CODES[proof.appCode];
        add(`${at}.appCode`, `${code(proof.appCode)} ${shared.message}`, shared.fix);
      }
      if (proof.tx !== undefined && (typeof proof.tx !== "string" || !TX_PATTERN.test(proof.tx))) {
        add(`${at}.tx`, `${code(proof.tx)} is not a transaction hash.`, `Use the full hash: ${code("0x")} and 64 hex characters.`);
      }
    }
    if (proof.type === "wallet" && proof.address !== undefined && (typeof proof.address !== "string" || !ADDRESS_PATTERN.test(proof.address))) {
      add(`${at}.address`, `${code(proof.address)} is not a wallet address.`, `Use the full address: ${code("0x")} and 40 hex characters.`);
    }
  });
}

// SVG -----------------------------------------------------------------------

const BANNED_ELEMENTS = ["script", "foreignobject", "iframe", "embed", "object"];
const BANNED_ELEMENT_LABEL = { script: "script", foreignobject: "foreignObject", iframe: "iframe", embed: "embed", object: "object" };

/** Decodes character references so `&#106;avascript:` reads as `javascript:`. */
function decodeReferences(text) {
  return text
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => safeChar(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec) => safeChar(parseInt(dec, 10)))
    .replace(/&(lt|gt|quot|apos|amp|tab|newline|colon);?/gi, (_, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&", tab: "\t", newline: "\n", colon: ":" })[name.toLowerCase()]);
}
function safeChar(n) {
  try {
    return String.fromCodePoint(n);
  } catch {
    return "";
  }
}

/** Drops the XML declaration, comments, whitespace and a DOCTYPE before the root element. */
function stripProlog(text) {
  let s = text.replace(/^﻿/, "");
  for (;;) {
    s = s.trimStart();
    if (/^<\?xml[\s?]/.test(s)) {
      const end = s.indexOf("?>");
      if (end < 0) return s;
      s = s.slice(end + 2);
    } else if (s.startsWith("<!--")) {
      const end = s.indexOf("-->");
      if (end < 0) return s;
      s = s.slice(end + 3);
    } else if (/^<!DOCTYPE\b[^\[>]*>/i.test(s)) {
      s = s.slice(s.indexOf(">") + 1);
    } else {
      return s;
    }
  }
}

/**
 * Start tags with their attributes. Quoted values may contain `>`.
 * @param {string} text
 */
function* startTags(text) {
  const tag = /<([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (const match of text.matchAll(tag)) {
    const name = match[1];
    const attributes = [];
    const attribute = /([^\s=\/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    for (const a of match[2].matchAll(attribute)) {
      attributes.push({ name: a[1], value: a[2] ?? a[3] ?? a[4] ?? "" });
    }
    yield { name, local: localName(name), attributes, raw: match[0] };
  }
}
const localName = (name) => name.split(":").pop().toLowerCase();

/** Whether a reference stays inside the file: a #fragment or, unless it is a `<use>`, a data:image/ URI. */
function isLocalReference(value, element) {
  const v = decodeReferences(value).replace(/[\u0000- ]+/g, "");
  if (v.startsWith("#")) return true;
  return element !== "use" && /^data:image\//i.test(v);
}

/**
 * Checks a logo file. Every rule that fails adds a problem on `logo`.
 * @param {string} text
 * @param {{ bytes?: number }} [options]  The real size, when only part of the file was read.
 * @returns {Problem[]}
 */
export function validateSvg(text, { bytes: realBytes } = {}) {
  /** @type {Problem[]} */
  const problems = [];
  const seen = new Set();
  const add = (message, fix) => {
    if (seen.has(message)) return;
    seen.add(message);
    problems.push({ field: "logo", message, fix });
  };

  const bytes = Math.max(realBytes ?? 0, Buffer.byteLength(text, "utf8"));
  if (bytes > LIMITS.logoBytes) {
    add(`The logo is ${Math.ceil(bytes / 1024)} KB.`, "Make it 100 KB or smaller, for example with SVGO and without embedded pictures.");
  }

  const rest = stripProlog(text);
  if (!/^<svg[\s>\/]/.test(rest)) {
    add(`The file does not start with an ${code("<svg>")} element.`, `Export the logo as a plain SVG file whose first element is ${code("<svg>")}.`);
  } else {
    const root = startTags(rest).next().value;
    const viewBox = root?.local === "svg" ? root.attributes.find((a) => a.name === "viewBox") : undefined;
    const numbers = viewBox?.value.trim().split(/[\s,]+/) ?? [];
    if (!viewBox || numbers.length !== 4 || numbers.some((n) => !Number.isFinite(Number(n)))) {
      add(`The ${code("<svg>")} element has no valid viewBox.`, `Add one with four numbers, like ${code('viewBox="0 0 64 64"')}, so the logo scales cleanly.`);
    }
  }

  if (/<!ENTITY/i.test(text) || /<!DOCTYPE[^>]*\[/i.test(text)) {
    add("The file defines XML entities.", `Remove the ${code("<!DOCTYPE>")} line and any ${code("<!ENTITY>")} definitions.`);
  }
  if (/<\?xml-stylesheet/i.test(text)) {
    add("The file loads an outside stylesheet.", `Remove the ${code("<?xml-stylesheet?>")} line and keep styles inside the file.`);
  }

  const decoded = decodeReferences(text);
  for (const source of [text, decoded]) {
    for (const match of source.matchAll(/<\s*\/?\s*(?:[\w.-]+:)?([a-z]+)\b/gi)) {
      const name = match[1].toLowerCase();
      if (BANNED_ELEMENTS.includes(name)) {
        const label = BANNED_ELEMENT_LABEL[name];
        add(`The logo has a ${code(`<${label}>`)} element.`, `Remove every ${code(`<${label}>`)} element. A logo needs only shapes, paths and text.`);
      }
    }
    if (/[\s"'\/]on[a-z]+\s*=/i.test(source)) {
      add(`The logo has an event attribute, like ${code("onload")} or ${code("onclick")}.`, `Remove every attribute that starts with ${code("on")}.`);
    }
    if (/@import/i.test(source)) {
      add(`The logo has a CSS ${code("@import")}.`, "Remove it and keep every style inside the file.");
    }
    for (const match of source.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) {
      if (!isLocalReference(match[2], "style")) {
        add(`The logo loads ${code(match[2])} from outside the file.`, `Point every ${code("url()")} at a ${code("#fragment")} or a ${code("data:image/")} URI.`);
      }
    }
  }
  if (/javascript:/i.test(decoded.replace(/[\u0000- ]+/g, ""))) {
    add(`The logo contains a ${code("javascript:")} link.`, "Remove it. A logo can not run code.");
  }

  for (const tag of startTags(text)) {
    if (BANNED_ELEMENTS.includes(tag.local)) {
      const label = BANNED_ELEMENT_LABEL[tag.local];
      add(`The logo has a ${code(`<${label}>`)} element.`, `Remove every ${code(`<${label}>`)} element. A logo needs only shapes, paths and text.`);
    }
    for (const { name, value } of tag.attributes) {
      const local = localName(name);
      if (local.startsWith("on")) {
        add(`The logo has an event attribute, like ${code("onload")} or ${code("onclick")}.`, `Remove every attribute that starts with ${code("on")}.`);
      }
      if (local === "href" && !isLocalReference(value, tag.local)) {
        add(
          `The logo links to ${code(value)}.`,
          tag.local === "use"
            ? `Point every ${code("<use>")} at a ${code("#fragment")} in the same file.`
            : `Point every ${code("href")} at a ${code("#fragment")} or a ${code("data:image/")} URI.`,
        );
      }
      if (local === "attributename" && /^\s*(?:[\w.-]+:)?(?:href|on)/i.test(value)) {
        add(`The logo animates ${code(value)}.`, "Remove the animation of links and event attributes.");
      }
    }
  }

  return problems;
}
