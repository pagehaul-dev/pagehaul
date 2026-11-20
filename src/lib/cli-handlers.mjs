// SPDX-License-Identifier: MIT
// ─── CLI MODE HANDLERS BARREL ─────────────────────────────────────────────────
// Decomposed (Task 8) from the 819-line cli-handlers.mjs into three leaf modules:
//   cli-scrape.mjs   → runScrape, runBatch, buildScrapeOpts
//   cli-crawl.mjs    → runCrawl
//   cli-server.mjs   → runServer, runSitemap, runExtract
// This barrel only re-exports and assembles _DISPATCH. Leaf modules import only
// other leaf modules (ssrf, retry, tier-decision, format, …) — never this barrel —
// so the graph stays acyclic.
// Public API: runScrape, runBatch, runCrawl, runExtract, runServer, runSitemap,
// buildScrapeOpts, _DISPATCH (call-time mock seam for tests + scrape.mjs dispatch).

import { runScrape, runBatch, buildScrapeOpts } from './cli-scrape.mjs';
import { runCrawl } from './cli-crawl.mjs';
import { runServer, runSitemap, runExtract } from './cli-server.mjs';

export { runScrape, runBatch, runCrawl, runExtract, runServer, runSitemap, buildScrapeOpts };

/** @type {{ runScrape: Function, runBatch: Function, runCrawl: Function, runExtract: Function, runServer: Function, runSitemap: Function }} */
// Tests can replace _DISPATCH.runScrape / runBatch / etc. at call time (similar to
// tier-decision.mjs TIER_FETCH pattern), then invoke main(). Internal code uses
// _DISPATCH.X() so replacements are picked up immediately.
const _DISPATCH = { runScrape, runBatch, runCrawl, runExtract, runServer, runSitemap };

export { _DISPATCH };
