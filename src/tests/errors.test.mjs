// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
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
  MISSING_FIELD,
  FORMAT_INVALID,
  HEADER_INVALID,
} from '../lib/errors.mjs';

// All 17 error codes
const ALL_CODES = [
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
  MISSING_FIELD,
  FORMAT_INVALID,
  HEADER_INVALID,
];

describe('error code constants', () => {
  for (const code of ALL_CODES) {
    it(`${code} is a non-empty uppercase string`, () => {
      assert.equal(typeof code, 'string');
      assert.ok(code.length > 0);
      assert.match(code, /^[A-Z][A-Z_]+$/);
    });
  }

  it('all codes are unique', () => {
    assert.equal(new Set(ALL_CODES).size, ALL_CODES.length);
  });
});

describe('PagehaulError', () => {
  it('stores code and message', () => {
    const err = new PagehaulError(SSRF_BLOCKED, 'blocked');
    assert.equal(err.code, SSRF_BLOCKED);
    assert.equal(err.message, 'blocked');
    assert.equal(err.name, 'PagehaulError');
    assert.ok(err instanceof Error);
    assert.ok(err instanceof PagehaulError);
  });

  it('preserves cause chain', () => {
    const cause = new Error('original');
    const err = new PagehaulError(FETCH_FAILED, 'fetch failed', { cause });
    assert.equal(err.cause, cause);
  });

  it('accepts meta field', () => {
    const meta = { url: 'http://example.com', statusCode: 503 };
    const err = new PagehaulError(WAF_BLOCKED, 'waf', { meta });
    assert.deepEqual(err.meta, meta);
  });

  it('meta defaults to undefined', () => {
    const err = new PagehaulError(MEMORY_LIMIT, 'oom');
    assert.equal(err.meta, undefined);
  });

  it('fullMessage includes [CODE] prefix and suggestion', () => {
    const err = new PagehaulError(INVALID_TIER, 'bad tier');
    assert.equal(
      err.fullMessage,
      '[INVALID_TIER] bad tier. Suggestion: Use one of: ultralight, light, balanced, heavy, auto',
    );
  });

  it('fullMessage without suggestion', () => {
    const err = new PagehaulError(SSRF_BLOCKED, 'ssrf', { suggestion: '' });
    assert.equal(err.fullMessage, '[SSRF_BLOCKED] ssrf');
  });

  it('fullMessage with custom suggestion override', () => {
    const err = new PagehaulError(BROWSER_CRASH, 'crash', { suggestion: 'retry' });
    assert.equal(err.fullMessage, '[BROWSER_CRASH] crash. Suggestion: retry');
  });

  const SUGGESTIONS = [
    [INVALID_URL, 'Provide a valid http(s) URL'],
    [SSRF_BLOCKED, 'Check the URL or use a proxy — the target IP/host is blocked'],
    [INVALID_TIER, 'Use one of: ultralight, light, balanced, heavy, auto'],
    // TIER_EXCEEDED is deliberately NOT in the literal table. It read "Increase maxTierIdx",
    // naming an internal opts field with no CLI flag and no config key — advice no user can
    // follow (Task 19). Asserting the literal here re-froze that string; the live cap-aware
    // suggestion is built per-throw in cli-handlers, so the fallback's claims are asserted
    // structurally in tests/tier-cap-warning.test.mjs instead.
    [BROWSER_TIMEOUT, 'Increase timeout or retry with a lighter tier'],
    [BROWSER_CRASH, 'Retry or use an HTTP tier (ultralight/light)'],
    [BROWSER_UNAVAILABLE, 'Install patchright-core or set CHROMIUM_PATH'],
    [CRAWL_ABORTED, 'Adjust crawl limits (maxDepth, maxPages)'],
    [FETCH_FAILED, 'Check network connectivity and URL'],
    [UPSTREAM_ERROR, 'The server returned an error — retry later'],
    [WAF_BLOCKED, 'Use a different tier or proxy'],
    [MEMORY_LIMIT, 'Reduce page complexity or crawl size'],
    [EXTRACTION_FAILED, 'Check the --extract spec format and selectors'],
    [PATH_TRAVERSAL, 'Use a path within the current, home, or temp directory'],
    [MISSING_FIELD, 'Provide the required parameter'],
    [HEADER_INVALID, 'Use valid ASCII header names without CRLF characters'],
  ];

  for (const [code, expected] of SUGGESTIONS) {
    it(`${code} has default suggestion`, () => {
      const err = new PagehaulError(code, 'test');
      assert.equal(err.suggestion, expected);
    });
  }

  // FORMAT_INVALID is deliberately NOT in the literal table above. It was, and the row read
  // `Use one of: markdown, html, json, citation` — a frozen copy of VALID_FORMATS that shipped
  // missing `jsonl` while VALID_FORMATS held five formats. Asserting the literal here would
  // re-freeze it, and the failure would be read as "update the test", which is precisely how
  // the drift survived the first time. Derived assertion instead: the structural claim
  // ("names every valid format") plus the derivation claim live in tests/error-suggestions.test.mjs.
  it('FORMAT_INVALID suggestion is derived from VALID_FORMATS', async () => {
    const { VALID_FORMATS } = await import('../lib/constants.mjs');
    const suggestion = new PagehaulError(FORMAT_INVALID, 'test').suggestion;
    for (const fmt of VALID_FORMATS) {
      assert.ok(suggestion.includes(fmt), `omits valid format '${fmt}': ${suggestion}`);
    }
  });
});

describe('consumer error codes', () => {
  it('engine validateTierHint throws INVALID_TIER', async () => {
    const { validateTierHint } = await import('../lib/tier-decision.mjs');
    assert.throws(
      () => validateTierHint({ 'example.com': 'bogus' }),
      (err) => err instanceof PagehaulError && err.code === INVALID_TIER,
    );
  });

  it('engine autoEscalate throws TIER_EXCEEDED with no tiers', async () => {
    const { autoEscalate } = await import('../lib/tier-decision.mjs');
    try {
      await autoEscalate('http://127.0.0.1:1/', {}, { log: () => {}, maxTierIdx: -1 });
      assert.fail('should have thrown');
    } catch (err) {
      assert.ok(err instanceof PagehaulError);
      assert.equal(err.code, TIER_EXCEEDED);
      assert.ok(err.meta?.tierErrors);
      assert.ok(Array.isArray(err.meta.tierErrors));
    }
  });

  it('ssrf validatePath throws PATH_TRAVERSAL', async () => {
    const { validatePath } = await import('../lib/ssrf.mjs');
    assert.throws(
      () => validatePath('/etc/passwd'),
      (err) => err instanceof PagehaulError && err.code === PATH_TRAVERSAL,
    );
  });

  it('extract parseExtractSpec throws EXTRACTION_FAILED', async () => {
    const { parseExtractSpec } = await import('../lib/extract.mjs');
    assert.throws(
      () => parseExtractSpec(''),
      (err) => err instanceof PagehaulError && err.code === EXTRACTION_FAILED,
    );
  });

  it('scrape scrapeUrl throws INVALID_TIER for unknown tier', async () => {
    const { scrapeUrl } = await import('../lib/scrape.mjs');
    try {
      await scrapeUrl('https://example.com', 'bogus', 'html');
      assert.fail('should have thrown');
    } catch (err) {
      assert.ok(err instanceof PagehaulError);
      assert.equal(err.code, INVALID_TIER);
    }
  });
});
