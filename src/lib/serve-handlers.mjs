// SPDX-License-Identifier: MIT
// Serve route handlers shim — re-exports the full surface of the split modules
// so consumers (serve.mjs, tests) are unchanged:
//   handleRoot/handleHealth/handleScrape/handleCrawl/handleExtract/handleMap/
//   handleWatch/handleMetrics/getActiveCount/getInflightScrapes,
//   plus parseScrapeQuery, requireValidUrl, _checkDomainRate, _resetDomainRate,
//   acquire, MAX_CONCURRENT, trackInflight, untrackInflight.
//
// Split: serve-route-handlers.mjs (5 handle* + handleHealthDeep) +
//        serve-handler-helpers.mjs (parseScrapeQuery + domain rate + semaphore
//        + in-flight tracking + /metrics).
export * from './serve-route-handlers.mjs';
export * from './serve-handler-helpers.mjs';
