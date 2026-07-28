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
export { autoEscalate, getRetryCount } from './engine.mjs';
export { fetchAndExtract, extractStructured, parseExtractSpec } from './extract.mjs';
export { crawl, normalizeCrawlParams } from './crawl.mjs';
export { fetchSitemap } from './robots.mjs';
export { formatOutput } from './format.mjs';
export { detectWaf } from './waf.mjs';
export { VERSION } from './version.mjs';

// why: scrapeUrl is the shared orchestration function used by MCP and HTTP — re-export for library consumers
// who want the full scrape pipeline without starting a server.
export { scrapeUrl } from './scrape.mjs';
