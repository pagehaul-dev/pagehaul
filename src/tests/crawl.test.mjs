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

const MAX_PAGE_HTML = `<html><body><h1>Page</h1><a href="/loop">Loop back</a></body></html>`;

const EMPTY_PAGE = `<html><body><h1>No links</h1></body></html>`;

// ponytail: mock fetch factory — avoids network calls in unit tests
function mockFetch(pageMap = {}) {
  return async (url) => {
    const path = new URL(url).pathname.replace(/\/$/, '') || '/';
    // ponytail: match by prefix — /page-a matches /page-a, /page-a/anything
    for (const [key, html] of Object.entries(pageMap)) {
      if (path === key || path.startsWith(key + '/') || path.startsWith(key + '#')) {
        return typeof html === 'function' ? await html(url) : html;
      }
    }
    // Fall back to default pages
    const defaults = {
      '/page-a': PAGE_A,
      '/page-b': PAGE_B,
      '/page-c': PAGE_C,
    };
    for (const [key, html] of Object.entries(defaults)) {
      if (path === key || path.startsWith(key + '/') || path.startsWith(key + '#')) return html;
    }
    // Default root — always available
    return pageMap['/'] || EMPTY_PAGE;
  };
}

// ─── BFS crawl basic flow ────────────────────────────────────────────────────

describe('crawl BFS engine', () => {
  it('crawls seed URL and yields basic result shape', async () => {
    const gen = crawl('https://example.com/page-a', {
      _fetchLight: mockFetch({ '/page-a': PAGE_A }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_A }),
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
      _fetchLight: mockFetch({ '/page-a': PAGE_A, '/page-b': PAGE_B }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_A, '/page-b': PAGE_B }),
      maxPages: 2,
      delay: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 2);
    assert.equal(results[0].depth, 0);
    assert.equal(results[1].depth, 1);
    // page-b should have been discovered and crawled
    const pageB = results.find((r) => r.url.includes('page-b'));
    assert.ok(pageB, 'Page B should be crawled');
  });

  it('stops at maxPages limit', async () => {
    const gen = crawl('https://example.com/', {
      _fetchLight: mockFetch(),
      _fetchUltraLight: mockFetch(),
      maxPages: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    assert.equal(results.length, 1);
  });

  it('stops at maxDepth limit', async () => {
    const gen = crawl('https://example.com/page-a', {
      _fetchLight: mockFetch({ '/page-a': PAGE_A, '/page-b': PAGE_B, '/page-c': PAGE_C }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_A, '/page-b': PAGE_B, '/page-c': PAGE_C }),
      maxDepth: 1,
      maxPages: 10,
      delay: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    // With maxDepth=1, should only crawl depth 0 and 1 (seed + immediate children)
    for (const r of results) {
      assert.ok(r.depth <= 1, `Depth ${r.depth} exceeds maxDepth 1`);
    }
  });

  it('deduplicates URLs across pages', async () => {
    let fetchCount = 0;
    const fetchFn = async (url) => {
      fetchCount++;
      return PAGE_B; // All pages link back to page-a
    };
    const gen = crawl('https://example.com/page-a', {
      _fetchLight: mockFetch({ '/page-a': PAGE_B }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_B }),
      maxPages: 10,
      delay: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    // Should not visit page-a twice despite it being linked from page-b
    const unique = new Set(results.map((r) => r.url));
    assert.equal(unique.size, results.length);
  });

  it('filters external domains when sameDomain is true', async () => {
    // PAGE_A has link to external.com — should be filtered
    const gen = crawl('https://example.com/page-a', {
      _fetchLight: mockFetch({ '/page-a': PAGE_A }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_A }),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    // Only same-domain links should be in the links array
    for (const link of result.links) {
      assert.ok(new URL(link).hostname === 'example.com', `External link found: ${link}`);
    }
    assert.ok(result.links.some((l) => l.includes('/page-b')), 'Same-domain link should be present');
    assert.ok(result.links.every((l) => l.startsWith('http')), 'All links should be HTTP(S)');
  });

  it('includes external domains when sameDomain is false', async () => {
    const gen = crawl('https://example.com/page-a', {
      _fetchLight: mockFetch({ '/page-a': PAGE_A }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_A }),
      maxPages: 1,
      sameDomain: false,
    });
    const result = (await gen.next()).value;
    assert.ok(result.links.some((l) => l.includes('external.com')), 'External link should be present');
  });

  it('resolves relative URLs', async () => {
    const gen = crawl('https://example.com/page-a', {
      _fetchLight: mockFetch({ '/page-a': PAGE_A }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_A }),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    // /page-b should be resolved to https://example.com/page-b
    assert.ok(result.links.some((l) => l === 'https://example.com/page-b'), 'Relative URL should be resolved');
  });

  it('yields empty links array for page with no links', async () => {
    const gen = crawl('https://example.com/', {
      _fetchLight: mockFetch(),
      _fetchUltraLight: mockFetch(),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    assert.deepEqual(result.links, []);
  });

  it('survives fetch failure gracefully (fallback to ultralight)', async () => {
    const gen = crawl('https://example.com/', {
      _fetchLight: async () => { throw new Error('Light always fails'); },
      _fetchUltraLight: mockFetch(),
      maxPages: 1,
    });
    const results = [];
    for await (const r of gen) results.push(r);
    // Despite light failing, ultralight fallback should succeed
    assert.equal(results.length, 1, 'Should still yield result after fetch fallback');
    assert.equal(results[0].url, 'https://example.com/');
  });

  it('handles SSRF-filtered links gracefully (they are skipped, not errored)', async () => {
    const htmlWithBlocked = `<html><body>
      <h1>Test</h1>
      <a href="https://127.0.0.1/secret">SSRF target</a>
      <a href="https://example.com/safe">Safe link</a>
    </body></html>`;
    const gen = crawl('https://example.com/', {
      _fetchLight: mockFetch({ '/': htmlWithBlocked }),
      _fetchUltraLight: mockFetch({ '/': htmlWithBlocked }),
      maxPages: 1,
    });
    const result = (await gen.next()).value;
    assert.ok(result.links.some((l) => l.includes('example.com/safe')), 'Safe links should be present');
    assert.ok(!result.links.some(l => l.includes('127.0.0.1')), 'SSRF link should be filtered from output');
  });

  it('throws on SSRF-blocked seed URL', async () => {
    await assert.rejects(
      () => crawl('http://127.0.0.1/secret', { maxPages: 1 }).next(),
      /SSRF protection/,
    );
  });

  it('delays between requests with custom delay', async () => {
    const start = Date.now();
    const gen = crawl('https://example.com/page-a', {
      _fetchLight: mockFetch({ '/page-a': PAGE_A, '/page-b': PAGE_B }),
      _fetchUltraLight: mockFetch({ '/page-a': PAGE_A, '/page-b': PAGE_B }),
      maxPages: 2,
      delay: 50,
    });
    for await (const _ of gen) { /* consume all */ }
    const elapsed = Date.now() - start;
    assert.ok(elapsed >= 50, 'Should have delayed between fetches');
  });
});
