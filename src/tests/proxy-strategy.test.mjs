// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadProxyList, createRotator } from '../lib/proxy.mjs';

describe('loadProxyList — weight parsing', () => {
  it('strips #weight=N and returns weights map', () => {
    const { urls, weights } = loadProxyList('http://a:8080#weight=3,http://b:8080');
    assert.deepEqual(urls, ['http://a:8080', 'http://b:8080']);
    assert.equal(weights.get('http://a:8080'), 3);
    assert.equal(weights.has('http://b:8080'), false);
  });

  it('handles mixed weighted and unweighted in file', () => {
    const tmp = path.join(process.cwd(), `.test-proxies-w-${process.pid}.txt`);
    try {
      fs.writeFileSync(
        tmp,
        'http://a:8080#weight=5\nhttp://b:8080\n# skip\nhttp://c:8080#weight=1',
      );
      const { urls, weights } = loadProxyList(tmp);
      assert.deepEqual(urls, ['http://a:8080', 'http://b:8080', 'http://c:8080']);
      assert.equal(weights.get('http://a:8080'), 5);
      assert.equal(weights.get('http://c:8080'), 1);
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore cleanup error */
      }
    }
  });

  it('ignores invalid weight fragments', () => {
    const { urls, weights } = loadProxyList('http://a:8080#foo,http://b:8080#weight=abc');
    assert.deepEqual(urls, ['http://a:8080#foo', 'http://b:8080#weight=abc']);
    assert.equal(weights.size, 0);
  });
});

describe('createRotator — strategies', () => {
  it('round-robin is default', () => {
    const rot = createRotator(['http://a', 'http://b']);
    assert.equal(rot.strategy, 'round-robin');
    assert.equal(rot.next(), 'http://a');
    assert.equal(rot.next(), 'http://b');
    assert.equal(rot.next(), 'http://a');
  });

  it('random returns valid proxy from list', () => {
    const proxies = ['http://a', 'http://b', 'http://c'];
    const rot = createRotator(proxies, { strategy: 'random' });
    assert.equal(rot.strategy, 'random');
    assert.equal(rot.count, 3);
    // Run 50 times — all should be from the list
    for (let i = 0; i < 50; i++) {
      assert.ok(proxies.includes(rot.next()));
    }
  });

  it('weighted respects weights', () => {
    const proxies = ['http://fast', 'http://slow'];
    const weights = new Map([
      ['http://fast', 3],
      ['http://slow', 1],
    ]);
    const rot = createRotator(proxies, { strategy: 'weighted', weights });

    // Pool: [fast, fast, fast, slow] — fast appears 3x more
    const counts = { 'http://fast': 0, 'http://slow': 0 };
    for (let i = 0; i < 100; i++) counts[rot.next()]++;

    // fast should be ~75% (3/4 of pool)
    assert.ok(counts['http://fast'] > 60, `fast got ${counts['http://fast']}, expected >60`);
    assert.ok(counts['http://slow'] > 10, `slow got ${counts['http://slow']}, expected >10`);
  });

  it('weighted falls back to round-robin when no weights', () => {
    const proxies = ['http://a', 'http://b'];
    const rot = createRotator(proxies, { strategy: 'weighted', weights: new Map() });
    assert.equal(rot.strategy, 'round-robin');
    assert.equal(rot.next(), 'http://a');
    assert.equal(rot.next(), 'http://b');
  });

  it('returns null rotator for empty list', () => {
    const rot = createRotator([]);
    assert.equal(rot.next(), null);
    assert.equal(rot.count, 0);
  });
});
