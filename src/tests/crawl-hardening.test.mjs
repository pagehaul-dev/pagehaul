// SPDX-License-Identifier: MIT
// Regression tests for crawl.mjs hardening (fix/crawl-domain-intel-hardening):
//   * persistent SSRF/DNS-blocked URL set (blocked links never leak into result.links)
//   * abort signal honoured (pre-aborted + mid-delay) — abort errors never reclaimed
//   * unsafe proxy rejected once before any fetch
//   * numeric depth 0 preserved
//   * MAX_CRAWL_BYTES cap checkpoints before break (yield/checkpoint parity)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unlinkSync, existsSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';

// Hostname of a link, or null if the link isn't a parseable URL (fail closed,
// so blocked hosts never slip through via malformed links).
function linkHost(l) {
  try {
    return new URL(l).hostname;
  } catch {
    return null;
  }
}

import { crawl } from '../lib/crawl.mjs';

const PAGE_A =
  `<html><body><h1>A</h1>` +
  `<a href="https://127.0.0.1/secret">SSRF target</a>` +
  `<a href="https://example.com/page-b">Page B</a></body></html>`;
const PAGE_B =
  `<html><body><h1>B</h1>` +
  `<a href="https://127.0.0.1/secret">SSRF target again</a></body></html>`;

describe('crawl hardening', () => {
  // clearDnsCache keeps per-test DNS isolation cheap; example.com resolves in this env.
  it('omits repeat SSRF-blocked links from result.links (persistent block set)', async () => {
    const results = [];
    const gen = crawl('https://example.com/', {
      _autoEscalate: (u) => {
        const p = new URL(u).pathname;
        if (p === '/' || p === '') return PAGE_A;
        if (p === '/page-b') return PAGE_B;
        return '<html></html>';
      },
      maxPages: 2,
      delay: 1,
      sameDomain: false, // 127.0.0.1 is cross-host, so it is only extracted here
    });
    for await (const r of gen) results.push(r);
    const pageA = results.find((r) => r.url === 'https://example.com/');
    const pageB = results.find((r) => r.url.includes('/page-b'));
    assert.ok(pageA, 'seed page fetched');
    assert.ok(pageB, 'page-b fetched');
    assert.ok(
      !pageA.links.some((l) => linkHost(l) === '127.0.0.1'),
      'blocked link absent from seed page links',
    );
    assert.ok(
      !pageB.links.some((l) => linkHost(l) === '127.0.0.1'),
      'repeat blocked link must not leak into page-b links',
    );
  });

  it('stops immediately on a pre-aborted signal without fetching', async () => {
    const controller = new AbortController();
    controller.abort();
    let fetched = false;
    const gen = crawl('https://example.com/', {
      _autoEscalate: async () => {
        fetched = true;
        return PAGE_A;
      },
      maxPages: 2,
      signal: controller.signal,
    });
    const first = await gen.next();
    assert.equal(first.done, true);
    assert.equal(fetched, false, 'pre-aborted signal must prevent the seed fetch');
  });

  it('aborts cleanly during the inter-page delay', async () => {
    const controller = new AbortController();
    // Seed page links to page-2, so the frontier is non-empty and a real
    // inter-page delay runs before page 2 would be fetched.
    const PAGE_WITH_LINK = `<html><body><a href="https://example.com/page-2">next</a></body></html>`;
    const PAGE_2 = `<html><body><h1>2</h1></body></html>`;
    const gen = crawl('https://example.com/', {
      _autoEscalate: (u) => (new URL(u).pathname === '/' ? PAGE_WITH_LINK : PAGE_2),
      maxPages: 2,
      delay: 5000,
      signal: controller.signal,
    });
    const first = await gen.next();
    assert.equal(first.done, false);
    assert.equal(first.value.url, 'https://example.com/');
    const p = gen.next(); // resumes into the inter-page sleep
    controller.abort(); // abort while sleeping — listener rejects the sleep
    await assert.rejects(
      p,
      /aborted/i,
      'mid-delay abort must surface as an aborted error, not be reclaimed',
    );
  });

  it('rejects an unsafe proxy once before any fetch', async () => {
    let fetched = false;
    await assert.rejects(
      () =>
        crawl('https://example.com/', {
          _autoEscalate: async () => {
            fetched = true;
            return PAGE_A;
          },
          proxy: 'http://127.0.0.1:9', // localhost proxy — blocked, fail closed
          maxPages: 1,
        }).next(),
      (err) => err.code === 'SSRF_BLOCKED',
      'unsafe proxy must be rejected before the seed fetch',
    );
    assert.equal(fetched, false, 'no page may be fetched through an unsafe proxy');
  });

  it('preserves numeric depth 0 (no links followed)', async () => {
    const results = [];
    const gen = crawl('https://example.com/', {
      _autoEscalate: () => PAGE_A,
      maxDepth: 0,
      maxPages: 10,
      delay: 1,
    });
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 1, 'depth 0 must fetch only the seed');
    assert.equal(results[0].depth, 0);
  });

  it('checkpoints at the MAX_CRAWL_BYTES cap before breaking', async () => {
    const cpPath = join(tmpdir(), `crawl-cap-${Date.now()}.json`);
    try {
      // Each page contributes ~500KB to totalBytes (safeHtml is sliced at 500KB),
      // so ~21 pages exceed the 10MB MAX_CRAWL_BYTES cap. The link sits before
      // the padding so extractLinks (which slices at 500KB) still sees it.
      let nextPage = 1;
      const gen = crawl('https://example.com/', {
        _autoEscalate: () => {
          const n = nextPage++;
          const nextLink = `<a href="https://example.com/page-${n + 1}">next</a>`;
          return `<html><body>${nextLink}${'x'.repeat(500 * 1024)}</body></html>`;
        },
        maxPages: 100,
        maxDepth: 30, // deep enough to reach the 10MB cap (~21 pages at 500KB/page)
        delay: 1,
        checkRobots: false, // avoid live robots.txt requests per page
        checkpoint: true,
        checkpointPath: cpPath,
        checkpointInterval: 1000, // suppress periodic saves; only the cap save fires
      });
      const results = [];
      for await (const r of gen) results.push(r);
      assert.ok(results.length > 5, 'crawl ran multiple pages before the cap');
      assert.ok(existsSync(cpPath), 'checkpoint file saved at the memory cap before the break');
      // yielded count must match checkpointed pagesFetched (the last page is
      // yielded before the cap break, so no page is lost)
      const cp = JSON.parse(readFileSync(cpPath, 'utf8'));
      assert.equal(
        cp.meta.pagesFetched,
        results.length,
        'checkpoint pagesFetched matches yielded results',
      );
    } finally {
      try {
        unlinkSync(cpPath);
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('does not leak abort listeners across >10 pages (_sleepInterruptible cleanup)', async () => {
    const warnings = [];
    const orig = process.emitWarning;
    process.emitWarning = (w) => {
      warnings.push(String(w));
    };
    try {
      let nextPage = 1;
      const results = [];
      const gen = crawl('https://example.com/', {
        _autoEscalate: () => {
          const n = nextPage++;
          return `<html><body><a href="https://example.com/page-${n + 1}">next</a></body></html>`;
        },
        maxPages: 15,
        maxDepth: 30,
        delay: 1,
      });
      for await (const r of gen) results.push(r);
      assert.ok(results.length > 10, 'crawl ran more than 10 pages');
    } finally {
      process.emitWarning = orig;
    }
    const leaked = warnings.filter((w) => w.includes('MaxListenersExceeded'));
    assert.equal(leaked.length, 0, 'no MaxListenersExceededWarning across 10+ pages');
  });
});
