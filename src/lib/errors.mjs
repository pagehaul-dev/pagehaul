// SPDX-License-Identifier: MIT
// ─── ERROR CODES ──────────────────────────────────────────────────────────────────
// Every code is a unique string. Consumers parse '[CODE] message. Suggestion: action'.
// Never change an existing code string — add a new one instead.
// Never add a code without a usage site — dead codes are drift.
// Keep codes alphabetical for readability; the list is short enough to scan.

export const ERROR_CODES = {
  // Crawl / Navigation
  CRAWL_CHECKPOINT_CORRUPT: 'CRAWL_CHECKPOINT_CORRUPT',
  CRAWL_MAX_PAGES: 'CRAWL_MAX_PAGES',
  CRAWL_TIER_EXCEEDED: 'CRAWL_TIER_EXCEEDED',
  DNS_LOOKUP_FAILED: 'DNS_LOOKUP_FAILED',
  INVALID_CRAWL_PARAMS: 'INVALID_CRAWL_PARAMS',
  MAX_HOPS_EXCEEDED: 'MAX_HOPS_EXCEEDED',
  SITEMAP_FETCH_FAILED: 'SITEMAP_FETCH_FAILED',
  WAF_BLOCKED: 'WAF_BLOCKED',

  // Browser / CDP
  BROWSER_UNAVAILABLE: 'BROWSER_UNAVAILABLE',
  CDP_ENDPOINT: 'CDP_ENDPOINT',
  CDP_ROUTE_FAILED: 'CDP_ROUTE_FAILED',
  CONTEXT_CREATION_FAILED: 'CONTEXT_CREATION_FAILED',
  ENGINE_NOT_FOUND: 'ENGINE_NOT_FOUND',
  NAVIGATION_TIMEOUT: 'NAVIGATION_TIMEOUT',
  NO_BROWSER_INSTALLED: 'NO_BROWSER_INSTALLED',
  PAGE_LOAD_FAILED: 'PAGE_LOAD_FAILED',

  // Content / Quality
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  EXTRACTION_EMPTY: 'EXTRACTION_EMPTY',
  EXTRACTION_TIMEOUT: 'EXTRACTION_TIMEOUT',
  INVALID_SELECTOR: 'INVALID_SELECTOR',

  // HTTP / Fetch
  FETCH_FAILED: 'FETCH_FAILED',
  FETCH_REDIRECT_LOOP: 'FETCH_REDIRECT_LOOP',
  FETCH_TIMEOUT: 'FETCH_TIMEOUT',
  HTTP_ERROR: 'HTTP_ERROR',
  INVALID_URL: 'INVALID_URL',
  MAX_BODY_EXCEEDED: 'MAX_BODY_EXCEEDED',
  PROXY_AUTH_FAILED: 'PROXY_AUTH_FAILED',
  PROXY_CONNECTION_FAILED: 'PROXY_CONNECTION_FAILED',
  PROXY_TIMEOUT: 'PROXY_TIMEOUT',
  REDIRECT_LIMIT_EXCEEDED: 'REDIRECT_LIMIT_EXCEEDED',
  SSRF_BLOCKED: 'SSRF_BLOCKED',
  TIMEOUT_ERROR: 'TIMEOUT_ERROR',

  // Scoring / Benchmark
  CONCURRENCY_LIMIT: 'CONCURRENCY_LIMIT',
  INVALID_SCORING_METHOD: 'INVALID_SCORING_METHOD',
  INVALID_SITE_ID: 'INVALID_SITE_ID',
  PATH_TRAVERSAL: 'PATH_TRAVERSAL',
  SCRAPE_TIMEOUT: 'SCRAPE_TIMEOUT',

  // Security / Validation
  CAPTCHA_REQUIRED: 'CAPTCHA_REQUIRED',
  INVALID_API_KEY: 'INVALID_API_KEY',
  INVALID_CDP_URL: 'INVALID_CDP_URL',
  INVALID_PROXY_URL: 'INVALID_PROXY_URL',
  INVALID_TIER: 'INVALID_TIER',

  // System / Config
  CONFIG_NOT_FOUND: 'CONFIG_NOT_FOUND',
  INVALID_CONFIG: 'INVALID_CONFIG',
  MISSING_DEPENDENCY: 'MISSING_DEPENDENCY',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  RESOURCE_EXHAUSTED: 'RESOURCE_EXHAUSTED',
  SESSION_NOT_FOUND: 'SESSION_NOT_FOUND',
  TIER_EXCEEDED: 'TIER_EXCEEDED',
};

export class PagehaulError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'PagehaulError';
    this.code = code;
    this.suggestion = options.suggestion;
    this.cause = options.cause;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, PagehaulError);
    }
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      suggestion: this.suggestion,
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

export function errorSuggestion(err) {
  return isPagehaulError(err) ? err.suggestion : null;
}
