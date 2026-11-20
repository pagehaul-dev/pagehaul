// SPDX-License-Identifier: MIT
/**
 * src/tests/barrel-consistency.test.mjs
 *
 * Guards the public API barrel (src/lib/index.mjs):
 *   - it re-exports exactly the intended public surface (41 names), asserted
 *     dynamically against the real module so a maintainer who adds or removes
 *     an export breaks this test and must review the change;
 *   - it does NOT re-export internal entry points (mcp.mjs, cli-handlers.mjs)
 *     whose imports carry listener/side-effect seams.
 *
 * The barrel IS the contract — checked against code, not a doc. Re-exports are
 * live bindings, so every name resolves to a real function imported from its
 * leaf module. This is a pin test: index.mjs must keep this exact surface.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../lib/index.mjs';

const EXPECTED_EXPORTS = [
  'validateUrl',
  'redactUrl',
  'stripUrlCredentials',
  'validatePath',
  'clearDnsCache',
  'autoEscalate',
  'getRetryCount',
  'fetchAndExtract',
  'extractStructured',
  'parseExtractSpec',
  'crawl',
  'normalizeCrawlParams',
  'fetchSitemap',
  'formatOutput',
  'detectWaf',
  'PagehaulError',
  'SSRF_BLOCKED',
  'INVALID_URL',
  'INVALID_TIER',
  'TIER_EXCEEDED',
  'BROWSER_TIMEOUT',
  'BROWSER_CRASH',
  'BROWSER_UNAVAILABLE',
  'CRAWL_ABORTED',
  'FETCH_FAILED',
  'UPSTREAM_ERROR',
  'WAF_BLOCKED',
  'MEMORY_LIMIT',
  'EXTRACTION_FAILED',
  'PATH_TRAVERSAL',
  'BULK_LIMIT',
  'NOT_FOUND',
  'TIMEOUT_ERROR',
  'CONTENT_BLOCKED',
  'CONTENT_TOO_SHORT',
  'VERSION',
  'bulkScrape',
  'watchUrl',
  'connectCdp',
  'resolveViaDoH',
  'scrapeUrl',
];

// Error codes exported from errors.mjs are string constants, not functions:
const ERROR_CODE_EXPORTS = [
  'SSRF_BLOCKED',
  'INVALID_URL',
  'INVALID_TIER',
  'TIER_EXCEEDED',
  'BROWSER_TIMEOUT',
  'BROWSER_CRASH',
  'BROWSER_UNAVAILABLE',
  'CRAWL_ABORTED',
  'FETCH_FAILED',
  'UPSTREAM_ERROR',
  'WAF_BLOCKED',
  'MEMORY_LIMIT',
  'EXTRACTION_FAILED',
  'PATH_TRAVERSAL',
  'BULK_LIMIT',
  'NOT_FOUND',
  'TIMEOUT_ERROR',
  'CONTENT_BLOCKED',
  'CONTENT_TOO_SHORT',
];

// Everything else except VERSION is callable (functions and the PagehaulError class):
const CALLABLE_EXPORTS = [
  'validateUrl',
  'redactUrl',
  'stripUrlCredentials',
  'validatePath',
  'clearDnsCache',
  'autoEscalate',
  'getRetryCount',
  'fetchAndExtract',
  'extractStructured',
  'parseExtractSpec',
  'crawl',
  'normalizeCrawlParams',
  'fetchSitemap',
  'formatOutput',
  'detectWaf',
  'PagehaulError',
  'bulkScrape',
  'watchUrl',
  'connectCdp',
  'resolveViaDoH',
  'scrapeUrl',
];

// mcp.mjs barrel exports that stay out of the public API:
// handleRequest, _withTimeout, _frameContent, _truncateJsonFields,
// _structuralTruncateJson, getMcpMetricsSnapshot, TOOLS, TOOL_HANDLERS
// cli-handlers.mjs barrel exports that stay out of the public API:
// runScrape, runBatch, runCrawl, runExtract, runServer, runSitemap,
// buildScrapeOpts, _DISPATCH
const FORBIDDEN_EXPORTS = [
  'handleRequest',
  '_withTimeout',
  '_frameContent',
  '_truncateJsonFields',
  '_structuralTruncateJson',
  'getMcpMetricsSnapshot',
  'TOOLS',
  'TOOL_HANDLERS',
  'runScrape',
  'runBatch',
  'runCrawl',
  'runExtract',
  'runServer',
  'runSitemap',
  'buildScrapeOpts',
  '_DISPATCH',
];

describe('lib/index.mjs barrel consistency', () => {
  it('re-exports exactly the intended public API (41 names)', () => {
    const actual = Object.keys(api).sort();
    assert.strictEqual(
      actual.length,
      EXPECTED_EXPORTS.length,
      `expected ${EXPECTED_EXPORTS.length} exports, got ${actual.length}: ${actual.join(', ')}`,
    );
    assert.deepStrictEqual(actual, [...EXPECTED_EXPORTS].sort());
  });

  it('every exported error code is a self-referential string', () => {
    for (const name of ERROR_CODE_EXPORTS) {
      assert.strictEqual(
        typeof api[name],
        'string',
        `${name} must be a string, got ${typeof api[name]}`,
      );
      assert.strictEqual(api[name], name, `${name} must equal its own code string`);
    }
  });

  it('every other export except VERSION is callable', () => {
    for (const name of CALLABLE_EXPORTS) {
      assert.strictEqual(
        typeof api[name],
        'function',
        `${name} must be a function, got ${typeof api[name]}`,
      );
    }
  });

  it('VERSION is a string', () => {
    assert.strictEqual(typeof api.VERSION, 'string');
    assert.ok(api.VERSION.length > 0, 'VERSION must not be empty');
  });

  it('does not re-export mcp.mjs internals', () => {
    for (const name of FORBIDDEN_EXPORTS.slice(0, 8)) {
      assert.strictEqual(
        api[name],
        undefined,
        `${name} must not be re-exported from the public barrel`,
      );
    }
  });

  it('does not re-export cli-handlers.mjs internals', () => {
    for (const name of FORBIDDEN_EXPORTS.slice(8)) {
      assert.strictEqual(
        api[name],
        undefined,
        `${name} must not be re-exported from the public barrel`,
      );
    }
  });
});
