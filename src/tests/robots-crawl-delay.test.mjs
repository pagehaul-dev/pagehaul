// SPDX-License-Identifier: MIT
// ─── Crawl-Delay Directive Parsing (FL-23) ──────────────────────────────────────
// Parses robots.txt Crawl-delay directive per RFC 9309 and returns it in rules.
// why mock-free: fetchRobotsTxt parses plain text — no network mock needed when
// we test the parse logic directly by mocking globalThis.fetch to return the body.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

// SEC-AUDIT: bypass SSRF for test domains — validateUrl does REAL DNS
// lookup before the mocked transport, and fake domains throw DNS_LOOKUP_FAILED
// there (never reaching the pin). NODE_ENV must allow the bypass.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const originalFetch = globalThis.fetch;

describe('fetchRobotsTxt Crawl-delay parsing (FL-23)', () => {
  before(() => {
    globalThis.fetch = async () => ({});
  });
  after(() => {
    globalThis.fetch = originalFetch;
  });

  const CASES = [
    {
      label: 'parses Crawl-delay in seconds',
      domain: 'example1.invalid',
      body: 'User-agent: *\nDisallow: /private\nCrawl-delay: 10\n',
      expect: { crawlDelay: 10000, disallow: ['/private'] },
    },
    {
      label: 'parses Crawl-delay with decimal',
      domain: 'example2.invalid',
      body: 'User-agent: *\nCrawl-delay: 2.5\n',
      expect: { crawlDelay: 2500, disallow: [] },
    },
    {
      label: 'parses Crawl-delay for specific user-agent',
      domain: 'example3.invalid',
      body: 'User-agent: Googlebot\nCrawl-delay: 5\nUser-agent: *\nCrawl-delay: 10\n',
      expect: { crawlDelay: 10000, disallow: [] }, // * group is used for compat surface
    },
    {
      label: 'ignores invalid Crawl-delay (negative)',
      domain: 'example4.invalid',
      body: 'User-agent: *\nCrawl-delay: -5\n',
      expect: { crawlDelay: null, disallow: [] },
    },
    {
      label: 'ignores invalid Crawl-delay (non-numeric)',
      domain: 'example5.invalid',
      body: 'User-agent: *\nCrawl-delay: slow\n',
      expect: { crawlDelay: null, disallow: [] },
    },
    {
      label: 'ignores Crawl-delay before first User-agent (RFC 9309)',
      domain: 'example6.invalid',
      body: 'Crawl-delay: 20\nUser-agent: *\nDisallow: /foo\n',
      expect: { crawlDelay: null, disallow: ['/foo'] },
    },
    {
      label: 'no Crawl-delay returns null',
      domain: 'example7.invalid',
      body: 'User-agent: *\nDisallow: /admin\n',
      expect: { crawlDelay: null, disallow: ['/admin'] },
    },
    {
      label: 'Crawl-delay zero is valid (no delay)',
      domain: 'example8.invalid',
      body: 'User-agent: *\nCrawl-delay: 0\n',
      expect: { crawlDelay: 0, disallow: [] },
    },
  ];

  for (const { label, domain, body, expect } of CASES) {
    it(label, async () => {
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => body,
      });

      const { fetchRobotsTxt } = await import('../lib/robots.mjs');
      const result = await fetchRobotsTxt(`https://${domain}/page`);

      assert.equal(
        result.crawlDelay,
        expect.crawlDelay,
        `crawlDelay: expected ${expect.crawlDelay}, got ${result.crawlDelay}`,
      );
      assert.deepEqual(
        result.disallow,
        expect.disallow,
        `disallow: expected ${JSON.stringify(expect.disallow)}, got ${JSON.stringify(result.disallow)}`,
      );
    });
  }
});
