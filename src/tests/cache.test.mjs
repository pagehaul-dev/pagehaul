// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  getCached,
  setCache,
  clearCache,
  normalizeUrl,
  _backdoorExpireEntry,
} from '../lib/cache.mjs';

describe('getCached/setCache', () => {
  after(() => {
    clearCache();
  });

  it('write then read returns content', () => {
    const url = 'https://test-cache-roundtrip.com';
    setCache(url, '<p>Test content</p>');
    const result = getCached(url);
    assert.equal(result, '<p>Test content</p>');
  });

  it('read missing key returns null', () => {
    const result = getCached('https://nonexistent-cache-key.com');
    assert.equal(result, null);
  });

  it('read expired entry returns null', () => {
    const url = 'https://expired-cache-test.com';
    setCache(url, '<p>Should expire</p>', { cacheControl: 'max-age=1' });
    // ponytail: backdate timestamp instead of sleeping — deterministic, no flakiness
    _backdoorExpireEntry(url, 5000);
    assert.equal(getCached(url), null);
  });

  it('LRU eviction removes oldest when > 100 entries', () => {
    clearCache();
    // Write 102 entries
    for (let i = 0; i < 102; i++) {
      setCache(`https://lru-test-${i}.com`, `<p>Entry ${i}</p>`);
    }
    // First two entries (0, 1) should be evicted — only 100 fit
    assert.equal(getCached('https://lru-test-0.com'), null, 'oldest entry evicted');
    assert.equal(getCached('https://lru-test-1.com'), null, 'second oldest evicted');
    // Entry 2 should still exist
    assert.equal(getCached('https://lru-test-2.com'), '<p>Entry 2</p>');
  });

  it('setCache on disabled cache does not throw', () => {
    assert.doesNotThrow(() => {
      setCache('https://silent-fail-test.com', 'content');
    });
  });
});

describe('normalizeUrl', () => {
  it('strips www prefix', () => {
    assert.equal(normalizeUrl('https://www.example.com'), 'https://example.com');
  });
  it('returns original on invalid URL', () => {
    assert.equal(normalizeUrl('not-a-url'), 'not-a-url');
  });
});
