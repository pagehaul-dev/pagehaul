// SPDX-License-Identifier: MIT
// INC-10: cache.mjs `setCache()` (lines 110-140) does not subtract the previous
// entry's size when overwriting an existing URL, so `_cacheBytes` grows
// unboundedly on repeated updates — causing premature eviction of unrelated
// entries. Also: `no-store` responses must not be cached; `max-age=0` is
// no-cache and must not set a DEFAULT_TTL.
// Pin loops the overwrite family: same-URL overwrite with larger/smaller body,
// no-store exclusion, max-age=0 no-cache.
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { getCached, setCache, clearCache } from '../lib/cache.mjs';

describe('INC-10: cache overwrite size accounting', () => {
  after(() => {
    clearCache();
  });

  // Overwriting a URL must subtract the old entry size before adding the new.
  // Bug: old size never subtracted → _cacheBytes inflated → premature eviction.
  it('overwriting same URL subtracts old size before adding new', () => {
    clearCache();
    const url = 'https://overwrite-size-test.example.com/a';
    setCache(url, 'x'.repeat(30 * 1024 * 1024)); // 30MB
    // Overwrite with same size — bug inflates _cacheBytes to 60MB instead of 30MB
    setCache(url, 'y'.repeat(30 * 1024 * 1024));
    // Adding a 5MB entry should NOT evict (real usage 35MB < 64MB).
    // With the bug (_cacheBytes=60MB), 60+5=65MB > 64MB → A gets evicted.
    setCache('https://overwrite-size-test.example.com/b', 'z'.repeat(5 * 1024 * 1024));
    assert.ok(
      getCached(url) !== null,
      'overwritten entry must not be evicted by a smaller new entry',
    );
  });

  // Overwriting with a smaller body must not leave stale inflated bytes.
  it('overwriting with smaller body frees the difference', () => {
    clearCache();
    const url = 'https://overwrite-shrink.example.com';
    setCache(url, 'x'.repeat(40 * 1024 * 1024)); // 40MB
    setCache(url, 'y'.repeat(5 * 1024 * 1024)); // shrink to 5MB
    // Real usage now 5MB; a 60MB entry should fit (65MB total > 64MB though!)
    // Actually 5 + 60 = 65 > 64, so it should evict. Let's use 58MB → 5+58=63 < 64, fits.
    setCache('https://overwrite-shrink.example.com/b', 'z'.repeat(58 * 1024 * 1024));
    assert.ok(getCached(url) !== null, 'shrunk entry must not be evicted when real bytes fit');
  });

  // `no-store` must never be cached — caller may call setCache anyway.
  it('no-store response is not cached', () => {
    clearCache();
    const url = 'https://no-store-test.example.com';
    setCache(url, '<p>no-store content</p>', { cacheControl: 'no-store' });
    assert.equal(getCached(url), null, 'no-store entry must not be cached');
  });

  // `max-age=0` is no-cache — must not set DEFAULT_TTL (5 min).
  it('max-age=0 is treated as no-cache and not stored', () => {
    clearCache();
    const url = 'https://max-age-zero.example.com';
    setCache(url, '<p>stale immediately</p>', { cacheControl: 'max-age=0' });
    assert.equal(getCached(url), null, 'max-age=0 entry must not be cached');
  });

  // `max-age` positive still works as a TTL override.
  it('max-age positive sets a short TTL', () => {
    clearCache();
    const url = 'https://max-age-positive.example.com';
    setCache(url, '<p>short-lived</p>', { cacheControl: 'max-age=1' });
    assert.ok(getCached(url) !== null, 'fresh max-age=1 entry is cached');
  });
});
