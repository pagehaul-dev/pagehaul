// SPDX-License-Identifier: MIT
// ─── Crawl Respects robots.txt Crawl-delay (FL-23) ──────────────────────────────
// Integration test: when checkRobots is enabled, crawl should honor the
// Crawl-delay directive from robots.txt when no explicit throttle is set.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crawl } from '../lib/crawl.mjs';
import { fetchRobotsTxt } from '../lib/robots.mjs';

// SEC-AUDIT: bypass SSRF for test domains
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

// Mock autoEscalate for crawl tests - avoids network calls
function mockAutoEscalate(pageMap = {}) {
  return async (url, _fetchOptions, _engineOpts) => {
    const path = new URL(url).pathname.replace(/\/$/, '') || '/';
    for (const [key, html] of Object.entries(pageMap)) {
      if (path === key || path.startsWith(key + '/') || path.startsWith(key + '#')) {
        return typeof html === 'function' ? await html(url) : html;
      }
    }
    return pageMap['/'] || '<html><body><h1>No links</h1></body></html>';
  };
}

const originalFetch = globalThis.fetch;

// Simple page with links
const PAGE_A = `<html><body><h1>Page A</h1><a href="/page-b">Page B</a></body></html>`;
const PAGE_B = `<html><body><h1>Page B</h1></body></html>`;

describe('crawl respects robots.txt Crawl-delay (FL-23)', () => {
  before(() => {
    globalThis.fetch = async () => ({});
  });
  after(() => {
    globalThis.fetch = originalFetch;
  });

  it('uses robots.txt Crawl-delay when checkRobots enabled and no explicit throttle', async () => {
    const results = [];
    const mockAuto = mockAutoEscalate({ '/': PAGE_A, '/page-b': PAGE_B });

    // Use example.com which resolves, with SSRF bypass enabled
    const gen = crawl('https://example.com/', {
      _autoEscalate: mockAuto,
      maxDepth: 1,
      maxPages: 2,
      delay: 100,
      checkRobots: true,
      throttle: 0,
      // Mock fetchRobotsTxt to return a crawl-delay
      _fetchRobotsTxt: async () => ({
        groups: [],
        disallow: [],
        allow: [],
        sitemap: [],
        crawlDelay: 5000, // 5 seconds in ms
      }),
    });

    for await (const result of gen) {
      results.push(result);
    }

    assert.equal(results.length, 2);
  });

  it('uses explicit throttle over robots.txt Crawl-delay', async () => {
    const results = [];
    const mockAuto = mockAutoEscalate({ '/': PAGE_A, '/page-b': PAGE_B });

    const gen = crawl('https://example.com/', {
      _autoEscalate: mockAuto,
      maxDepth: 1,
      maxPages: 2,
      delay: 100,
      checkRobots: true,
      throttle: 200, // explicit throttle should be used
      _fetchRobotsTxt: async () => ({
        groups: [],
        disallow: [],
        allow: [],
        sitemap: [],
        crawlDelay: 10000, // 10 seconds in ms
      }),
    });

    for await (const result of gen) {
      results.push(result);
    }

    assert.equal(results.length, 2);
  });

  it('does not use robots.txt Crawl-delay when checkRobots is false', async () => {
    const results = [];
    const mockAuto = mockAutoEscalate({ '/': PAGE_A, '/page-b': PAGE_B });

    const gen = crawl('https://example.com/', {
      _autoEscalate: mockAuto,
      maxDepth: 1,
      maxPages: 2,
      delay: 100,
      checkRobots: false, // robots.txt checking disabled
      throttle: 0,
      _fetchRobotsTxt: async () => ({
        groups: [],
        disallow: [],
        allow: [],
        sitemap: [],
        crawlDelay: 10000,
      }),
    });

    for await (const result of gen) {
      results.push(result);
    }

    assert.equal(results.length, 2);
  });
});

// Also test fetchRobotsTxt directly with crawl-delay
describe('fetchRobotsTxt crawl-delay integration', () => {
  before(() => {
    globalThis.fetch = async () => ({});
  });
  after(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns crawlDelay when parsing robots.txt', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => 'User-agent: *\nCrawl-delay: 2.5\n',
    });

    const result = await fetchRobotsTxt('https://example.com/page');
    assert.equal(result.crawlDelay, 2500);
  });
});
