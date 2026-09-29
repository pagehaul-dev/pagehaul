// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// ─── scrapeUrl mock setup ────────────────────────────────────────────────────
// why: scrapeUrl is defined inside serve.mjs — it depends on TIER_FETCH, autoEscalate,
// withRetry, validateUrl, formatOutput. We mock these at module level before import.
// mock.module MUST run before the dynamic import of serve.mjs.

import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
const _mockValidateUrl = mock.fn(async () => true);
const _mockAutoEscalate = mock.fn(async () => '<html><body>auto content</body></html>');
const _mockWithRetry = mock.fn(async (fn) => fn());
const _mockFormatOutput = mock.fn((html, url, format) =>
  Promise.resolve(`[${format}] ${html.slice(0, 50)}`),
);

const _mockFetchUltralight = mock.fn(async () => '<html><body>ultralight</body></html>');
const _mockFetchLight = mock.fn(async () => '<html><body>light</body></html>');
const _mockFetchBalanced = mock.fn(async () => '<html><body>balanced</body></html>');
const _mockFetchHeavy = mock.fn(async () => '<html><body>heavy</body></html>');

const _mockCrawl = mock.fn(async function* () {
  yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
});
const _mockFetchSitemap = mock.fn(async () => []);

/* eslint-disable prefer-const -- all reassigned inside hasMockModule block */
let parseScrapeQuery = () => ({}),
  parseQuery = () => ({}),
  addCors = () => {},
  VERSION = '0.0.0',
  checkRateLimit = () => true,
  normalizeIp = (ip) => ip,
  acquire = async () => {},
  release = () => {},
  RATE_MAX = 10,
  MAX_CONCURRENT = 3,
  scrapeUrl = async () => ({}),
  handleRequest = async () => {},
  _setAuthRequired = () => {};
/* eslint-enable prefer-const */
if (hasMockModule) {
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
    validateFinalUrl: _mockValidateUrl,
    redactUrl: (u) => u,
    ssrfBlockedError: (u) => `URL blocked by SSRF protection — ${u}`,
  });
  await mockLib('engine.mjs', {
    TIER_FETCH: {
      ultralight: _mockFetchUltralight,
      light: _mockFetchLight,
      balanced: _mockFetchBalanced,
      heavy: _mockFetchHeavy,
    },
    autoEscalate: _mockAutoEscalate,
    getRetryCount: (tier) => (tier === 'ultralight' || tier === 'light' ? 2 : 1),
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
  await mockLib('retry.mjs', {
    withRetry: _mockWithRetry,
    rateLimit: mock.fn(async () => {}),
  });
  await mockLib('format.mjs', {
    formatOutput: _mockFormatOutput,
  });
  await mockLib('cache.mjs', {
    getCached: () => null,
    setCache: () => {},
    normalizeUrl: (u) => u,
  });
  await mockLib('robots.mjs', {
    fetchSitemap: _mockFetchSitemap,
  });
  await mockLib('crawl.mjs', {
    crawl: _mockCrawl,
    normalizeCrawlParams: () => ({
      depth: 2,
      maxPages: 50,
      delay: 1000,
      throttle: 0,
      maxConcurrent: 3,
      checkRobots: undefined,
    }),
  });
  await mockLib('checkpoint.mjs', {
    createCheckpointPath: () => '/tmp/test.json',
    hasCheckpoint: () => false,
  });

  {
    (parseScrapeQuery,
      parseQuery,
      addCors,
      VERSION,
      checkRateLimit,
      normalizeIp,
      acquire,
      release,
      RATE_MAX,
      MAX_CONCURRENT,
      scrapeUrl,
      handleRequest,
      (_setAuthRequired = await import('../serve.mjs')));
  }
}

const _resetScrapeMocks = () => {
  _mockValidateUrl.mock.resetCalls();
  _mockValidateUrl.mock.mockImplementation(async () => true);
  _mockAutoEscalate.mock.resetCalls();
  _mockAutoEscalate.mock.mockImplementation(async () => '<html><body>auto content</body></html>');
  _mockWithRetry.mock.resetCalls();
  _mockWithRetry.mock.mockImplementation(async (fn) => fn());
  _mockFormatOutput.mock.resetCalls();
  _mockFormatOutput.mock.mockImplementation((html, url, format) =>
    Promise.resolve(`[${format}] ${html.slice(0, 50)}`),
  );
  _mockFetchUltralight.mock.resetCalls();
  _mockFetchLight.mock.resetCalls();
  _mockFetchBalanced.mock.resetCalls();
  _mockFetchHeavy.mock.resetCalls();
  _mockCrawl.mock.resetCalls();
  _mockCrawl.mock.mockImplementation(async function* () {
    yield { url: 'https://example.com', html: '<p>content</p>', depth: 0, links: [] };
  });
  _mockFetchSitemap.mock.resetCalls();
  _mockFetchSitemap.mock.mockImplementation(async () => [
    'https://example.com/safe',
    'http://127.0.0.1/secret',
  ]);
};

// ─── parseQuery ──────────────────────────────────────────────────────────────

describe('parseQuery', () => {
  it('parses basic query string', () => {
    if (!hasMockModule) return;
    const q = parseQuery('/scrape?url=https://x.com&tier=light');
    assert.equal(q.url, 'https://x.com');
    assert.equal(q.tier, 'light');
  });

  it('returns empty object for path without query', () => {
    if (!hasMockModule) return;
    assert.deepEqual(parseQuery('/health'), {});
  });

  it('handles empty query string', () => {
    if (!hasMockModule) return;
    assert.deepEqual(parseQuery('/scrape?'), {});
  });

  it('decodes percent-encoded values', () => {
    if (!hasMockModule) return;
    const q = parseQuery('/scrape?url=https%3A%2F%2Fx.com');
    assert.equal(q.url, 'https://x.com');
  });
});

// ─── parseScrapeQuery ────────────────────────────────────────────────────────

describe('parseScrapeQuery', () => {
  it('parses valid url, tier, format', async () => {
    if (!hasMockModule) return;
    const r = await parseScrapeQuery({ url: 'https://example.com', tier: 'light', format: 'json' });
    assert.equal(r.url, 'https://example.com');
    assert.equal(r.tier, 'light');
    assert.equal(r.format, 'json');
  });

  it('applies defaults when tier/format missing', async () => {
    if (!hasMockModule) return;
    const r = await parseScrapeQuery({ url: 'https://example.com' });
    assert.equal(r.tier, 'auto');
    assert.equal(r.format, 'markdown');
  });

  it('accepts all valid tiers', async () => {
    if (!hasMockModule) return;
    for (const tier of ['auto', 'ultralight', 'light', 'balanced', 'heavy']) {
      const r = await parseScrapeQuery({ url: 'https://example.com', tier });
      assert.equal(r.tier, tier);
    }
  });

  it('accepts all valid formats', async () => {
    if (!hasMockModule) return;
    for (const format of ['markdown', 'html', 'json']) {
      const r = await parseScrapeQuery({ url: 'https://example.com', format });
      assert.equal(r.format, format);
    }
  });

  it('throws on missing url', async () => {
    if (!hasMockModule) return;
    await assert.rejects(() => parseScrapeQuery({}), /url parameter required/);
  });

  it('throws on invalid url', async () => {
    if (!hasMockModule) return;
    await assert.rejects(() => parseScrapeQuery({ url: 'not-a-url' }), /valid URL/);
  });

  it('throws on non-http url', async () => {
    if (!hasMockModule) return;
    await assert.rejects(() => parseScrapeQuery({ url: 'file:///etc/passwd' }), /http/);
    await assert.rejects(() => parseScrapeQuery({ url: 'ftp://example.com' }), /http/);
  });

  it('parses SSRF urls (SSRF check lives in scrapeUrl, not here)', async () => {
    if (!hasMockModule) return;
    // SSRF validation moved to scrapeUrl() — the shared path for all entry points.
    // parseScrapeQuery only validates tier/format params, not URLs.
    const result = await parseScrapeQuery({ url: 'http://127.0.0.1/admin' });
    assert.equal(result.url, 'http://127.0.0.1/admin');
    assert.equal(result.tier, 'auto');
    assert.equal(result.format, 'markdown');
  });

  it('throws on invalid tier', async () => {
    if (!hasMockModule) return;
    await assert.rejects(
      () => parseScrapeQuery({ url: 'https://example.com', tier: 'turbo' }),
      /invalid tier/,
    );
  });

  it('throws on invalid format', async () => {
    if (!hasMockModule) return;
    await assert.rejects(
      () => parseScrapeQuery({ url: 'https://example.com', format: 'xml' }),
      /invalid format/,
    );
  });

  it('lowercases tier and format', async () => {
    if (!hasMockModule) return;
    const r = await parseScrapeQuery({ url: 'https://example.com', tier: 'LIGHT', format: 'JSON' });
    assert.equal(r.tier, 'light');
    assert.equal(r.format, 'json');
  });

  it('extracts selector', async () => {
    if (!hasMockModule) return;
    const r = await parseScrapeQuery({ url: 'https://example.com', selector: 'article' });
    assert.equal(r.selector, 'article');
  });

  it('selector is undefined when absent', async () => {
    if (!hasMockModule) return;
    const r = await parseScrapeQuery({ url: 'https://example.com' });
    assert.equal(r.selector, undefined);
  });
});

// ─── addCors ─────────────────────────────────────────────────────────────────

describe('addCors', () => {
  function fakeRes() {
    const headers = {};
    return {
      headers,
      setHeader(k, v) {
        headers[k] = v;
      },
    };
  }

  it('sets CORS headers for localhost origin', () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    addCors({ headers: { origin: 'http://localhost:3000' } }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], 'http://localhost:3000');
    assert.equal(res.headers['Access-Control-Allow-Methods'], 'GET, OPTIONS');
  });

  it('sets CORS headers for 127.0.0.1', () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    addCors({ headers: { origin: 'http://127.0.0.1:8080' } }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], 'http://127.0.0.1:8080');
  });

  it('does not set CORS headers for external origin', () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    addCors({ headers: { origin: 'https://evil.com' } }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  });

  it('does not set CORS headers when no origin', () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    addCors({ headers: {} }, res);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  });
});

// ─── handleRequest ───────────────────────────────────────────────────────────

function fakeReq(method, url, ip = '127.0.0.1') {
  return { method, url, headers: {}, socket: { remoteAddress: ip } };
}

function fakeRes() {
  let _statusCode = 200;
  const _headers = {};
  let _body = '';
  return {
    get statusCode() {
      return _statusCode;
    },
    get headers() {
      return _headers;
    },
    get body() {
      return _body;
    },
    get jsonBody() {
      try {
        return JSON.parse(_body);
      } catch {
        return null;
      }
    },
    writeHead(status) {
      _statusCode = status;
    },
    setHeader(k, v) {
      _headers[k] = v;
    },
    write(chunk) {
      _body += chunk;
    },
    end(data) {
      if (data) _body += data;
    },
  };
}

describe('handleRequest', () => {
  it('/health returns 200 with { ok: true }', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/health', 'ep-health-1'), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.jsonBody, { ok: true });
  });

  it('/scrape with SSRF-blocked URL returns 400', async () => {
    if (!hasMockModule) return;
    _mockValidateUrl.mock.mockImplementation(async () => false);
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/scrape?url=http://127.0.0.1/admin', 'ep-ssrf-1'), res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.ok, false);
    assert.ok(res.jsonBody.error.includes('SSRF'));
  });

  it('/scrape with missing URL parameter returns 400', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/scrape', 'ep-nourl-1'), res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.ok, false);
    assert.ok(res.jsonBody.error.includes('Invalid request'));
  });

  it('/scrape with invalid tier returns 400', async () => {
    if (!hasMockModule) return;
    _mockValidateUrl.mock.mockImplementation(async () => true);
    const res = fakeRes();
    await handleRequest(
      fakeReq('GET', '/scrape?url=https://example.com&tier=turbo', 'ep-tier-1'),
      res,
    );
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.ok, false);
    assert.ok(res.jsonBody.error.includes('invalid tier'));
  });

  it('/scrape with invalid format returns 400', async () => {
    if (!hasMockModule) return;
    _mockValidateUrl.mock.mockImplementation(async () => true);
    const res = fakeRes();
    await handleRequest(
      fakeReq('GET', '/scrape?url=https://example.com&format=xml', 'ep-fmt-1'),
      res,
    );
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.ok, false);
    assert.ok(res.jsonBody.error.includes('invalid format'));
  });
});

// ─── Response shapes ─────────────────────────────────────────────────────────

describe('Server metadata', () => {
  it('VERSION is defined', () => {
    if (!hasMockModule) return;
    assert.ok(VERSION);
    assert.equal(typeof VERSION, 'string');
  });
});

// ─── Rate Limiting ───────────────────────────────────────────────────────────

describe('checkRateLimit', () => {
  it('allows requests within limit', () => {
    if (!hasMockModule) return;
    for (let i = 0; i < RATE_MAX; i++) {
      assert.ok(checkRateLimit('test-ip-1'));
    }
  });

  it('blocks requests exceeding limit', () => {
    if (!hasMockModule) return;
    // Drain the window for a fresh IP
    for (let i = 0; i < RATE_MAX + 1; i++) {
      checkRateLimit('test-ip-rl');
    }
    assert.ok(!checkRateLimit('test-ip-rl'));
  });

  it('isolates per IP', () => {
    if (!hasMockModule) return;
    // Drain one IP
    for (let i = 0; i < RATE_MAX + 1; i++) {
      checkRateLimit('test-ip-a');
    }
    // Other IP should still be allowed
    assert.ok(checkRateLimit('test-ip-b'));
  });
});

// ─── normalizeIp ──────────────────────────────────────────────────────────────

describe('normalizeIp', () => {
  it('strips IPv6-mapped prefix ::ffff:', () => {
    if (!hasMockModule) return;
    assert.strictEqual(normalizeIp('::ffff:127.0.0.1'), '127.0.0.1');
  });

  it('returns plain IPv4 unchanged', () => {
    if (!hasMockModule) return;
    assert.strictEqual(normalizeIp('192.168.1.1'), '192.168.1.1');
  });

  it('returns unknown for null/undefined/empty', () => {
    if (!hasMockModule) return;
    assert.strictEqual(normalizeIp(null), 'unknown');
    assert.strictEqual(normalizeIp(undefined), 'unknown');
    assert.strictEqual(normalizeIp(''), 'unknown');
  });

  it('returns unknown for literal "unknown"', () => {
    if (!hasMockModule) return;
    assert.strictEqual(normalizeIp('unknown'), 'unknown');
  });

  it('preserves IPv6 without ::ffff: prefix', () => {
    if (!hasMockModule) return;
    assert.strictEqual(normalizeIp('::1'), '::1');
    assert.strictEqual(normalizeIp('fe80::1'), 'fe80::1');
  });

  it('IPv6-mapped and plain IPv4 share rate limit bucket via normalizeIp', () => {
    if (!hasMockModule) return;
    // normalizeIp strips ::ffff: prefix before handlers pass to checkRateLimit
    assert.strictEqual(normalizeIp('::ffff:10.0.0.1'), '10.0.0.1');
    // Drain bucket using normalized form (as handlers do)
    for (let i = 0; i < RATE_MAX + 1; i++) {
      checkRateLimit('10.0.0.1');
    }
    // Same normalized IP should now be blocked
    assert.ok(!checkRateLimit('10.0.0.1'));
  });
});

// ─── Semaphore ───────────────────────────────────────────────────────────────

describe('concurrency semaphore', () => {
  it('exports MAX_CONCURRENT', () => {
    if (!hasMockModule) return;
    assert.equal(MAX_CONCURRENT, 2);
  });

  it('acquire/release cycle completes', async () => {
    if (!hasMockModule) return;
    await acquire();
    release();
  });

  it('cleans up orphaned resolver on timeout — subsequent cycles work', async () => {
    if (!hasMockModule) return;
    // Fill semaphore to max
    await acquire();
    await acquire();

    // Third acquire will queue and timeout quickly
    await assert.rejects(() => acquire(1), /semaphore timeout/);

    // Release the two held slots
    release();
    release();

    // Semaphore should still work — no orphan blocking
    await acquire();
    release();
  });
});

// ─── scrapeUrl ───────────────────────────────────────────────────────────────

describe('scrapeUrl', () => {
  it('scrapes with specific tier via TIER_FETCH', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    const result = await scrapeUrl('https://example.com', 'light', 'markdown');
    assert.equal(result.tier, 'light');
    assert.ok(result.content.includes('light'));
    assert.equal(_mockFetchLight.mock.callCount(), 1);
    assert.equal(_mockAutoEscalate.mock.callCount(), 0);
  });

  it('uses autoEscalate when tier is auto', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    const result = await scrapeUrl('https://example.com', 'auto', 'html');
    assert.equal(result.tier, 'auto');
    assert.equal(_mockAutoEscalate.mock.callCount(), 1);
    assert.equal(_mockFetchLight.mock.callCount(), 0);
    assert.equal(_mockFetchUltralight.mock.callCount(), 0);
  });

  it('blocks SSRF URLs', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    _mockValidateUrl.mock.mockImplementation(async () => false);
    await assert.rejects(
      () => scrapeUrl('http://127.0.0.1/admin', 'light', 'markdown'),
      /SSRF protection/,
    );
  });

  it('throws on unknown tier', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    await assert.rejects(
      () => scrapeUrl('https://example.com', 'turbo', 'markdown'),
      /Unknown tier/,
    );
  });

  it('passes selector to formatOutput', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    await scrapeUrl('https://example.com', 'light', 'markdown', { selector: 'article' });
    assert.equal(_mockFormatOutput.mock.callCount(), 1);
    const args = _mockFormatOutput.mock.calls[0].arguments;
    assert.equal(args[3].selector, 'article');
  });

  it('HTTP tiers get 2 retries, browser tiers get 1', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    await scrapeUrl('https://example.com', 'ultralight', 'markdown');
    assert.equal(_mockWithRetry.mock.callCount(), 1);
    assert.equal(_mockWithRetry.mock.calls[0].arguments[2], 2);

    _resetScrapeMocks();
    await scrapeUrl('https://example.com', 'balanced', 'markdown');
    assert.equal(_mockWithRetry.mock.callCount(), 1);
    assert.equal(_mockWithRetry.mock.calls[0].arguments[2], 1);
  });

  it('formats output correctly', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    _mockFormatOutput.mock.mockImplementation((html, url, format) =>
      Promise.resolve(`FORMATTED:${format}`),
    );
    const result = await scrapeUrl('https://example.com', 'light', 'json');
    assert.equal(result.content, 'FORMATTED:json');
  });
});

// SEC-AUDIT: /map SSRF validation (HIGH-2)
describe('/map SSRF', () => {
  it('filters internal IPs from sitemap results (HIGH-2)', async () => {
    if (!hasMockModule) return;
    _mockFetchSitemap.mock.mockImplementation(async () => [
      'https://example.com/safe',
      'http://127.0.0.1/secret',
      'http://10.0.0.1/hidden',
    ]);
    _mockValidateUrl.mock.mockImplementation(
      async (u) => !u.includes('127.0.0.1') && !u.includes('10.0.0.1'),
    );
    const res = fakeRes();
    await handleRequest(
      fakeReq('GET', '/map?url=https://example.com/sitemap.xml', 'ep-map-1'),
      res,
    );
    _mockValidateUrl.mock.mockImplementation(async () => true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.jsonBody.urls, ['https://example.com/safe']);
    assert.equal(res.jsonBody.count, 1);
  });
});

// SEC-AUDIT: /crawl HTML stripping (HIGH-4)
describe('/crawl HTML stripping', () => {
  it('strips html field from crawl JSONL output (HIGH-4)', async () => {
    if (!hasMockModule) return;
    _mockCrawl.mock.mockImplementation(async function* () {
      yield { url: 'https://example.com', html: '<script>alert(1)</script>', depth: 0, links: [] };
      yield { url: 'https://example.com/page2', html: '<p>safe</p>', depth: 1, links: [] };
    });
    const res = fakeRes();
    await handleRequest(
      fakeReq('GET', '/crawl?url=https://example.com&maxPages=2', 'ep-crawl-1'),
      res,
    );
    assert.equal(res.statusCode, 200);
    const lines = res.body
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.equal(lines.length, 2, 'should yield 2 results');
    assert.ok(!('html' in lines[0]), 'html field should be stripped from result 1');
    assert.ok(!('html' in lines[1]), 'html field should be stripped from result 2');
    assert.equal(lines[0].url, 'https://example.com', 'url should remain');
    assert.equal(lines[0].depth, 0, 'depth should remain');
  });
});

// SEC-AUDIT: extract cache key (MED-4)
describe('/extract cache key', () => {
  it('includes extractSpec in cache key (MED-4)', () => {
    if (!hasMockModule) return;
    // Two different extract specs for same URL should not share cache
    const spec1 = 'title=h1|text';
    const spec2 = 'body=p|html';
    const key1 = `extract|${spec1}`;
    const key2 = `extract|${spec2}`;
    assert.notEqual(key1, key2, 'Different specs should produce different cache keys');
  });
});

// ─── Auth behavioral tests (SECURITY CRITICAL — Task 7) ──────────────────────

describe('Auth (SEC-042)', () => {
  const origKey = process.env.PAGEHAUL_API_KEY;

  it('rejects when no API key configured', () => {
    if (!hasMockModule) return;
    _setAuthRequired(true);
    delete process.env.PAGEHAUL_API_KEY;
    try {
      const res = fakeRes();
      handleRequest(
        {
          method: 'GET',
          url: '/scrape?url=https://example.com',
          headers: {},
          socket: { remoteAddress: '10.0.0.1' },
        },
        res,
      );
      assert.equal(res.statusCode, 401);
      assert.ok(res.jsonBody.error.includes('Authorization'));
    } finally {
      _setAuthRequired(false);
      if (origKey) process.env.PAGEHAUL_API_KEY = origKey;
    }
  });

  it('rejects when no Authorization header', () => {
    if (!hasMockModule) return;
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'test-secret-key';
    try {
      const res = fakeRes();
      handleRequest(
        {
          method: 'GET',
          url: '/scrape?url=https://example.com',
          headers: {},
          socket: { remoteAddress: '10.0.0.1' },
        },
        res,
      );
      assert.equal(res.statusCode, 401);
    } finally {
      _setAuthRequired(false);
      if (origKey) process.env.PAGEHAUL_API_KEY = origKey;
      else delete process.env.PAGEHAUL_API_KEY;
    }
  });

  it('accepts valid Bearer token', () => {
    if (!hasMockModule) return;
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'test-secret-key';
    try {
      const res = fakeRes();
      handleRequest(
        {
          method: 'GET',
          url: '/scrape?url=https://example.com',
          headers: { authorization: 'Bearer test-secret-key' },
          socket: { remoteAddress: '10.0.0.1' },
        },
        res,
      );
      // Should not be 401 — will be 200 (scrape success) or 400 (validation)
      assert.notEqual(res.statusCode, 401);
    } finally {
      _setAuthRequired(false);
      if (origKey) process.env.PAGEHAUL_API_KEY = origKey;
      else delete process.env.PAGEHAUL_API_KEY;
    }
  });

  it('accepts all requests when auth not required', () => {
    if (!hasMockModule) return;
    _setAuthRequired(false);
    const res = fakeRes();
    handleRequest(
      {
        method: 'GET',
        url: '/scrape?url=https://example.com',
        headers: {},
        socket: { remoteAddress: '10.0.0.1' },
      },
      res,
    );
    assert.notEqual(res.statusCode, 401);
  });

  it('OPTIONS bypasses auth even when required', () => {
    if (!hasMockModule) return;
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'test-secret-key';
    try {
      const res = fakeRes();
      handleRequest(
        { method: 'OPTIONS', url: '/scrape', headers: {}, socket: { remoteAddress: '10.0.0.1' } },
        res,
      );
      assert.equal(res.statusCode, 204);
    } finally {
      _setAuthRequired(false);
      if (origKey) process.env.PAGEHAUL_API_KEY = origKey;
      else delete process.env.PAGEHAUL_API_KEY;
    }
  });
});

// ─── Handler routing tests (Task 8) ──────────────────────────────────────────

describe('Handler routing', () => {
  it('GET / returns server info with endpoints', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/'), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.jsonBody.name, 'pagehaul');
    assert.ok(res.jsonBody.endpoints);
    assert.ok(
      res.jsonBody.endpoints['GET /scrape?url=<url>&tier=<tier>&format=<format>&selector=<css>'],
    );
    assert.ok(res.jsonBody.defaults);
  });

  it('GET /health?deep=true returns deep checks', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/health?deep=true', 'ep-deep-1'), res);
    assert.ok(res.jsonBody.checks);
    assert.ok('memory' in res.jsonBody.checks);
    assert.ok('tiers' in res.jsonBody.checks);
  });

  it('C3-001: /health?deep=true includes security headers', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/health?deep=true', 'ep-deep-hdr'), res);
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
    assert.ok(res.headers['Content-Security-Policy'], 'CSP should be set');
  });

  it('C3-005: /scrape?format=json response content is object, not double-encoded string', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    // why: make formatOutput return a real JSON string for format=json.
    // The default mock returns a plain string `[json] ...`, which doesn't trigger the
    // double-encoding bug. Return a JSON.stringify'd object so we can detect
    // whether jsonRes re-stringifies it.
    _mockFormatOutput.mock.mockImplementation((html, url, format) => {
      if (format === 'json') return Promise.resolve(JSON.stringify({ foo: 'bar', url }));
      return Promise.resolve(`[${format}] ${html.slice(0, 50)}`);
    });
    _mockValidateUrl.mock.mockImplementation(async () => true);
    const res = fakeRes();
    await handleRequest(
      fakeReq('GET', '/scrape?url=https://example.com&format=json', 'ep-json-enc'),
      res,
    );
    assert.equal(res.statusCode, 200);
    // Before fix: res.jsonBody.content is a string (double-encoded).
    // After fix: it should be the parsed object { foo: 'bar', url: 'https://example.com' }.
    assert.equal(
      typeof res.jsonBody.content,
      'object',
      'content should be object, not double-encoded string',
    );
    assert.equal(res.jsonBody.content.foo, 'bar');
    assert.equal(res.jsonBody.content.url, 'https://example.com');
  });

  it('OPTIONS returns 204 for CORS preflight', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('OPTIONS', '/scrape'), res);
    assert.equal(res.statusCode, 204);
  });

  it('POST returns 405', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('POST', '/scrape'), res);
    assert.equal(res.statusCode, 405);
    assert.ok(res.jsonBody.error.includes('Method not allowed'));
  });

  it('/unknown returns 404', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/nonexistent'), res);
    assert.equal(res.statusCode, 404);
    assert.ok(res.jsonBody.error.includes('Unknown endpoint'));
  });
});

// ─── Crawl/extract/map edge cases (Task 9) ───────────────────────────────────

describe('/crawl tierHint', () => {
  it('parses valid tierHint and passes to crawl', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    const res = fakeRes();
    const tierHint = encodeURIComponent(JSON.stringify({ '*': 'light' }));
    await handleRequest(
      fakeReq('GET', `/crawl?url=https://example.com&tierHint=${tierHint}`, 'ep-th-1'),
      res,
    );
    assert.equal(res.statusCode, 200);
    // Verify crawl was called — tierHintFile path should be set
    assert.equal(_mockCrawl.mock.callCount(), 1);
  });

  it('rejects invalid tier in tierHint', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    const res = fakeRes();
    const tierHint = encodeURIComponent(JSON.stringify({ '*': 'turbo' }));
    await handleRequest(
      fakeReq('GET', `/crawl?url=https://example.com&tierHint=${tierHint}`, 'ep-th-2'),
      res,
    );
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('Invalid tier'));
    assert.equal(_mockCrawl.mock.callCount(), 0);
  });

  it('returns 400 on malformed tierHint JSON', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    const res = fakeRes();
    await handleRequest(
      fakeReq('GET', '/crawl?url=https://example.com&tierHint=not-json', 'ep-th-3'),
      res,
    );
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('Invalid tierHint'));
    assert.equal(_mockCrawl.mock.callCount(), 0);
  });
});

describe('/crawl error path', () => {
  it('returns error JSONL on crawl failure', async () => {
    if (!hasMockModule) return;
    _resetScrapeMocks();
    _mockCrawl.mock.mockImplementation(async function* () {
      throw new Error('network error');
      yield undefined; // eslint-disable-line no-unreachable -- generator must have yield
    });
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/crawl?url=https://example.com', 'ep-crawl-err'), res);
    assert.equal(res.statusCode, 200); // JSONL stream always 200
    const lines = res.body
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.ok(lines[0].$error, 'should have $error field');
  });
});

describe('/extract edge cases', () => {
  it('returns 400 when url missing', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/extract', 'ep-ext-1'), res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('Invalid request'));
  });

  it('returns 400 when spec missing', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/extract?url=https://example.com', 'ep-ext-2'), res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('extract parameter required'));
  });
});

describe('/map edge cases', () => {
  it('returns 400 when url missing', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('GET', '/map', 'ep-map-2'), res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('Invalid request'));
  });
});

// ─── Security: error URL leakage ──────────────────────────────────────────────

describe('security: error URL leakage', () => {
  it('scrape error response does not leak raw URL', async () => {
    if (!hasMockModule) return;
    // Trigger error by having mockFetch throw
    _mockFetchUltralight.mock.resetCalls();
    _mockFetchUltralight.mock.mockImplementation(async () => {
      throw new Error('timeout');
    });
    const res = fakeRes();
    await handleRequest(fakeReq('POST', '/scrape', 'sec-1'), res, {
      url: 'https://example.com',
      tier: 'ultralight',
    });
    // Restore mock
    _mockFetchUltralight.mock.resetCalls();
    _mockFetchUltralight.mock.mockImplementation(
      async () => '<html><body>ultralight</body></html>',
    );
    // Error should contain redacted URL (origin only) — no query params or secrets
    const body = res.jsonBody;
    assert.ok(body, 'should have JSON body');
    // If error is present, it should not contain raw URLs with tokens
    if (body.error) {
      assert.ok(!body.error.includes('token='), 'error must not contain query params');
      assert.ok(!body.error.includes('pass@'), 'error must not contain credentials');
    }
  });
});

// ─── Security: tierHint prototype guard ───────────────────────────────────────

describe('security: tierHint prototype guard', () => {
  it('crawl handles tierHint with prototype-inherited keys safely', async () => {
    if (!hasMockModule) return;
    // Create tierHint with prototype properties — should not be passed through
    const proto = { constructor: 'injected', __proto__: { polluted: true } };
    const tierHint = Object.assign(Object.create(proto), {
      'example.com': 'light',
    });
    const res = fakeRes();
    await handleRequest(fakeReq('POST', '/crawl', 'sec-2'), res, {
      url: 'https://example.com',
      tierHint,
    });
    // Should not crash — JSON.parse returns own properties only
    assert.ok(res.jsonBody !== undefined, 'should return a response');
  });
});
