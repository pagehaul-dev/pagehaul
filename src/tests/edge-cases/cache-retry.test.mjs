// SPDX-License-Identifier: MIT
// Edge-case tests for retry 404 no-retry behavior and URL normalization in cache keys.
// Tests withRetry directly (SSRF blocks localhost — avoid scrapeUrl for 404 test).
// Tests cache key deduplication via normalizeUrl.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { withRetry } = await import('../../lib/retry.mjs');
const { cacheWrite, cacheRead, normalizeUrl } = await import('../../lib/cache.mjs');

// ─── ERR-RET-003: 404 throws immediately (no retry) ───────────────────────────

describe('ERR-RET-003: 404 throws immediately without retry', () => {
  it('404 error is thrown without retry delay', async () => {
    const start = Date.now();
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
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 1000, `404 should fail fast (${elapsed}ms), no retry delay`);
  });

  it('other 4xx errors also throw immediately without retry', async () => {
    const start = Date.now();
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
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 1000, `4xx should fail fast (${elapsed}ms), no retry delay`);
  });
});

// ─── EC-CACH-004: URL normalization and cache key dedup ───────────────────────

describe('EC-CACH-004: URL normalization in cache keys', () => {
  it('uppercase and lowercase hostnames share same cache entry', () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'pagehaul-cache-'));
    try {
      cacheWrite('HTTP://EXAMPLE.COM/page', 'ultralight', 'markdown', 'test-content', undefined, {
        cacheDir,
      });
      const cached = cacheRead('http://example.com/page', 'ultralight', 'markdown', undefined, {
        cacheDir,
      });
      assert.equal(cached, 'test-content', 'Normalized hostnames should share cache');
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('www. prefix stripped — shares cache with bare domain', () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'pagehaul-cache-'));
    try {
      cacheWrite(
        'http://www.example.com/page',
        'ultralight',
        'markdown',
        'www-content',
        undefined,
        { cacheDir },
      );
      const cached = cacheRead('http://example.com/page', 'ultralight', 'markdown', undefined, {
        cacheDir,
      });
      assert.equal(cached, 'www-content', 'www. should be stripped in normalization');
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('different path case produces different cache entry', () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'pagehaul-cache-'));
    try {
      cacheWrite('http://example.com/Page', 'ultralight', 'markdown', 'capital-P', undefined, {
        cacheDir,
      });
      const cached = cacheRead('http://example.com/page', 'ultralight', 'markdown', undefined, {
        cacheDir,
      });
      assert.equal(cached, null, 'Path case is NOT normalized — different cache keys');
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
