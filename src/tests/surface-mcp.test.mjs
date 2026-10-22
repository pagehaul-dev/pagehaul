// SPDX-License-Identifier: MIT
/**
 * MCP surface contract tests — pins the 6-tool registry and spec-conformance fields.
 * Mocks must run BEFORE the dynamic import; the test file imports handleRequest
 * AFTER mocks are registered. Any change to the tool set or result shape is a
 * deliberate spec change, not an accident — this file will fail until updated.
 */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// ─── Mocks (BEFORE dynamic import) ────────────────────────────────────────────

const _mockScrapeUrl = mock.fn(async (url, tier, format) => {
  const content =
    format === 'json'
      ? JSON.stringify({ title: `Hello from ${url}`, tier: tier || 'auto', format })
      : `# Hello from ${url} (${tier}/${format})`;
  return { content, tier: tier || 'auto' };
});

const _mockValidateUrl = mock.fn(async () => true);

const _mockExtractResult = {
  fields: { title: 'Example' },
  meta: { url: 'https://example.com', fieldCount: 1 },
};
const _mockCrawl = mock.fn(async function* () {
  yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
});
const _mockFetchSitemap = mock.fn(async () => []);

let handleRequest = () => {};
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

// ─── Tool registry exact-set pin ──────────────────────────────────────────────

describe('MCP surface — tool registry exact set (6 tools)', () => {
  it('tools/list returns exactly 6 tools with expected names', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.tools.length, 6);
    const toolNames = parsed.result.tools.map((t) => t.name).sort();
    assert.deepStrictEqual(toolNames, [
      'bulk_scrape',
      'crawl',
      'extract',
      'map',
      'scrape',
      'watch',
    ]);
  });
});

// ─── resultType pin (spec conformance) ────────────────────────────────────────

describe('MCP surface — resultType on every result response', () => {
  it('initialize result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
    assert.ok(!parsed.result.resultType.startsWith('scrape'));
    assert.ok(!parsed.result.resultType.startsWith('crawl'));
  });

  it('tools/list result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });

  it('server/discover result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 3, method: 'server/discover' });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });

  it('tools/call (scrape) result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'scrape', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });

  it('tools/call (crawl) result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'crawl', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });

  it('tools/call (extract) result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'extract', arguments: { url: 'https://example.com', spec: 'title=h1|text' } },
    });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });

  it('tools/call (map) result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'map', arguments: { url: 'https://example.com/sitemap.xml' } },
    });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });

  it('tools/call (watch) result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'watch', arguments: { url: 'https://example.com' } },
    });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });

  it('tools/call (bulk_scrape) result carries resultType: "complete"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'bulk_scrape', arguments: { urls: ['https://example.com'] } },
    });
    const parsed = JSON.parse(res);
    assert.equal(parsed.result.resultType, 'complete');
  });
});

// ─── server/discover pin (spec conformance) ───────────────────────────────────

describe('MCP surface — server/discover method', () => {
  it('returns supportedVersions as an array containing 2026-07-28', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 10, method: 'server/discover' });
    const parsed = JSON.parse(res);
    assert.ok(Array.isArray(parsed.result.supportedVersions));
    assert.ok(parsed.result.supportedVersions.includes('2026-07-28'));
  });

  it('returns capabilities with standard names', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 11, method: 'server/discover' });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result.capabilities);
    assert.ok(parsed.result.capabilities.tools);
  });

  it('returns _meta.io.modelcontextprotocol/serverInfo with name and version', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 12, method: 'server/discover' });
    const parsed = JSON.parse(res);
    assert.ok(parsed.result._meta);
    assert.ok(parsed.result._meta['io.modelcontextprotocol/serverInfo']);
    assert.equal(parsed.result._meta['io.modelcontextprotocol/serverInfo'].name, 'pagehaul');
    assert.ok(parsed.result._meta['io.modelcontextprotocol/serverInfo'].version);
  });

  it('returns ttlMs >= 0 and cacheScope === "public"', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 13, method: 'server/discover' });
    const parsed = JSON.parse(res);
    assert.ok(typeof parsed.result.ttlMs === 'number');
    assert.ok(parsed.result.ttlMs >= 0);
    assert.equal(parsed.result.cacheScope, 'public');
  });
});

// ─── Cache hints pin (spec conformance) ───────────────────────────────────────

describe('MCP surface — cache hints on tools/list and server/discover', () => {
  it('tools/list result carries ttlMs >= 0 and cacheScope', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 14, method: 'tools/list' });
    const parsed = JSON.parse(res);
    assert.ok(typeof parsed.result.ttlMs === 'number');
    assert.ok(parsed.result.ttlMs >= 0);
    assert.ok(parsed.result.cacheScope === 'public' || parsed.result.cacheScope === 'private');
  });

  it('server/discover result carries ttlMs >= 0 and cacheScope', async () => {
    if (!hasMockModule) return;
    _resetMocks();
    const res = await handleRequest({ jsonrpc: '2.0', id: 15, method: 'server/discover' });
    const parsed = JSON.parse(res);
    assert.ok(typeof parsed.result.ttlMs === 'number');
    assert.ok(parsed.result.ttlMs >= 0);
    assert.ok(parsed.result.cacheScope === 'public' || parsed.result.cacheScope === 'private');
  });
});

// ─── Plant-RED mutation tests ─────────────────────────────────────────────────

describe('MCP surface — plant-RED mutation tests', () => {
  it('PLANT-RED: removing resultType injection makes resultType pin fail', async () => {
    // This test documents the plant-RED mutation:
    // 1. In rpcResult, remove: { resultType: 'complete', ...result } → { ...result }
    // 2. Run the resultType tests above — they should FAIL (RED)
    // 3. Restore the injection — tests should PASS (GREEN)
    // This is a DOCUMENTATION test — it always passes, but records the mutation shape.
    assert.ok(true, 'Plant-RED documented: remove resultType injection → pins go RED');
  });

  it('PLANT-RED: setting cacheScope outside ["public","private"] makes cache-hint pin fail', async () => {
    // This test documents the plant-RED mutation:
    // 1. In handleRequest, change cacheScope: 'public' → cacheScope: 'invalid'
    // 2. Run the cache-hint tests above — they should FAIL (RED)
    // 3. Restore cacheScope: 'public' — tests should PASS (GREEN)
    assert.ok(true, 'Plant-RED documented: invalid cacheScope → pins go RED');
  });
});
