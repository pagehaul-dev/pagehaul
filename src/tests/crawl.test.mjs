// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { crawl } from '../lib/crawl.mjs';

// ─── Mock HTML factories ──────────────────────────────────────────────────────

const PAGE_A = `<html><body>
  <h1>Page A</h1>
  <a href="/page-b">Page B (relative)</a>
  <a href="https://example.com/page-b">Page B (absolute)</a>
  <a href="https://external.com/page">External link (different domain)</a>
  <a href="https://not-http">Non-HTTP link</a>
  <a>No href</a>
</body></html>`;

const PAGE_B = `<html><body>
  <h1>Page B</h1>
  <a href="/page-c">Page C</a>
  <a href="https://example.com/page-a">Back to A</a>
</body></html>`;

const PAGE_C = `<html><body>
  <h1>Page C</h1>
  <a href="https://example.com/page-a">Back to A</a>
</body></html>`;

const EMPTY_PAGE = `<html><body><h1>No links</h1></body></html>`;

// ponytail: mock autoEscalate factory — avoids network calls in unit tests
// autoEscalate returns raw HTML string (not {content, finalUrl})
function mockAutoEscalate(pageMap = {}) {
  return async (url, _fetchOptions, _engineOpts) => {
    const path = new URL(url).pathname.replace(/\/$/, '') || '/';
    // ponytail: match by prefix — /page-a matches /page-a, /page-a/anything
    for (const [key, html] of Object.entries(pageMap)) {
      if (path === key || path.startsWith(key + '/') || path.startsWith(key + '#')) {
        return typeof html === 'function' ? await html(url) : html;
      }
    }
    const defaults = {
      '/page-a': PAGE_A,
      '/page-b': PAGE_B,
      '/page-c': PAGE_C,
    };
    for (const [key, html] of Object.entries(defaults)) {
      if (path === key || path.startsWith(key + '/') || path.startsWith(key + '#')) return html;
    }
    return pageMap['/'] || EMPTY_PAGE;
  };
}

// ─── BFS crawl basic flow ────────────────────────────────────────────────────

describe('crawl BFS engine', () => {
  it('crawls seed URL and yields basic result shape', async () => {
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A }),
      maxPages: 1,
    });
    const result = await gen.next();
    assert.equal(result.done, false);
    assert.equal(typeof result.value.url, 'string');
    assert.equal(typeof result.value.html, 'string');
    assert.equal(typeof result.value.depth, 'number');
    assert.ok(Array.isArray(result.value.links));
    assert.equal(result.value.url, 'https://example.com/page-a');
    assert.equal(result.value.depth, 0);
    assert.ok(result.value.html.includes('Page A'));
  });

  it('follows same-domain links to depth 1', async () => {
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A, '/page-b': PAGE_B }),
      maxPages: 2,
      delay: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 2);
    assert.equal(results[0].depth, 0);
    assert.equal(results[1].depth, 1);
    const pageB = results.find((r) => r.url.includes('page-b'));
    assert.ok(pageB, 'Page B should be crawled');
  });

  it('stops at maxPages limit', async () => {
    const gen = crawl('https://example.com/', {
      _autoEscalate: mockAutoEscalate(),
      maxPages: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 1);
  });

  it('stops at maxDepth limit', async () => {
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A, '/page-b': PAGE_B, '/page-c': PAGE_C }),
      maxDepth: 1,
      maxPages: 10,
      delay: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    for (const r of results) {
      assert.ok(r.depth <= 1, `Depth ${r.depth} exceeds maxDepth 1`);
    }
  });

  it('deduplicates URLs across pages', async () => {
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_B }),
      maxPages: 10,
      delay: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    const unique = new Set(results.map((r) => r.url));
    assert.equal(unique.size, results.length);
  });

  it('filters external domains when sameDomain is true', async () => {
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A }),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    for (const link of result.links) {
      assert.ok(new URL(link).hostname === 'example.com', `External link found: ${link}`);
    }
    assert.ok(
      result.links.some((l) => l.includes('/page-b')),
      'Same-domain link should be present',
    );
    assert.ok(
      result.links.every((l) => l.startsWith('http')),
      'All links should be HTTP(S)',
    );
  });

  it('includes external domains when sameDomain is false', async () => {
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A }),
      maxPages: 1,
      sameDomain: false,
    });
    const result = (await gen.next()).value;
    assert.ok(
      result.links.some((l) => l.includes('external.com')),
      'External link should be present',
    );
  });

  it('resolves relative URLs', async () => {
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A }),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    assert.ok(
      result.links.some((l) => l === 'https://example.com/page-b'),
      'Relative URL should be resolved',
    );
  });

  it('yields empty links array for page with no links', async () => {
    const gen = crawl('https://example.com/', {
      _autoEscalate: mockAutoEscalate(),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    assert.deepEqual(result.links, []);
  });

  it('throws when seed fails all retries (no silent empty result)', async () => {
    let callCount = 0;
    const failingEscalate = async (url) => {
      callCount++;
      if (url.includes('page-a')) throw new Error('Tier failure');
      return PAGE_B;
    };
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: failingEscalate,
      maxPages: 3,
      delay: 1,
    });
    await assert.rejects(async () => {
      // reason: draining the generator is the action
      // eslint-disable-next-line no-unused-vars
      for await (const _r of gen) {
        /* drain generator */
      }
    }, /Crawl failed.*0 pages fetched/);
    assert.ok(callCount >= 1, 'Should have attempted at least once');
  });

  it('handles SSRF-filtered links gracefully (they are skipped, not errored)', async () => {
    const htmlWithBlocked = `<html><body>
      <h1>Test</h1>
      <a href="https://127.0.0.1/secret">SSRF target</a>
      <a href="https://example.com/safe">Safe link</a>
    </body></html>`;
    const gen = crawl('https://example.com/', {
      _autoEscalate: mockAutoEscalate({ '/': htmlWithBlocked }),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    assert.ok(
      result.links.some((l) => l.includes('example.com/safe')),
      'Safe links should be present',
    );
    assert.ok(
      !result.links.some((l) => l.includes('127.0.0.1')),
      'SSRF link should be filtered from output',
    );
  });

  it('throws on SSRF-blocked seed URL', async () => {
    await assert.rejects(
      () => crawl('http://127.0.0.1/secret', { maxPages: 1 }).next(),
      /SSRF protection/,
    );
  });

  it('delays between requests with custom delay', async () => {
    const DELAY_MS = 50;
    // why performance.now(): Date.now() is not monotonic and steps ±10s on this box across
    // an awaited timer (measurement and control arms in tests/retry.test.mjs). `start` is
    // already taken before any work here, so the floor is structural — the change is the
    // clock, not the placement. Assert the FULL interval: a fraction hides real stalls.
    const start = performance.now();
    const gen = crawl('https://example.com/page-a', {
      _autoEscalate: mockAutoEscalate({ '/page-a': PAGE_A, '/page-b': PAGE_B }),
      maxPages: 2,
      delay: DELAY_MS,
    });
    // reason: consuming all results is the action
    // eslint-disable-next-line no-unused-vars
    for await (const _ of gen) {
      /* consume all */
    }
    const elapsed = performance.now() - start;
    assert.ok(
      elapsed >= DELAY_MS - 5,
      `Should have delayed between fetches — got ${elapsed.toFixed(1)}ms, want >= ${DELAY_MS - 5}ms`,
    );
  });

  it('validates tierHint values at startup', async () => {
    await assert.rejects(
      () =>
        crawl('https://example.com/', {
          _autoEscalate: mockAutoEscalate(),
          tierHint: { 'example.com': 'invalid-tier' },
          maxPages: 1,
        }).next(),
      /Invalid tier/,
    );
  });

  // M5: auto-tier degradation — when Chromium absent, caps to HTTP tiers only.
  // The Chromium detection in crawl.mjs uses execFileSync which can't be mocked cleanly.
  // This test verifies that _autoEscalate receives a maxTierIdx capped by the crawl logic
  // by tracking what maxTierIdx the engine receives.
  it('passes correct maxTierIdx to autoEscalate', async () => {
    let receivedMaxTierIdx = null;
    const trackingEscalate = async (url, _fetchOpts, engineOpts) => {
      receivedMaxTierIdx = engineOpts.maxTierIdx;
      return '<html><body><p>OK</p></body></html>';
    };
    const gen = crawl('https://example.com/', {
      _autoEscalate: trackingEscalate,
      maxPages: 1,
    });
    await gen.next();
    // On systems without Chromium, maxTierIdx should be 1 (HTTP-only)
    // On systems with Chromium, maxTierIdx should be 3 (all tiers)
    // Either way, the value must be a valid tier index
    assert.ok(
      typeof receivedMaxTierIdx === 'number',
      'maxTierIdx should be passed to autoEscalate',
    );
    assert.ok(
      receivedMaxTierIdx >= 0 && receivedMaxTierIdx <= 3,
      `maxTierIdx should be 0-3, got ${receivedMaxTierIdx}`,
    );
  });
});
