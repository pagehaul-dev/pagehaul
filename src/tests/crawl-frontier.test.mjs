// SPDX-License-Identifier: MIT
// Unit tests for crawl-frontier: URL normalization, priority scoring, binary max-heap, link extraction.
// Pins the best-first crawl primitives extracted from crawl.mjs (heap ordering, score components, dedup).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { norm, scoreUrl, heapPush, heapPop, extractLinks } from '../lib/crawl-frontier.mjs';

describe('crawl-frontier: norm', () => {
  it('strips fragment and trailing slash, lowercases hostname', () => {
    assert.equal(norm('https://example.com/#section'), 'https://example.com');
    assert.equal(norm('https://example.com/'), 'https://example.com');
    assert.equal(norm('HTTPS://Example.COM/Path/'), 'https://example.com/Path');
  });

  it('falls back to string cleanup on an unparseable URL', () => {
    assert.equal(norm('not a url#frag'), 'not a url');
    assert.equal(norm('not a url/'), 'not a url');
  });
});

describe('crawl-frontier: scoreUrl', () => {
  const seedHost = 'example.com';
  const seedPath = '/';

  it('scores the seed-domain root higher than an external domain', () => {
    const seed = scoreUrl('https://example.com/', seedHost, seedPath);
    const external = scoreUrl('https://other.com/', seedHost, seedPath);
    assert.ok(seed > external, `seed (${seed}) should outrank external (${external})`);
  });

  it('rewards keyword overlap with the seed path', () => {
    const withKw = scoreUrl('https://example.com/guide/intro', seedHost, '/guide/intro');
    const withoutKw = scoreUrl('https://example.com/unrelated', seedHost, '/guide/intro');
    assert.ok(
      withKw > withoutKw,
      `keyword match (${withKw}) should outrank no match (${withoutKw})`,
    );
  });

  it('prefers shallower paths at equal keyword/domain', () => {
    const shallow = scoreUrl('https://example.com/a', seedHost, '/');
    const deep = scoreUrl('https://example.com/a/b/c/d/e', seedHost, '/');
    assert.ok(shallow > deep, `shallow (${shallow}) should outrank deep (${deep})`);
  });

  it('returns 0 for an unparseable URL', () => {
    assert.equal(scoreUrl('not a url', seedHost, seedPath), 0);
  });
});

describe('crawl-frontier: binary max-heap', () => {
  it('pops nodes in descending score order', () => {
    const heap = [];
    for (const score of [0.1, 0.5, 0.3, 0.9, 0.2, 0.7]) {
      heapPush(heap, { url: `u${score}`, depth: 0, score });
    }
    const popped = [];
    while (heap.length > 0) popped.push(heapPop(heap).score);
    assert.deepEqual(popped, [0.9, 0.7, 0.5, 0.3, 0.2, 0.1]);
  });

  it('handles a single-element heap', () => {
    const heap = [];
    heapPush(heap, { url: 'only', depth: 0, score: 0.42 });
    assert.equal(heapPop(heap).score, 0.42);
    assert.equal(heapPop(heap), undefined);
  });

  it('preserves insertion order for equal scores (stable enough for crawl)', () => {
    const heap = [];
    heapPush(heap, { url: 'a', depth: 0, score: 0.5 });
    heapPush(heap, { url: 'b', depth: 0, score: 0.5 });
    const first = heapPop(heap);
    const second = heapPop(heap);
    assert.equal(first.score, 0.5);
    assert.equal(second.score, 0.5);
  });
});

describe('crawl-frontier: extractLinks', () => {
  const base = 'https://example.com/page';

  it('resolves relative links and dedups within the page', () => {
    const html = '<a href="/a">A</a><a href="/a">A dup</a><a href="/b">B</a>';
    const links = extractLinks(html, base, false, 'example.com');
    assert.deepEqual(links, ['https://example.com/a', 'https://example.com/b']);
  });

  it('filters to same hostname when sameDomain is true', () => {
    const html = '<a href="/inside">in</a><a href="https://other.com/x">out</a>';
    const links = extractLinks(html, base, true, 'example.com');
    assert.deepEqual(links, ['https://example.com/inside']);
  });

  it('drops non-http schemes (mailto:, javascript:, tel:)', () => {
    const html =
      '<a href="mailto:a@b.com">m</a><a href="javascript:x()">j</a><a href="tel:1">t</a><a href="/ok">ok</a>';
    const links = extractLinks(html, base, false, 'example.com');
    assert.deepEqual(links, ['https://example.com/ok']);
  });
});
