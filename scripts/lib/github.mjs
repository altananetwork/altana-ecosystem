/**
 * A small GitHub REST client on top of fetch, with only the calls the bot
 * needs. The token is only ever sent to api.github.com.
 */

export const GITHUB_API = "https://api.github.com";

export class GitHubError extends Error {
  /**
   * @param {string} method
   * @param {string} url
   * @param {number} status
   * @param {string} body
   */
  constructor(method, url, status, body) {
    super(`GitHub API ${method} ${url} answered ${status}: ${body.slice(0, 300)}`);
    this.name = "GitHubError";
    this.status = status;
  }
}

/**
 * The next page URL from a Link header, if any.
 * @param {string | null} link
 */
export function nextLink(link) {
  if (!link) return null;
  for (const part of link.split(",")) {
    const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (match) return match[1];
  }
  return null;
}

/** Encodes each segment of a repo path. */
const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

/**
 * @param {{ token: string, repo: string, fetch?: typeof fetch, timeoutMs?: number }} options
 */
/** The name the listing check's commit status carries. */
export const STATUS_CONTEXT = "altana-ecosystem/listing";

export function createGitHub({ token, repo, fetch = globalThis.fetch, timeoutMs = 20_000 }) {
  const [owner, name] = repo.split("/");
  if (!owner || !name) throw new Error(`GITHUB_REPOSITORY must look like owner/repo, not ${repo}`);
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  /**
   * @param {string} method
   * @param {string} pathOrUrl
   * @param {{ body?: unknown, accept?: string, ok?: number[] }} [options]
   */
  async function request(method, pathOrUrl, { body, accept = "application/vnd.github+json", ok = [] } = {}) {
    const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${GITHUB_API}${pathOrUrl}`;
    if (!url.startsWith(`${GITHUB_API}/`)) throw new Error(`Refusing to send the token to ${url}`);
    const res = await fetch(url, {
      method,
      headers: {
        accept,
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": "altana-ecosystem-check",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok && !ok.includes(res.status)) {
      const text = await res.text().catch(() => "");
      throw new GitHubError(method, url, res.status, text);
    }
    return res;
  }

  /** @param {string} method @param {string} path @param {{ body?: unknown }} [options] */
  async function json(method, path, options) {
    const res = await request(method, path, options);
    return res.status === 204 ? null : res.json();
  }

  /** @param {string} path */
  async function paginate(path) {
    const items = [];
    /** @type {string | null} */
    let url = `${GITHUB_API}${path}`;
    while (url) {
      const res = await request("GET", url);
      items.push(...(await res.json()));
      url = nextLink(res.headers.get("link"));
    }
    return items;
  }

  return {
    /** @param {number} n */
    getPull: (n) => json("GET", `${repoPath}/pulls/${n}`),
    /** @param {number} n */
    listPullFiles: (n) => paginate(`${repoPath}/pulls/${n}/files?per_page=100`),
    listPulls: () => paginate(`${repoPath}/pulls?state=all&per_page=100`),
    /** @param {number} n */
    listIssueComments: (n) => paginate(`${repoPath}/issues/${n}/comments?per_page=100`),

    /**
     * A file's text at a commit, read as raw bytes and capped. Null when the
     * file does not exist there.
     * @param {string} path
     * @param {string} ref
     * @param {number} maxBytes
     * @returns {Promise<{ text: string, bytes: number, truncated: boolean } | null>}
     */
    async getFileText(path, ref, maxBytes) {
      const res = await request("GET", `${repoPath}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`, {
        accept: "application/vnd.github.raw+json",
        ok: [404],
      });
      if (res.status === 404) return null;
      const declared = Number(res.headers.get("content-length"));
      const chunks = [];
      let total = 0;
      if (res.body) {
        const reader = res.body.getReader();
        try {
          while (total <= maxBytes) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            total += value.byteLength;
          }
        } finally {
          reader.cancel().catch(() => {});
        }
      }
      const truncated = total > maxBytes;
      const buffer = Buffer.concat(chunks).subarray(0, maxBytes);
      return {
        text: new TextDecoder().decode(buffer),
        bytes: truncated && Number.isFinite(declared) && declared > total ? declared : total,
        truncated,
      };
    },

    /** @param {number} n @param {string} body */
    createComment: (n, body) => json("POST", `${repoPath}/issues/${n}/comments`, { body: { body } }),
    /** @param {number} n @param {string[]} labels */
    addLabels: (n, labels) => json("POST", `${repoPath}/issues/${n}/labels`, { body: { labels } }),
    /** @param {number} n @param {string} label */
    async removeLabel(n, label) {
      await request("DELETE", `${repoPath}/issues/${n}/labels/${encodeURIComponent(label)}`, { ok: [404] });
    },
    /** @param {{ name: string, color: string, description: string }} label */
    async ensureLabel(label) {
      const res = await request("GET", `${repoPath}/labels/${encodeURIComponent(label.name)}`, { ok: [404] });
      if (res.status === 404) await request("POST", `${repoPath}/labels`, { body: label, ok: [422] });
    },
    /** @param {number} n @param {string} base */
    setBase: (n, base) => json("PATCH", `${repoPath}/pulls/${n}`, { body: { base } }),
    /** @param {number} n */
    closePull: (n) => json("PATCH", `${repoPath}/pulls/${n}`, { body: { state: "closed" } }),
    /** @param {number} n @param {string[]} reviewers */
    requestReviewers: (n, reviewers) => json("POST", `${repoPath}/pulls/${n}/requested_reviewers`, { body: { reviewers } }),
    /**
     * The result as a commit status on the pull request's head, so it shows
     * as a mark on the pull request and a branch rule can require it.
     * @param {string} sha @param {"success" | "failure" | "error"} state @param {string} description
     */
    setStatus: (sha, state, description) =>
      json("POST", `${repoPath}/statuses/${encodeURIComponent(sha)}`, {
        body: { state, context: STATUS_CONTEXT, description: description.slice(0, 140) },
      }),
  };
}
