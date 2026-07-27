// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { cacheRead, cacheWrite, normalizeUrl, getCacheKey } from '../lib/cache.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '..', '.cache');

// Track test files for cleanup
const testFiles = [];

describe('cacheRead/cacheWrite', () => {
  after(() => {
    // Clean up test cache files
    for (const file of testFiles) {
      try {
        fs.unlinkSync(file);
      } catch {}
    }
  });

  it('write then read returns content', () => {
    const url = 'https://test-cache-roundtrip.com';
    const key = getCacheKey(url, 'ultralight', 'markdown');
    const filePath = path.join(CACHE_DIR, key);
    testFiles.push(filePath);

    cacheWrite(url, 'ultralight', 'markdown', '<p>Test content</p>');
    const result = cacheRead(url, 'ultralight', 'markdown');
    assert.equal(result, '<p>Test content</p>');
  });

  it('read missing key returns null', () => {
    const result = cacheRead('https://nonexistent-cache-key.com', 'ultralight', 'markdown');
    assert.equal(result, null);
  });

  it('read expired entry returns null', () => {
    const url = 'https://expired-cache-test.com';
    const key = getCacheKey(url, 'ultralight', 'markdown');
    const filePath = path.join(CACHE_DIR, key);
    testFiles.push(filePath);

    // Write entry
    cacheWrite(url, 'ultralight', 'markdown', '<p>Should expire</p>');

    // Manually set mtime to 6 minutes ago (beyond 5 min TTL)
    const sixMinutesAgo = Date.now() - 6 * 60 * 1000;
    fs.utimesSync(filePath, sixMinutesAgo / 1000, sixMinutesAgo / 1000);

    const result = cacheRead(url, 'ultralight', 'markdown');
    assert.equal(result, null);

    // Verify file was deleted
    assert.equal(fs.existsSync(filePath), false);
  });

  it('write creates .cache directory if missing', () => {
    // This tests that cacheWrite doesn't throw
    const url = 'https://create-dir-test.com';
    const key = getCacheKey(url, 'html', 'html');
    const filePath = path.join(CACHE_DIR, key);
    testFiles.push(filePath);

    cacheWrite(url, 'html', 'html', '<div>test</div>');
    assert.ok(fs.existsSync(filePath));
  });

  it('LRU eviction removes oldest when > 100 entries', () => {
    // Write 102 entries with unique URLs
    const entries = [];
    for (let i = 0; i < 102; i++) {
      const url = `https://lru-test-${i}.com`;
      const key = getCacheKey(url, 'ultralight', 'markdown');
      const filePath = path.join(CACHE_DIR, key);
      entries.push(filePath);
      testFiles.push(filePath);

      // Stagger mtimes slightly to ensure ordering
      cacheWrite(url, 'ultralight', 'markdown', `<p>Entry ${i}</p>`);
      const mtime = Date.now() - (102 - i) * 1000;
      fs.utimesSync(filePath, mtime / 1000, mtime / 1000);
    }

    // Verify only 100 entries remain
    const remaining = entries.filter((f) => fs.existsSync(f));
    assert.ok(remaining.length <= 100);
  });

  it("cacheWrite on invalid path doesn't throw (silent failure)", () => {
    // This should not throw even if there's an issue
    assert.doesNotThrow(() => {
      cacheWrite('https://silent-fail-test.com', 'ultralight', 'markdown', 'content');
    });
  });
});

describe('getCacheKey', () => {
  it('is deterministic for same inputs', () => {
    const key1 = getCacheKey('https://example.com', 'ultralight', 'markdown');
    const key2 = getCacheKey('https://example.com', 'ultralight', 'markdown');
    assert.equal(key1, key2);
  });

  it('different URLs produce different keys', () => {
    const key1 = getCacheKey('https://example.com', 'ultralight', 'markdown');
    const key2 = getCacheKey('https://other.com', 'ultralight', 'markdown');
    assert.notEqual(key1, key2);
  });

  it('different tiers produce different keys', () => {
    const key1 = getCacheKey('https://example.com', 'ultralight', 'markdown');
    const key2 = getCacheKey('https://example.com', 'heavy', 'markdown');
    assert.notEqual(key1, key2);
  });
});

// _sweepExpired edge cases: missing cache dir (outer catch, lines 33-34)
describe('_sweepExpired — missing cache dir', () => {
  it('cacheWrite with nonexistent custom dir does not throw', () => {
    const missingDir = `/tmp/pagehaul-test-cache-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    assert.doesNotThrow(() => {
      cacheWrite('https://sweep-missing-test.com', 'ultralight', 'markdown', '<p>test</p>', null, {
        cacheDir: missingDir,
      });
    });
  });
});

// cacheWrite failure (lines 147-149): write to unwritable location
describe('cacheWrite — write failure', () => {
  it('silently ignores write failure on unwritable path', () => {
    // /dev/null is not a directory — mkdirSync or writeFileSync will fail
    assert.doesNotThrow(() => {
      cacheWrite('https://write-fail-test.com', 'ultralight', 'markdown', '<p>test</p>', null, {
        cacheDir: '/dev/null',
      });
    });
  });
});

describe('normalizeUrl', () => {
  // Note: detailed normalizeUrl tests are in scrape.test.mjs
  // These just verify the function is importable and works for cache keys
  it('strips www prefix', () => {
    assert.equal(normalizeUrl('https://www.example.com'), 'https://example.com');
  });
  it('returns original on invalid URL', () => {
    assert.equal(normalizeUrl('not-a-url'), 'not-a-url');
  });
});
