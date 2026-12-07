/**
 * Small helpers shared by the checks. Pure: no network, no file system.
 */

/**
 * @typedef {object} Problem
 * @property {string | null} field  The entry field the problem is about, like `description` or `verification.proofs[0].tx`.
 * @property {string} message      What is wrong, in one short sentence.
 * @property {string} fix          What to do about it, in one short sentence.
 */

/**
 * Shows a value from a pull request as inline code in a GitHub comment.
 * Inline code never renders markdown or HTML and never notifies an @mention,
 * so a value a team wrote can not change how the bot's comment looks.
 * @param {unknown} value
 * @returns {string}
 */
export function code(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
  text = text.replace(/[\r\n\t]+/g, " ").replace(/`/g, "'");
  if (text.length > 80) text = `${text.slice(0, 77)}...`;
  if (text.trim() === "") text = text.length ? "(spaces)" : "(empty)";
  return `\`${text}\``;
}

/**
 * Compares two GitHub logins, ignoring upper and lower case.
 * @param {unknown} a
 * @param {unknown} b
 */
export function sameLogin(a, b) {
  return equalsIgnoreCase(a, b);
}

/**
 * Compares two strings, ignoring upper and lower case.
 * @param {unknown} a
 * @param {unknown} b
 */
export function equalsIgnoreCase(a, b) {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

/** @param {unknown} value */
export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Deep equality for JSON values.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function jsonEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => jsonEqual(item, b[i]))
    );
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && jsonEqual(a[key], b[key]))
    );
  }
  return false;
}

/**
 * Reads a dotted path like `verification.vouchedBy` from an object.
 * @param {unknown} object
 * @param {string} dotted
 */
export function getPath(object, dotted) {
  let value = object;
  for (const key of dotted.split(".")) {
    if (!isPlainObject(value)) return undefined;
    value = value[key];
  }
  return value;
}

/**
 * The taxonomy's name for a chain, like `BNB Chain`.
 * @param {any} taxonomy
 * @param {string} chainId
 */
export function chainLabel(taxonomy, chainId) {
  return taxonomy?.chains?.find((chain) => chain.id === chainId)?.label ?? chainId;
}

/**
 * The taxonomy's config for one network of one chain.
 * @param {any} taxonomy
 * @param {string} chainId
 * @param {string} network
 * @returns {{ chainId: number, rpc: string, fallbackRpc?: string, keyStore: string, explorer?: string } | undefined}
 */
export function networkConfig(taxonomy, chainId, network) {
  const chain = taxonomy?.chains?.find((c) => c.id === chainId);
  if (!chain || !isPlainObject(chain.networks)) return undefined;
  return Object.prototype.hasOwnProperty.call(chain.networks, network) ? chain.networks[network] : undefined;
}

/**
 * Whether a login is one of the maintainers in taxonomy.json.
 * @param {string | undefined | null} login
 * @param {readonly string[]} maintainers
 */
export function isMaintainer(login, maintainers) {
  return typeof login === "string" && maintainers.some((m) => sameLogin(m, login));
}
