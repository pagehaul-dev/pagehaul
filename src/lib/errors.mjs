// SPDX-License-Identifier: MIT
// ─── ERROR CODES ──────────────────────────────────────────────────────────────────
// Every code is a unique string. Consumers parse '[CODE] message. Suggestion: action'.
// Never change an existing code string — add a new one instead.
// Never add a code without a usage site — dead codes are drift.
// Keep codes alphabetical for readability; the list is short enough to scan.

export const ERROR_CODES = {
  // Crawl / Navigation
  CRAWL_ABORTED: 'CRAWL_ABORTED',
  CRAWL_CHECKPOINT_CORRUPT: 'CRAWL_CHECKPOINT_CORRUPT',
  CRAWL_MAX_PAGES: 'CRAWL_MAX_PAGES',
  CRAWL_TIER_EXCEEDED: 'CRAWL_TIER_EXCEEDED',
  CRAWL_TIER_HINT_FAILED: 'CRAWL_TIER_HINT_FAILED',
  DNS_LOOKUP_FAILED: 'DNS_LOOKUP_FAILED',
  INVALID_CRAWL_PARAMS: 'INVALID_CRAWL_PARAMS',
  MAX_HOPS_EXCEEDED: 'MAX_HOPS_EXCEEDED',
  ROBOTS_BLOCKED: 'ROBOTS_BLOCKED',
  SITEMAP_FETCH_FAILED: 'SITEMAP_FETCH_FAILED',
  CRAWL_STREAM_ERROR: 'CRAWL_STREAM_ERROR',
  ROBOTS_BODY_TOO_LARGE: 'ROBOTS_BODY_TOO_LARGE',
  WAF_BLOCKED: 'WAF_BLOCKED',

  // Browser / CDP
  BROWSER_CRASH: 'BROWSER_CRASH',
  BROWSER_NOT_FOUND: 'BROWSER_NOT_FOUND',
  BROWSER_POOL_CRASHED: 'BROWSER_POOL_CRASHED',
  BROWSER_TIMEOUT: 'BROWSER_TIMEOUT',
  BROWSER_POOL_EXHAUSTED: 'BROWSER_POOL_EXHAUSTED',
  BROWSER_POOL_RESTART_FAILED: 'BROWSER_POOL_RESTART_FAILED',
  BROWSER_UNAVAILABLE: 'BROWSER_UNAVAILABLE',
  CDP_ENDPOINT: 'CDP_ENDPOINT',
  CDP_ROUTE_FAILED: 'CDP_ROUTE_FAILED',
  CONTEXT_CREATION_FAILED: 'CONTEXT_CREATION_FAILED',
  ENGINE_NOT_FOUND: 'ENGINE_NOT_FOUND',
  MEMORY_LIMIT: 'MEMORY_LIMIT',
  NAVIGATION_TIMEOUT: 'NAVIGATION_TIMEOUT',
  NO_BROWSER_INSTALLED: 'NO_BROWSER_INSTALLED',
  PAGE_LOAD_FAILED: 'PAGE_LOAD_FAILED',

  // Content / Quality
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  CONTENT_TOO_SHORT: 'CONTENT_TOO_SHORT',
  EXTRACTION_EMPTY: 'EXTRACTION_EMPTY',
  EXTRACTION_FAILED: 'EXTRACTION_FAILED',
  EXTRACTION_TIMEOUT: 'EXTRACTION_TIMEOUT',
  FORMAT_INVALID: 'FORMAT_INVALID',
  INVALID_SELECTOR: 'INVALID_SELECTOR',

  // HTTP / Fetch
  FETCH_FAILED: 'FETCH_FAILED',
  FETCH_REDIRECT_LOOP: 'FETCH_REDIRECT_LOOP',
  FETCH_TIMEOUT: 'FETCH_TIMEOUT',
  HTTP_ERROR: 'HTTP_ERROR',
  INVALID_URL: 'INVALID_URL',
  MAX_BODY_EXCEEDED: 'MAX_BODY_EXCEEDED',
  NOT_FOUND: 'NOT_FOUND',
  PROXY_AUTH_FAILED: 'PROXY_AUTH_FAILED',
  PROXY_CONNECTION_FAILED: 'PROXY_CONNECTION_FAILED',
  PROXY_TIMEOUT: 'PROXY_TIMEOUT',
  RATE_LIMITED: 'RATE_LIMITED',
  REDIRECT_LIMIT_EXCEEDED: 'REDIRECT_LIMIT_EXCEEDED',
  SSRF_BLOCKED: 'SSRF_BLOCKED',
  TIMEOUT_ERROR: 'TIMEOUT_ERROR',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  UNSUPPORTED_CONTENT_TYPE: 'UNSUPPORTED_CONTENT_TYPE',
  URL_TOO_LONG: 'URL_TOO_LONG',

  // Scoring / Benchmark
  CONCURRENCY_LIMIT: 'CONCURRENCY_LIMIT',
  INVALID_SCORING_METHOD: 'INVALID_SCORING_METHOD',
  INVALID_SITE_ID: 'INVALID_SITE_ID',
  PATH_TRAVERSAL: 'PATH_TRAVERSAL',
  SCRAPE_TIMEOUT: 'SCRAPE_TIMEOUT',

  // Security / Validation
  CAPTCHA_REQUIRED: 'CAPTCHA_REQUIRED',
  HEADER_INVALID: 'HEADER_INVALID',
  INVALID_API_KEY: 'INVALID_API_KEY',
  INVALID_CDP_URL: 'INVALID_CDP_URL',
  INVALID_PROXY_URL: 'INVALID_PROXY_URL',
  INVALID_TIER: 'INVALID_TIER',
  MISSING_FIELD: 'MISSING_FIELD',

  // System / Config
  BULK_LIMIT: 'BULK_LIMIT',
  CONFIG_INVALID: 'CONFIG_INVALID',
  CONFIG_NOT_FOUND: 'CONFIG_NOT_FOUND',
  INVALID_CONFIG: 'INVALID_CONFIG',
  MISSING_DEPENDENCY: 'MISSING_DEPENDENCY',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  PORT_UNAVAILABLE: 'PORT_UNAVAILABLE',
  PROXY_UNKNOWN_STRATEGY: 'PROXY_UNKNOWN_STRATEGY',
  RESOURCE_EXHAUSTED: 'RESOURCE_EXHAUSTED',
  SESSION_IN_USE: 'SESSION_IN_USE',
  SESSION_INVALID_NAME: 'SESSION_INVALID_NAME',
  SESSION_NOT_FOUND: 'SESSION_NOT_FOUND',
  SESSION_SWEEP_DISABLED: 'SESSION_SWEEP_DISABLED',
  SESSION_SWEEP_ROOT: 'SESSION_SWEEP_ROOT',
  TIER_EXCEEDED: 'TIER_EXCEEDED',
};

export const CRAWL_ABORTED = ERROR_CODES.CRAWL_ABORTED;
export const CRAWL_STREAM_ERROR = ERROR_CODES.CRAWL_STREAM_ERROR;
export const ROBOTS_BLOCKED = ERROR_CODES.ROBOTS_BLOCKED;
export const ROBOTS_BODY_TOO_LARGE = ERROR_CODES.ROBOTS_BODY_TOO_LARGE;
export const DNS_LOOKUP_FAILED = ERROR_CODES.DNS_LOOKUP_FAILED;
export const PATH_TRAVERSAL = ERROR_CODES.PATH_TRAVERSAL;
export const HEADER_INVALID = ERROR_CODES.HEADER_INVALID;
export const SSRF_BLOCKED = ERROR_CODES.SSRF_BLOCKED;
export const FORMAT_INVALID = ERROR_CODES.FORMAT_INVALID;
export const FETCH_FAILED = ERROR_CODES.FETCH_FAILED;
export const UNSUPPORTED_CONTENT_TYPE = ERROR_CODES.UNSUPPORTED_CONTENT_TYPE;
export const URL_TOO_LONG = ERROR_CODES.URL_TOO_LONG;
export const EXTRACTION_FAILED = ERROR_CODES.EXTRACTION_FAILED;
export const CONFIG_INVALID = ERROR_CODES.CONFIG_INVALID;
export const INVALID_CONFIG = ERROR_CODES.INVALID_CONFIG;
export const PROXY_UNKNOWN_STRATEGY = ERROR_CODES.PROXY_UNKNOWN_STRATEGY;
export const INVALID_PROXY_URL = ERROR_CODES.INVALID_PROXY_URL;
export const WAF_BLOCKED = ERROR_CODES.WAF_BLOCKED;
export const RATE_LIMITED = ERROR_CODES.RATE_LIMITED;
export const BULK_LIMIT = ERROR_CODES.BULK_LIMIT;
export const CRAWL_MAX_PAGES = ERROR_CODES.CRAWL_MAX_PAGES;
export const CRAWL_TIER_EXCEEDED = ERROR_CODES.CRAWL_TIER_EXCEEDED;
export const INVALID_SCORING_METHOD = ERROR_CODES.INVALID_SCORING_METHOD;
export const INVALID_SITE_ID = ERROR_CODES.INVALID_SITE_ID;
export const CRAWL_TIER_HINT_FAILED = ERROR_CODES.CRAWL_TIER_HINT_FAILED;
export const SCRAPE_TIMEOUT = ERROR_CODES.SCRAPE_TIMEOUT;
export const CONTENT_BLOCKED = ERROR_CODES.CONTENT_BLOCKED;
export const CONTENT_TOO_SHORT = ERROR_CODES.CONTENT_TOO_SHORT;
export const INVALID_TIER = ERROR_CODES.INVALID_TIER;
export const MISSING_FIELD = ERROR_CODES.MISSING_FIELD;
export const TIER_EXCEEDED = ERROR_CODES.TIER_EXCEEDED;
export const CDP_ENDPOINT = ERROR_CODES.CDP_ENDPOINT;
export const BROWSER_UNAVAILABLE = ERROR_CODES.BROWSER_UNAVAILABLE;
export const TIMEOUT_ERROR = ERROR_CODES.TIMEOUT_ERROR;
export const NOT_FOUND = ERROR_CODES.NOT_FOUND;
export const UPSTREAM_ERROR = ERROR_CODES.UPSTREAM_ERROR;
export const INVALID_URL = ERROR_CODES.INVALID_URL;
export const BROWSER_POOL_CRASHED = ERROR_CODES.BROWSER_POOL_CRASHED;
export const BROWSER_POOL_EXHAUSTED = ERROR_CODES.BROWSER_POOL_EXHAUSTED;
export const BROWSER_POOL_RESTART_FAILED = ERROR_CODES.BROWSER_POOL_RESTART_FAILED;
export const BROWSER_CRASH = ERROR_CODES.BROWSER_CRASH;
export const BROWSER_NOT_FOUND = ERROR_CODES.BROWSER_NOT_FOUND;
export const BROWSER_TIMEOUT = ERROR_CODES.BROWSER_TIMEOUT;
export const MEMORY_LIMIT = ERROR_CODES.MEMORY_LIMIT;
export const PERMISSION_DENIED = ERROR_CODES.PERMISSION_DENIED;
export const PORT_UNAVAILABLE = ERROR_CODES.PORT_UNAVAILABLE;
export const RESOURCE_EXHAUSTED = ERROR_CODES.RESOURCE_EXHAUSTED;
export const SESSION_IN_USE = ERROR_CODES.SESSION_IN_USE;
export const SESSION_INVALID_NAME = ERROR_CODES.SESSION_INVALID_NAME;
export const SESSION_SWEEP_DISABLED = ERROR_CODES.SESSION_SWEEP_DISABLED;
export const SESSION_SWEEP_ROOT = ERROR_CODES.SESSION_SWEEP_ROOT;

export class PagehaulError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'PagehaulError';
    this.code = code;
    this.suggestion = options.suggestion ?? this._getDefaultSuggestion(code);
    this.meta = options.meta;
    this.cause = options.cause;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, PagehaulError);
    }
  }

  _getDefaultSuggestion(code) {
    // FORMAT_INVALID derives its suggestion from VALID_FORMATS dynamically
    if (code === 'FORMAT_INVALID') {
      // We can't import VALID_FORMATS here (circular), so we return a placeholder
      // The actual suggestion is set in format.mjs when throwing
      // Must match VALID_FORMATS order from constants.mjs: markdown, html, json, citation, jsonl
      return 'Use one of: markdown, html, json, citation, jsonl';
    }
    return DEFAULT_SUGGESTIONS[code];
  }

  get fullMessage() {
    // SEC: raw-error — internal PagehaulError message, not a transport error with credentials.
    // Transport errors are redacted at output sinks (formatCliError, per-module log lines).
    if (!this.suggestion || this.suggestion === '') {
      return `[${this.code}] ${this.message}`;
    }
    return `[${this.code}] ${this.message}. Suggestion: ${this.suggestion}`;
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      suggestion: this.suggestion,
      meta: this.meta,
      statusCode: this.statusCode,
      retryable: this.retryable,
    };
  }
}

export function isPagehaulError(err) {
  return err instanceof PagehaulError;
}

export function errorCode(err) {
  return isPagehaulError(err) ? err.code : null;
}

// Default suggestions for each error code (used when no custom suggestion provided)
export const DEFAULT_SUGGESTIONS = {
  INVALID_URL: 'Provide a valid http(s) URL',
  SSRF_BLOCKED: 'Check the URL or use a proxy — the target IP/host is blocked',
  INVALID_TIER: 'Use one of: ultralight, light, balanced, heavy, auto',
  BROWSER_TIMEOUT: 'Increase timeout or retry with a lighter tier',
  BROWSER_CRASH: 'Retry or use an HTTP tier (ultralight/light)',
  BROWSER_UNAVAILABLE: 'Install patchright-core or set CHROMIUM_PATH',
  CRAWL_ABORTED: 'Adjust crawl limits (maxDepth, maxPages)',
  DNS_LOOKUP_FAILED: 'Check DNS resolution or network connectivity',
  FETCH_FAILED: 'Check network connectivity and URL',
  UPSTREAM_ERROR: 'The server returned an error — retry later',
  WAF_BLOCKED: 'Use a different tier or proxy',
  RATE_LIMITED: 'Target rate-limited — retry later or reduce request rate',
  MEMORY_LIMIT: 'Reduce page complexity or crawl size',
  EXTRACTION_FAILED: 'Check the --extract spec format and selectors',
  PATH_TRAVERSAL: 'Use a path within the current, home, or temp directory',
  MISSING_FIELD: 'Provide the required parameter',
  HEADER_INVALID: 'Use valid ASCII header names without CRLF characters',
  CONFIG_INVALID: 'Ensure scrape.config.json is a valid JSON object (not an array)',
  CONTENT_BLOCKED: 'try --tier=balanced',
  CONTENT_TOO_SHORT: 'try --tier=balanced',
  ROBOTS_BLOCKED: 'Use --no-check-robots to bypass, or check robots.txt/ai.txt at the target',
  ROBOTS_BODY_TOO_LARGE: 'Reduce robots.txt size or use --no-check-robots to disable checks',
  TIER_EXCEEDED: 'Set tierCap in scrape.config.json or unset PROFILE=lite',
  UNSUPPORTED_CONTENT_TYPE: 'Pagehaul is an HTML scraper — binary content is not supported',
  // FORMAT_INVALID: derived from VALID_FORMATS in format.mjs
};

export function errorSuggestion(err) {
  return isPagehaulError(err) ? err.suggestion : null;
}
