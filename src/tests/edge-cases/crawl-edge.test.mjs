// SPDX-License-Identifier: MIT
// Edge-case tests for crawl BFS engine limits:
//   EC-CRW-003 – maxPages stops after N pages
//   EC-CRW-004 – maxDepth prevents deeper pages from entering queue
//   EC-CRW-006 – fragment-only URL differences are deduplicated via norm()

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// SSRF blocks localhost by default — mock it before importing crawl so the
// loaded module gets the mock instead of the real validateUrl/redactUrl.
// Dynamic import is required because ESM static imports are hoisted and would
// resolve ssrf.mjs (with the real validateUrl) before mock.module() takes effect.
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
import { mockLib } from '../helpers/module-mock.mjs';
let crawl;
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    validateRedirectUrl: async () => true,
    stripUrlCredentials: (url) => url,
    redactUrl: (url) => url,
    redactUrlsInText: (text) => text,
    clearDnsCache: () => {},
    validatePath: (p) => p,
  });

  {
    // the function, not the namespace: `crawl` here is called as `crawl(...)` below.
    // Binding the module object made every test fail with "crawl(...) is not a
    // function or its return value is not async iterable" — 3/3, always.
    crawl = (await import('../../lib/crawl.mjs')).crawl;
  }
}

const PORT = 1;
const SEED = `http://127.0.0.1:${PORT}/page1`;

// ─── Helpers ──────────────────────────────────────────────────────────────────

// ponytail: minimal exact-URL map — no pathname parsing, no fallback defaults.
function mockAutoEscalate(pages) {
  return async (url) => pages[url] || '<html><body></body></html>';
}

// ─── EC-CRW-003: maxPages stops at limit ──────────────────────────────────────

describe('EC-CRW-003: maxPages stops at limit', () => {
  it('stops iterating after yielding maxPages pages, even when undiscovered links remain', async () => {
    if (!hasMockModule) return;
    const pages = {
      [`http://127.0.0.1:${PORT}/page1`]:
        '<html><body><a href="/page2">p2</a><a href="/page3">p3</a></body></html>',
      [`http://127.0.0.1:${PORT}/page2`]: '<html><body><a href="/page4">p4</a></body></html>',
    };
    const escalate = mockAutoEscalate(pages);

    const results = [];
    for await (const page of crawl(SEED, {
      maxPages: 2,
      delay: 0,
      _autoEscalate: escalate,
    })) {
      results.push(page);
    }

    assert.ok(results.length > 0, 'Crawl should yield at least the seed page');
    assert.ok(results.length <= 2, `Expected at most 2 pages, got ${results.length}`);
    assert.equal(results[0].depth, 0, 'Seed should be depth 0');
    assert.equal(results[0].url, SEED, 'First result should be the seed');
    if (results.length === 2) {
      assert.equal(results[1].depth, 1, 'Second page should be depth 1');
    }
  });
});

// ─── EC-CRW-004: maxDepth limits BFS depth ────────────────────────────────────

describe('EC-CRW-004: maxDepth limits BFS depth', () => {
  it('does not enqueue links whose depth exceeds maxDepth', async () => {
    if (!hasMockModule) return;
    const pages = {
      [`http://127.0.0.1:${PORT}/page1`]:
        '<html><body><a href="/page2">p2</a><a href="/page3">p3</a></body></html>',
      [`http://127.0.0.1:${PORT}/page2`]: '<html><body><a href="/page4">p4</a></body></html>',
    };
    const escalate = mockAutoEscalate(pages);

    const results = [];
    for await (const page of crawl(SEED, {
      maxDepth: 1,
      maxPages: 10,
      delay: 0,
      _autoEscalate: escalate,
    })) {
      results.push(page);
    }

    // BFS with maxDepth 1 should yield: seed (depth 0), page2 (depth 1), page3 (depth 1)
    // page4 at effective depth 2 is never enqueued
    assert.equal(results.length, 3, 'Expected 3 pages at maxDepth 1 (seed + 2 direct links)');
    for (const page of results) {
      assert.ok(page.depth <= 1, `Depth ${page.depth} exceeds maxDepth 1`);
    }
    assert.ok(
      !results.some((p) => p.url.includes('page4')),
      'page4 (depth 2) should not appear in crawl results',
    );
    assert.ok(
      results.some((p) => p.url.includes('page2')),
      'page2 (depth 1) should appear',
    );
    assert.ok(
      results.some((p) => p.url.includes('page3')),
      'page3 (depth 1) should appear',
    );
  });
});

// ─── EC-CRW-006: fragment dedup ───────────────────────────────────────────────

describe('EC-CRW-006: fragment dedup', () => {
  it('deduplicates links that differ from the visited URL only by fragment', async () => {
    if (!hasMockModule) return;
    const pages = {
      [`http://127.0.0.1:${PORT}/page1`]:
        '<html><body><a href="/page1#section2">section2</a></body></html>',
    };
    const escalate = mockAutoEscalate(pages);

    const results = [];
    for await (const page of crawl(SEED, {
      maxPages: 10,
      delay: 0,
      _autoEscalate: escalate,
    })) {
      results.push(page);
    }

    assert.equal(results.length, 1, 'Fragment-deduplicated link should yield only the seed page');
    assert.equal(results[0].url, SEED);
  });
});
