// SPDX-License-Identifier: MIT
// ─── PROGRAMMATIC API ────────────────────────────────────────────────────────
// Public API surface for using pagehaul as a library.
// Import from 'pagehaul' or './lib/index.mjs' directly.

export {
  validateUrl,
  redactUrl,
  stripUrlCredentials,
  validatePath,
  clearDnsCache,
} from './ssrf.mjs';
export { autoEscalate, getRetryCount } from './tier-decision.mjs';
export { fetchAndExtract, extractStructured, parseExtractSpec } from './extract.mjs';
export { crawl, normalizeCrawlParams } from './crawl.mjs';
export { fetchSitemap } from './robots.mjs';
export { formatOutput } from './format.mjs';
export { detectWaf } from './waf.mjs';
export {
  PagehaulError,
  SSRF_BLOCKED,
  INVALID_URL,
  INVALID_TIER,
  TIER_EXCEEDED,
  BROWSER_TIMEOUT,
  BROWSER_CRASH,
  BROWSER_UNAVAILABLE,
  CRAWL_ABORTED,
  FETCH_FAILED,
  UPSTREAM_ERROR,
  WAF_BLOCKED,
  MEMORY_LIMIT,
  EXTRACTION_FAILED,
  PATH_TRAVERSAL,
  BULK_LIMIT,
  NOT_FOUND,
  TIMEOUT_ERROR,
  CONTENT_BLOCKED,
  CONTENT_TOO_SHORT,
} from './errors.mjs'; // Public API — 20 of 42 error codes; rest are internal
export { VERSION } from './version.mjs';
export { bulkScrape } from './bulk.mjs';
export { watchUrl } from './watch.mjs';
export { connectCdp } from './cdp.mjs';
export { resolveViaDoH } from './doh.mjs';

// why: scrapeUrl is the shared orchestration function used by MCP and HTTP — re-export for library consumers
// who want the full scrape pipeline without starting a server.
export { scrapeUrl } from './scrape.mjs';
