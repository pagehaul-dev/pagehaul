// SPDX-License-Identifier: MIT
// ─── SELF-HEALING PUBLIC FACADE ──────────────────────────────────────────────
// Single import for consumers. Re-exports with zero overhead.

export { classifyError, classifyContent, suggestForFailure } from './failure-classifier.mjs';
export {
  getDomainIntel,
  clearDomainIntel,
  domainIntelSize,
  saveDomainIntel,
  loadDomainIntel,
} from './domain-intel.mjs';
export { getStrategy, recordScrapeResult, recordFetchOutcome } from './strategy-advisor.mjs';
