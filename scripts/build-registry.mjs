#!/usr/bin/env node
/**
 * Compiles entries/*.json and taxonomy.json into registry.json, the one file
 * altana.network reads when it builds the Ecosystem page.
 *
 *   node scripts/build-registry.mjs           write registry.json
 *   node scripts/build-registry.mjs --check   fail if registry.json is stale
 *
 * Only public fields are copied: verification details and reviewer notes stay
 * in the entry files. The output has no timestamp, so it changes only when an
 * entry or the taxonomy does.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The fields the site may show, in the order they are written. */
export const PUBLIC_FIELDS = [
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
  "caseStudy",
  "example",
];

export function publicEntry(entry) {
  const out = {};
  for (const field of PUBLIC_FIELDS) {
    if (entry[field] !== undefined) out[field] = entry[field];
  }
  return out;
}

/** Hosts that give a project a free address, so a site there is not on a domain the team owns. */
const HOSTED = /(^|\.)(vercel\.app|github\.io|onrender\.com|workers\.dev|netlify\.app|pages\.dev|fly\.dev|railway\.app|herokuapp\.com|duckdns\.org|github\.com|replit\.app|chatgpt\.site|lovable\.app|surge\.sh|web\.app|firebaseapp\.com)$/i;

/** True when the team's website sits on a domain of its own. */
export function hasOwnDomain(entry) {
  if (!entry.website) return false;
  try {
    return !HOSTED.test(new URL(entry.website).hostname);
  } catch {
    return false;
  }
}

/** Featured first, then teams on their own domain, then mainnet before testnet, then by name. */
export function compareEntries(a, b) {
  const rank = (entry) => (entry.featured ? (entry.featuredOrder ?? 100) : 100);
  return (
    Number(Boolean(b.featured)) - Number(Boolean(a.featured)) ||
    rank(a) - rank(b) ||
    Number(hasOwnDomain(b)) - Number(hasOwnDomain(a)) ||
    Number(b.status === "mainnet") - Number(a.status === "mainnet") ||
    a.name.localeCompare(b.name, "en", { sensitivity: "base" })
  );
}

export function readEntries(dir = path.join(root, "entries")) {
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")));
}

export function buildRegistry({ entries, taxonomy }) {
  const { maintainers: _maintainers, ...publicTaxonomy } = taxonomy;
  return {
    $comment:
      "Generated from entries/ by scripts/build-registry.mjs. Edit the entry files, never this one.",
    version: 1,
    taxonomy: publicTaxonomy,
    // Example entries are templates to copy from. They stay in entries/ and never reach the site.
    entries: entries.filter((entry) => entry.example !== true).sort(compareEntries).map(publicEntry),
  };
}

function main() {
  const taxonomy = JSON.parse(fs.readFileSync(path.join(root, "taxonomy.json"), "utf8"));
  const registry = buildRegistry({ entries: readEntries(), taxonomy });
  const text = `${JSON.stringify(registry, null, 2)}\n`;
  const file = path.join(root, "registry.json");

  if (process.argv.includes("--check")) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== text) {
      console.error("registry.json is out of date. Run: npm run build");
      process.exit(1);
    }
    console.log("registry.json is up to date.");
    return;
  }

  fs.writeFileSync(file, text);
  console.log(`registry.json: ${registry.entries.length} entries`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
