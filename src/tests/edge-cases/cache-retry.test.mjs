// SPDX-License-Identifier: MIT
// Edge-case tests for retry 404 no-retry behavior and URL normalization in cache keys.
// Tests withRetry directly (SSRF blocks localhost — avoid scrapeUrl for 404 test).
// Tests cache key deduplication via normalizeUrl.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
const { withRetry } = await import('../../lib/retry.mjs');
const { normalizeUrl } = await import('../../lib/cache.mjs');

// ─── ERR-RET-003: 404 throws immediately (no retry) ───────────────────────────

describe('ERR-RET-003: 404 throws immediately without retry', () => {
  it('404 error is thrown without retry delay', async () => {
    // why performance.now(): Date.now() is not monotonic and steps ±10s on this box across an
    // awaited timer — a forward step pushes this "fail fast" bound past 1000ms and fails on
    // the clock, not the behaviour. Measured; see tests/retry.test.mjs for the control arm.
    const start = performance.now();
    try {
      await withRetry(
        async () => {
          throw new Error('HTTP 404: Not Found');
        },
        'test',
        2,
      );
      assert.fail('Should have thrown for 404');
    } catch (err) {
      assert.ok(err.message.includes('404'), 'Error should reference 404');
    }
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1000, `404 should fail fast (${elapsed.toFixed(1)}ms), no retry delay`);
  });

  it('other 4xx errors also throw immediately without retry', async () => {
    // why performance.now(): see the sibling case above — Date.now() is not monotonic and
    // steps ±10s on this box across an awaited timer, failing a fail-fast bound on the clock.
    const start = performance.now();
    try {
      await withRetry(
        async () => {
          throw new Error('HTTP 403: Forbidden');
        },
        'test-4xx',
        2,
      );
      assert.fail('Should have thrown for 4xx');
    } catch (err) {
      assert.ok(err.message.includes('403'), 'Error should reference 403');
    }
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1000, `4xx should fail fast (${elapsed.toFixed(1)}ms), no retry delay`);
  });
});

// ─── EC-CACH-004: URL normalization and cache key dedup ───────────────────────

describe('EC-CACH-004: URL normalization in cache keys', () => {
  // ponytail: cache.mjs is in-memory, keyed by raw URL. normalizeUrl is separate.
  // These tests verify that normalizeUrl works for cache key dedup purposes.
  it('uppercase and lowercase hostnames normalize the same', () => {
    const a = normalizeUrl('HTTP://EXAMPLE.COM/page');
    const b = normalizeUrl('http://example.com/page');
    assert.equal(a, b, 'Normalized hostnames should match');
  });

  it('www. prefix stripped by normalization', () => {
    const a = normalizeUrl('http://www.example.com/page');
    const b = normalizeUrl('http://example.com/page');
    assert.equal(a, b, 'www. should be stripped in normalization');
  });

  it('different path case is NOT normalized — different keys', () => {
    const a = normalizeUrl('http://example.com/Page');
    const b = normalizeUrl('http://example.com/page');
    assert.notEqual(a, b, 'Path case is NOT normalized');
  });
});
