// SPDX-License-Identifier: MIT
/**
 * MCP happy-path tool tests — all 6 tools with valid inputs.
 * Separate file because mock.module() must run before import,
 * and this file's mocks conflict with the error-path tests in mcp.test.mjs.
 *
 * why this file needed repair before any of it could be trusted: it had never
 * executed a single test. Born 2026-07-13 (d98b916) with a hand-written
 * 3-export mock of ssrf.mjs, it died at module load on day one — a transitive
 * importer needed an export the surface did not carry — and reported as
 * "1 test, 1 fail", which reads like one broken test rather than a file that
 * never ran. Six defects accumulated behind that load error, each invisible for
 * the same reason, and each confirmed here by a mutation that turns the file
 * red:
 *   - the import was a sequence expression, not a destructuring (all 32)
 *   - three sibling mocks still had narrow hand-written surfaces, so the
 *     handlers' other destructured imports came back undefined
 *   - the crawl mock stubbed the very normalizeCrawlParams the clamping tests
 *     assert, making them measure the mock instead of the module
 *   - the extract mock returned a `{ title, content }` shape fetchAndExtract
 *     has never produced (it returns `{ fields, meta }`)
 *   - one test asserted two sitemap URLs without ever arranging two
 *   - one asserted an error message the product changed on 2026-08-21
 * The lesson is the file's own: a suite that cannot load cannot fail, and a
 * suite that cannot fail is indistinguishable from a suite that passes.
 */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { PagehaulError } from '../lib/errors.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// Strip content framing delimiters added by MCP server (SEC-049)
const _stripFraming = (text) =>
  text.replace(/^\[BEGIN-[^\]]*\][^\n]*\n?/, '').replace(/\n?--END-[^\n]*--$/, '');

// ─── Mocks (BEFORE dynamic import) ────────────────────────────────────────────

const _mockScrapeUrl = mock.fn(async (url, tier, format) => {
  const content =
    format === 'json'
      ? JSON.stringify({ title: `Hello from ${url}`, tier: tier || 'auto', format })
      : `# Hello from ${url} (${tier}/${format})`;
  return { content, tier: tier || 'auto' };
});

const _mockValidateUrl = mock.fn(async () => true);
// The real fetchAndExtract returns `{ fields, meta }` (extract.mjs:386), not a
// flat `{ title, content }`. The old flat shape was written before that
// contract existed and the assertion below (`result.fields.title`) never ran,
// so the mock and the assertion contradicted each other for the file's whole
// life. `fields` is the extracted data; `meta` carries the url and field count.
const _mockExtractResult = {
  fields: { title: 'Example' },
  meta: { url: 'https://example.com', fieldCount: 1 },
};
const _mockCrawl = mock.fn(async function* () {
  yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
});
const _mockFetchSitemap = mock.fn(async () => []);

let handleRequest = () => {};
// Captured BEFORE the mockLib call below replaces the module. Importing it
// after would read the mock's own derived stub — the module measuring itself
// through a mock it also controls, which is the defect the clamping tests
// below used to have.
const _realNormalizeCrawlParams = (await import('../lib/crawl.mjs')).normalizeCrawlParams;
if (hasMockModule) {
  await mockLib('scrape.mjs', {
    scrapeUrl: _mockScrapeUrl,
  });

  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText, stripUrlCredentials } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    stripUrlCredentials,
    validateUrl: _mockValidateUrl,
    redactUrl: (u) => u,
    ssrfBlockedError: (u) => `URL blocked by SSRF protection — ${u}`,
  });
  // `llmExtract` is imported by the same handler as `fetchAndExtract` (mcp.mjs
  // destructures both from one dynamic import), so a surface carrying only
  // `fetchAndExtract` leaves the sibling `undefined`. The llmPrompt branch is
  // not taken by these tests, so the derived stub is enough — what matters is
  // that the name EXISTS, so the destructuring cannot tear.
  await mockLib('extract.mjs', {
    fetchAndExtract: mock.fn(async () => _mockExtractResult),
  });
  // normalizeCrawlParams is deliberately NOT stubbed. The two clamping tests
  // below assert the REAL clamp (99 -> 10, -100 -> 2/50); a constant-returning
  // stub made them unfalsifiable — they measured the mock, not the module.
  // mockLib's derived stub is async, and this is a sync function, so the real
  // implementation is passed through as an explicit override.
  await mockLib('crawl.mjs', {
    crawl: _mockCrawl,
    normalizeCrawlParams: _realNormalizeCrawlParams,
  });
  // `discoverSitemapUrl` is destructured alongside `fetchSitemap` in the map
  // handler and is called whenever fetchSitemap returns an empty list — which
  // is exactly what _mockFetchSitemap's default does. Without the name, the
  // map tool threw `TypeError: discoverSitemapUrl is not a function`.
  //
  // It is given an explicit implementation, not left as mockLib's derived
  // `() => Promise.resolve(undefined)` stub. The derived stub makes the
  // destructuring safe but leaves the F8 fallback inert — `discovered` is
  // falsy, so the re-fetch never happens and the branch under test is skipped
  // by the very mock meant to enable it. A name that exists is not the same as
  // a behavior that runs.
  await mockLib('robots.mjs', {
    fetchSitemap: _mockFetchSitemap,
    discoverSitemapUrl: mock.fn(async (url) =>
      url === 'https://example.com/sitemap.xml' ? 'https://example.com/discovered.xml' : null,
    ),
  });
  await mockLib('engine.mjs', {
    validateTierHint: (hint) => {
      for (const [domain, tier] of Object.entries(hint)) {
        if (!['ultralight', 'light', 'balanced', 'heavy'].includes(tier)) {
          throw new Error(
            `Invalid tier "${tier}" for domain "${domain}" — valid: ultralight, light, balanced, heavy`,
          );
        }
      }
    },
  });

  {
    // Destructuring, not a sequence expression. `(handleRequest, (TOOLS =
    // await import(...)))` is a comma operator: `handleRequest` is evaluated as
    // a bare reference and discarded, so it kept its `() => {}` initializer and
    // every test JSON.parse'd `undefined`. Invisible for the file's whole life
    // because the module never loaded — see the header note on the mock surface.
    ({ handleRequest } = await import('../lib/mcp.mjs'));
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function _resetMocks() {
  _mockScrapeUrl.mock.resetCalls();
  _mockValidateUrl.mock.resetCalls();
  _mockCrawl.mock.resetCalls();
  _mockFetchSitemap.mock.resetCalls();
  _mockValidateUrl.mock.mockImplementation(async (url) => {
    if (url && /127\.0\.0\.1|localhost|169\.254|0\.0\.0\.0/.test(url)) return false;
    return true;
  });
}

// ─── Scrape tool ──────────────────────────────────────────────────────────────

describe('MCP scrape tool (happy path)', () => {
  it('scrapes a valid URL', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.content[0].text.includes('Hello'));
    assert.equal(_mockScrapeUrl.mock.callCount(), 1);
  });

  it('passes tier and format to scrapeUrl', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'scrape',
        arguments: { url: 'https://example.com', tier: 'heavy', format: 'json' },
      },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.content[0].text.includes('"tier": "heavy"'));
  });

  it('passes selector to scrapeUrl', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'https://example.com', selector: 'article' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.content);
    assert.equal(_mockScrapeUrl.mock.calls[0].arguments[3].selector, 'article');
  });

  it('returns _meta with tier and format', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'https://example.com', format: 'html' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result._meta);
    assert.equal(parsed.result._meta.format, 'html');
  });

  it('returns isError on scrapeUrl failure', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    _mockScrapeUrl.mock.mockImplementation(async () => {
      throw new Error('fetch failed');
    });
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('Error'));
  });
});

// ─── Crawl tool ───────────────────────────────────────────────────────────────

describe('MCP crawl tool (happy path)', () => {
  it('crawls a valid URL', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    const results = JSON.parse(_stripFraming(parsed.result.content[0].text));
    assert.equal(results.length, 1);
    assert.equal(results[0].url, 'https://example.com');
  });

  it('passes maxDepth and maxPages', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'crawl',
        arguments: { url: 'https://example.com', maxDepth: 3, maxPages: 10 },
      },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.content);
  });

  it('clamps negative delay to 1000ms', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    await handleRequest({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'https://example.com', delay: -100 } },
    });
    assert.equal(_mockCrawl.mock.callCount(), 1);
    const opts = _mockCrawl.mock.calls[0].arguments[1];
    assert.equal(opts.delay, 1000);
  });

  it('blocks SSRF URLs', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'http://127.0.0.1/admin' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('blocked by SSRF protection'));
    assert.equal(_mockCrawl.mock.callCount(), 0);
  });
});

// ─── Extract tool ─────────────────────────────────────────────────────────────

describe('MCP extract tool (happy path)', () => {
  it('extracts data from a valid URL', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: { name: 'extract', arguments: { url: 'https://example.com', spec: 'title=h1|text' } },
    });
    const parsed = JSON.parse(res);
    const result = JSON.parse(_stripFraming(parsed.result.content[0].text));
    assert.ok(result.fields);
    assert.equal(result.fields.title, 'Example');
  });

  it('requires spec parameter', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'extract', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    // The message changed in 3f46a0b (2026-08-21) when `preset` and `llmPrompt`
    // became valid spec alternatives; this assertion kept the pre-change wording.
    // It had never run, so nothing caught the drift. Asserting the alternatives
    // by name — not the whole sentence — keeps it honest if the wording is
    // reworded again, while still failing if the guard stops firing.
    const text = parsed.result.content[0].text;
    assert.ok(text.includes('spec'), `expected the missing-spec error to name spec: ${text}`);
    assert.ok(
      text.includes('llmPrompt'),
      `expected the missing-spec error to name llmPrompt as an alternative: ${text}`,
    );
  });

  it('blocks SSRF URLs', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 22,
      method: 'tools/call',
      params: { name: 'extract', arguments: { url: 'http://127.0.0.1/admin', spec: 'x=div' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('blocked by SSRF protection'));
  });
});

// ─── Map tool ─────────────────────────────────────────────────────────────────

describe('MCP map tool (happy path)', () => {
  it('fetches sitemap URLs', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    // The shared default returns [], which would make `urls.length === 2`
    // unreachable. The sibling test below arranges its own sitemap; this one
    // asserted two URLs without ever arranging two URLs.
    _mockFetchSitemap.mock.mockImplementation(async () => [
      'https://example.com/page1',
      'https://example.com/page2',
    ]);
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 30,
      method: 'tools/call',
      params: { name: 'map', arguments: { url: 'https://example.com/sitemap.xml' } },
    });
    const parsed = JSON.parse(res);
    const urls = JSON.parse(_stripFraming(parsed.result.content[0].text));
    assert.equal(urls.length, 2);
    assert.equal(urls[0], 'https://example.com/page1');
  });

  it('filters SSRF-blocked sitemap URLs', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    _mockFetchSitemap.mock.mockImplementation(async () => [
      'https://example.com/ok',
      'http://127.0.0.1/admin',
      'https://example.com/also-ok',
    ]);
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: { name: 'map', arguments: { url: 'https://example.com/sitemap.xml' } },
    });
    const parsed = JSON.parse(res);
    const urls = JSON.parse(_stripFraming(parsed.result.content[0].text));
    assert.equal(urls.length, 2);
    assert.ok(!urls.includes('http://127.0.0.1/admin'));
  });

  it('falls back to discoverSitemapUrl when fetchSitemap returns nothing', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    // The F8 fallback in mcp.mjs: an empty sitemap triggers a robots.txt
    // Sitemap: / /sitemap.xml probe via discoverSitemapUrl, then a re-fetch of
    // the discovered URL. Every other map test here returns a NON-empty list,
    // so the `sitemapUrls.length === 0` branch was never entered — which is
    // why removing `discoverSitemapUrl` from the mocked robots surface left
    // this file at 31/31. Without the branch, the map tool returned [] and the
    // fallback silently stopped existing.
    const _firstCall = _mockFetchSitemap.mock.calls.length;
    _mockFetchSitemap.mock.mockImplementation(async (url) =>
      // First call is the seed, which yields nothing; the discovered URL
      // yields the real list. Keyed on the argument so it mirrors the handler.
      url === 'https://example.com/sitemap.xml'
        ? []
        : ['https://example.com/discovered1', 'https://example.com/discovered2'],
    );
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 33,
      method: 'tools/call',
      params: { name: 'map', arguments: { url: 'https://example.com/sitemap.xml' } },
    });
    const parsed = JSON.parse(res);
    const urls = JSON.parse(_stripFraming(parsed.result.content[0].text));
    assert.deepStrictEqual(
      urls,
      ['https://example.com/discovered1', 'https://example.com/discovered2'],
      'the empty-sitemap fallback did not re-fetch the discovered URL',
    );
    assert.ok(
      _mockFetchSitemap.mock.calls.length > _firstCall + 1,
      'fetchSitemap was not called a second time for the discovered URL',
    );
  });

  it('blocks SSRF seed URL', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 32,
      method: 'tools/call',
      params: { name: 'map', arguments: { url: 'http://127.0.0.1/sitemap.xml' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('blocked by SSRF protection'));
  });
});

// ─── Error code integration ──────────────────────────────────────────────────

describe('MCP error codes', () => {
  it('SSRF errors via _ssrfGuard include error code in response text', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 40,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'http://127.0.0.1/admin' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.startsWith('SSRF_BLOCKED:'));
  });

  it('PagehaulError from scrapeUrl includes error code', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    _mockScrapeUrl.mock.mockImplementation(async () => {
      throw new PagehaulError('FETCH_FAILED', 'connection refused', {
        cause: new Error('ECONNREFUSED'),
      });
    });
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.startsWith('FETCH_FAILED:'));
  });

  it('plain Error from scrapeUrl does not include error code prefix', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    _mockScrapeUrl.mock.mockImplementation(async () => {
      throw new Error('unexpected failure');
    });
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(!parsed.result.content[0].text.includes('_FAILED:'));
    assert.ok(parsed.result.content[0].text.includes('Error:'));
  });
});

// ─── TierHint Validation ─────────────────────────────────────────────────────

describe('MCP crawl tierHint validation', () => {
  it('rejects invalid tier in tierHint', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 50,
      method: 'tools/call',
      params: {
        name: 'crawl',
        arguments: { url: 'https://example.com', tierHint: { 'example.com': 'turbo' } },
      },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('Error:'));
    assert.equal(_mockCrawl.mock.callCount(), 0);
  });

  it('accepts valid tierHint with wildcard', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 51,
      method: 'tools/call',
      params: {
        name: 'crawl',
        arguments: { url: 'https://example.com', tierHint: { '*': 'light' } },
      },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.content);
    assert.equal(_mockCrawl.mock.callCount(), 1);
  });

  it('clamps maxConcurrent to 10', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    await handleRequest({
      jsonrpc: '2.0',
      id: 52,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'https://example.com', maxConcurrent: 99 } },
    });
    const opts = _mockCrawl.mock.calls[0].arguments[1];
    assert.equal(opts.maxConcurrent, 10);
  });

  it('clamps negative depth and maxPages', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    await handleRequest({
      jsonrpc: '2.0',
      id: 53,
      method: 'tools/call',
      params: {
        name: 'crawl',
        arguments: { url: 'https://example.com', maxDepth: -100, maxPages: -100 },
      },
    });
    const opts = _mockCrawl.mock.calls[0].arguments[1];
    assert.equal(opts.maxDepth, 2);
    assert.equal(opts.maxPages, 50);
  });
});

// ─── Extract / Map Error Paths ───────────────────────────────────────────────

describe('MCP extract error path', () => {
  it('returns isError when fetchAndExtract throws', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const extractMock = (await import('../lib/extract.mjs')).fetchAndExtract;
    extractMock.mock.mockImplementation(async () => {
      throw new PagehaulError('EXTRACT_FAILED', 'parse error', { cause: new Error('bad html') });
    });
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 60,
      method: 'tools/call',
      params: { name: 'extract', arguments: { url: 'https://example.com', spec: 'x=div' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('Error'));
    extractMock.mock.resetCalls();
  });
});

describe('MCP map error path', () => {
  it('returns isError when fetchSitemap throws', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    _mockFetchSitemap.mock.mockImplementation(async () => {
      throw new Error('sitemap parse failed');
    });
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 61,
      method: 'tools/call',
      params: { name: 'map', arguments: { url: 'https://example.com/sitemap.xml' } },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.isError);
    assert.ok(parsed.result.content[0].text.includes('Error'));
    _mockFetchSitemap.mock.resetCalls();
  });
});

// ─── Crawl Memory Cap & html Stripping ──────────────────────────────────────

describe('MCP crawl html stripping', () => {
  it('strips html field from crawl results', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 70,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    const results = JSON.parse(_stripFraming(parsed.result.content[0].text));
    assert.equal(results.length, 1);
    assert.equal(results[0].url, 'https://example.com');
    assert.equal(results[0].html, undefined, 'html should be stripped');
  });
});

describe('MCP crawl CRAWL_MAX_RESULTS cap', () => {
  it('breaks after 50 results', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    let callCount = 0;
    _mockCrawl.mock.mockImplementation(async function* () {
      for (let i = 0; i < 60; i++) {
        callCount++;
        yield { url: `https://example.com/page${i}`, html: '<p>x</p>', depth: 0 };
      }
    });
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 71,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'https://example.com', maxPages: 60 } },
    });
    const parsed = JSON.parse(res);
    const results = JSON.parse(_stripFraming(parsed.result.content[0].text));
    assert.equal(results.length, 50);
    assert.ok(callCount >= 50, 'should have yielded at least 50');
  });
});

// ─── RPC Basics ──────────────────────────────────────────────────────────────

describe('MCP RPC basics', () => {
  it('initialize returns server info', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 80, method: 'initialize', params: {} });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.serverInfo.name, 'pagehaul');
    assert.ok(parsed.result.capabilities.tools);
  });

  it('notifications/initialized returns null (no response)', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    assert.equal(res, null);
  });

  it('tools/list returns TOOLS array', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 82, method: 'tools/list' });
    const parsed = JSON.parse(res);
    assert.ok(Array.isArray(parsed.result.tools));
    assert.equal(parsed.result.tools.length, 6);
  });

  it('unknown tool returns error', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 83,
      method: 'tools/call',
      params: { name: 'nonexistent', arguments: {} },
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.error);
    assert.equal(parsed.error.code, -32602);
  });

  it('unknown method returns error', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 84,
      method: 'bogus/method',
      params: {},
    });
    const parsed = JSON.parse(res);
    assert.ok(parsed.error);
    assert.equal(parsed.error.code, -32601);
  });
});
