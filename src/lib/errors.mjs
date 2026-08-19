// SPDX-License-Identifier: MIT
export const SSRF_BLOCKED = 'SSRF_BLOCKED';
export const INVALID_URL = 'INVALID_URL';
export const INVALID_TIER = 'INVALID_TIER';
export const TIER_EXCEEDED = 'TIER_EXCEEDED';
export const BROWSER_TIMEOUT = 'BROWSER_TIMEOUT';
export const BROWSER_CRASH = 'BROWSER_CRASH';
export const BROWSER_UNAVAILABLE = 'BROWSER_UNAVAILABLE';
export const CRAWL_ABORTED = 'CRAWL_ABORTED';
export const FETCH_FAILED = 'FETCH_FAILED';
export const UPSTREAM_ERROR = 'UPSTREAM_ERROR';
export const WAF_BLOCKED = 'WAF_BLOCKED';
export const MEMORY_LIMIT = 'MEMORY_LIMIT';
export const EXTRACTION_FAILED = 'EXTRACTION_FAILED';
export const PATH_TRAVERSAL = 'PATH_TRAVERSAL';
export const MISSING_FIELD = 'MISSING_FIELD';
export const FORMAT_INVALID = 'FORMAT_INVALID';
export const HEADER_INVALID = 'HEADER_INVALID';

/**
 * Error message template: [CODE] message. Suggestion: action
 * @param {string} code
 * @returns {string|undefined}
 */
function defaultSuggestion(code) {
  const map = {
    INVALID_URL: 'Provide a valid http(s) URL',
    SSRF_BLOCKED: 'Check the URL or use a proxy — the target IP/host is blocked',
    INVALID_TIER: 'Use one of: ultralight, light, balanced, heavy, auto',
    TIER_EXCEEDED: 'Increase maxTierIdx or use a simpler page',
    BROWSER_TIMEOUT: 'Increase timeout or retry with a lighter tier',
    BROWSER_CRASH: 'Retry or use an HTTP tier (ultralight/light)',
    BROWSER_UNAVAILABLE: 'Install patchright-core or set CHROMIUM_PATH',
    CRAWL_ABORTED: 'Adjust crawl limits (maxDepth, maxPages)',
    FETCH_FAILED: 'Check network connectivity and URL',
    UPSTREAM_ERROR: 'The server returned an error — retry later',
    WAF_BLOCKED: 'Use a different tier or proxy',
    MEMORY_LIMIT: 'Reduce page complexity or crawl size',
    EXTRACTION_FAILED: 'Check the --extract spec format and selectors',
    PATH_TRAVERSAL: 'Use a path within the current or home directory',
    MISSING_FIELD: 'Provide the required parameter',
    FORMAT_INVALID: 'Use one of: markdown, html, json',
    HEADER_INVALID: 'Use valid ASCII header names without CRLF characters',
  };
  return map[code];
}

const SUGGESTION_PREFIX = ' Suggestion: ';

export class PagehaulError extends Error {
  /**
   * @param {string} code - One of the error code constants
   * @param {string} message - Human-readable error description
   * @param {Object} [options]
   * @param {Error} [options.cause] - Original error for cause chain
   * @param {*} [options.meta] - Arbitrary debug context
   * @param {string} [options.suggestion] - Override the default suggestion. Set to '' for no suggestion.
   */
  constructor(code, message, { cause, meta, suggestion } = {}) {
    super(message, { cause }); // cause chain preserved — used by mcp-happy.test.mjs
    this.name = 'PagehaulError';
    this.code = code;
    this.meta = meta;
    this.suggestion = suggestion !== undefined ? suggestion : defaultSuggestion(code);
  }

  /** Full error message with code prefix and suggestion. */
  get fullMessage() {
    let msg = `[${this.code}] ${this.message}`;
    if (this.suggestion) msg += `.${SUGGESTION_PREFIX}${this.suggestion}`;
    return msg;
  }
}
