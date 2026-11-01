// SPDX-License-Identifier: MIT
// why: the FORMAT_INVALID suggestion is DERIVED from this list, not hardcoded. It shipped
// naming four formats while VALID_FORMATS held five (jsonl was missing) — a hardcoded copy
// of a list that lives somewhere else drifts the moment the other one changes. Deriving it
// means adding a format updates the error message for free.
import { VALID_FORMATS } from './constants.mjs';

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
export const BROWSER_POOL_EXHAUSTED = 'BROWSER_POOL_EXHAUSTED';
export const BROWSER_POOL_RESTART_FAILED = 'BROWSER_POOL_RESTART_FAILED';
export const BROWSER_POOL_CRASHED = 'BROWSER_POOL_CRASHED';
export const ROBOTS_BODY_TOO_LARGE = 'ROBOTS_BODY_TOO_LARGE';
export const PROXY_UNKNOWN_STRATEGY = 'PROXY_UNKNOWN_STRATEGY';
export const BROWSER_NOT_FOUND = 'BROWSER_NOT_FOUND';
export const CRAWL_TIER_HINT_FAILED = 'CRAWL_TIER_HINT_FAILED';
export const NOT_FOUND = 'NOT_FOUND';
export const SESSION_INVALID_NAME = 'SESSION_INVALID_NAME';
export const SESSION_SWEEP_DISABLED = 'SESSION_SWEEP_DISABLED';
export const SESSION_SWEEP_ROOT = 'SESSION_SWEEP_ROOT';
export const SESSION_IN_USE = 'SESSION_IN_USE';
export const DNS_LOOKUP_FAILED = 'DNS_LOOKUP_FAILED';
const CRAWL_STREAM_ERROR = 'CRAWL_STREAM_ERROR';
export const CDP_ENDPOINT = 'CDP_ENDPOINT';
export const BULK_LIMIT = 'BULK_LIMIT';
export const TIMEOUT_ERROR = 'TIMEOUT_ERROR';
export const CONTENT_BLOCKED = 'CONTENT_BLOCKED';
export const UNSUPPORTED_CONTENT_TYPE = 'UNSUPPORTED_CONTENT_TYPE';
export const CONTENT_TOO_SHORT = 'CONTENT_TOO_SHORT';
export const PORT_UNAVAILABLE = 'PORT_UNAVAILABLE';
export const CONFIG_INVALID = 'CONFIG_INVALID';
export const SCRAPE_TIMEOUT = 'SCRAPE_TIMEOUT';
export const CONCURRENCY_LIMIT = 'CONCURRENCY_LIMIT';
export const SCORING_METHOD_UNKNOWN = 'SCORING_METHOD_UNKNOWN';
export const INVALID_SITE_ID = 'INVALID_SITE_ID';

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
    // ponytail: this used to say "Increase maxTierIdx" — an internal opts field with no CLI
    // flag and no config key. `rg maxTierIdx lib/args.mjs scrape.config.json.example` returns
    // nothing: advice a user cannot act on is the same defect class as the silent cap itself,
    // so both were fixed together in Task 19. `tierCap` IS the knob (KNOWN_FLAGS + config).
    TIER_EXCEEDED: "Use --tier=light or lower, or raise 'tierCap' in scrape.config.json",
    BROWSER_TIMEOUT: 'Increase timeout or retry with a lighter tier',
    BROWSER_CRASH: 'Retry or use an HTTP tier (ultralight/light)',
    BROWSER_UNAVAILABLE: 'Install patchright-core or set CHROMIUM_PATH',
    CRAWL_ABORTED: 'Adjust crawl limits (maxDepth, maxPages)',
    FETCH_FAILED: 'Check network connectivity and URL',
    UPSTREAM_ERROR: 'The server returned an error — retry later',
    WAF_BLOCKED: 'Use a different tier or proxy',
    MEMORY_LIMIT: 'Reduce page complexity or crawl size',
    EXTRACTION_FAILED: 'Check the --extract spec format and selectors',
    PATH_TRAVERSAL: 'Use a path within the current, home, or temp directory',
    MISSING_FIELD: 'Provide the required parameter',
    FORMAT_INVALID: `Use one of: ${VALID_FORMATS.join(', ')}`,
    DNS_LOOKUP_FAILED: 'Check the URL spelling and network connectivity',
    HEADER_INVALID: 'Use valid ASCII header names without CRLF characters',
    BROWSER_POOL_EXHAUSTED: 'Install Chromium: npx patchright install chromium',
    BROWSER_POOL_RESTART_FAILED: 'Check available memory (2.7GB min) and try again',
    BROWSER_POOL_CRASHED:
      'Browser crashed — memory may be exhausted. Try --tier=light for HTTP-only mode',
    ROBOTS_BODY_TOO_LARGE:
      'Robots.txt too large — site may be misconfigured. Drop the --check-robots flag to skip it',
    PROXY_UNKNOWN_STRATEGY: 'Use round-robin, random, weighted, or adaptive',
    BROWSER_NOT_FOUND:
      'Install Chromium: npx patchright install chromium. Use --tier=light for no-browser mode',
    CRAWL_TIER_HINT_FAILED: 'Tier hint fetch failed — using default tier. Check network connection',
    NOT_FOUND: 'The URL does not exist or returns 404',
    SESSION_INVALID_NAME: 'Session names must be alphanumeric, hyphens, and underscores only',
    SESSION_SWEEP_DISABLED:
      'Session sweep is disabled. Use the pagehaul session-sweep command instead',
    SESSION_SWEEP_ROOT: 'Session sweep is blocked when running as root — run as a non-root user',
    SESSION_IN_USE: 'Close the browser using this session first, or use a different session name',
    CRAWL_STREAM_ERROR: 'Streaming write failed — check output path and disk space',
    CDP_ENDPOINT: 'Check the CDP endpoint URL and ensure the browser is running',
    BULK_LIMIT: 'Reduce the number of URLs (max 5 per bulk call)',
    TIMEOUT_ERROR: 'Increase --timeout or try a simpler page',
    CONTENT_BLOCKED: 'Site served a challenge/login page — try --tier=balanced or a different URL',
    UNSUPPORTED_CONTENT_TYPE: 'Pagehaul is an HTML scraper — download the file directly',
    CONTENT_TOO_SHORT:
      'Converted output is nearly empty — the page may require JS rendering (--tier=balanced)',
    PORT_UNAVAILABLE: 'Set PAGEHAUL_PORT or pass --port with a free port',
    CONFIG_INVALID: 'Fix the JSON in scrape.config.json — it must be a JSON object',
    SCRAPE_TIMEOUT: 'Increase --timeout or narrow the watch interval',
    CONCURRENCY_LIMIT: 'Retry after in-flight requests drain',
    SCORING_METHOD_UNKNOWN: 'Use one of: jaccard, cosine, levenshtein',
    INVALID_SITE_ID: 'Use only alphanumeric, hyphen, or underscore characters',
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
  // SEC: raw-error — deliberately NOT redacted. This is the class formatting its own
  // message, not a transport error reaching a terminal. Every consumer that renders to
  // a user already routes through redactUrlsInText (formatCliError is the universal CLI
  // sink). Redacting here instead would double-redact and corrupt the message for
  // programmatic consumers that parse the code prefix.
  get fullMessage() {
    let msg = `[${this.code}] ${this.message}`;
    if (this.suggestion) msg += `.${SUGGESTION_PREFIX}${this.suggestion}`;
    return msg;
  }
}
