// SPDX-License-Identifier: MIT
// Direct tests for serve-handlers.mjs — covers handler code paths not reached
// through the serve.mjs routing layer (scrape happy path, extract, map, crawl
// semaphore, domain rate limiting, in-flight dedup).

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// ─── Mock setup ─────────────────────────────────────────────────────────────
// why: mock leaf modules BEFORE importing serve-handlers.mjs — keeps real
// module-internal logic (parseQuery, _checkDomainRate, parseScrapeQuery).

const mockValidateUrl = mock.fn(async () => true);
const mockScrapeUrl = mock.fn(async () => ({
  content: 'scraped content',
  tier: 'light',
  waf: null,
}));
const mockCrawl = mock.fn(async function* () {
  yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
});
const mockFetchAndExtract = mock.fn(async () => ({ title: 'extracted', links: [] }));
const mockFetchSitemap = mock.fn(async () => [
  'https://example.com/safe',
  'http://127.0.0.1/secret',
]);
const mockRecordScrape = mock.fn(() => {});
// normalizeUrl is the scrape dedup key's base (serve-handlers.mjs:251). getCached
// and setCache are deliberately absent: caching lives in fetchAndExtract, which
// this suite mocks, so a mocked cache here could only ever have produced a green
// asserting nothing. The real caller is pinned in extract-cache-caller.test.mjs.
const mockNormalizeUrl = mock.fn((u) => u);

let handleScrape, handleExtract, handleMap, handleCrawl, parseScrapeQuery, _resetDomainRate;

if (hasMockModule) {
  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl: mockValidateUrl,
    validateFinalUrl: mockValidateUrl,
    redactUrl: (u) => u,
    ssrfBlockedError: (u) => `blocked: ${u}`,
    validatePath: (p) => p,
    stripUrlCredentials: (u) => u,
    stripBidiChars: (s) => s,
  });
  await mockLib('tier-decision.mjs', {
    validateTierHint: (h) => {
      for (const [k, v] of Object.entries(h)) {
        if (!['ultralight', 'light', 'balanced', 'heavy'].includes(v)) {
          throw new Error(`Invalid tier "${v}" for "${k}"`);
        }
      }
    },
  });
  await mockLib('scrape.mjs', {
    scrapeUrl: mockScrapeUrl,
  });
  await mockLib('crawl.mjs', {
    crawl: mockCrawl,
    normalizeCrawlParams: () => ({
      depth: 2,
      maxPages: 50,
      delay: 1000,
      throttle: 0,
      maxConcurrent: 3,
      checkRobots: undefined,
    }),
  });
  await mockLib('extract.mjs', {
    fetchAndExtract: mockFetchAndExtract,
  });
  await mockLib('robots.mjs', {
    fetchSitemap: mockFetchSitemap,
  });
  await mockLib('cache.mjs', {
    normalizeUrl: mockNormalizeUrl,
  });
  await mockLib('metrics.mjs', {
    recordScrape: mockRecordScrape,
  });
  await mockLib('logger.mjs', {
    createLogger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
  });
  // ponytail: bypass global rate limiter — RATE_MAX=30 shared across tests; 42 tests exceed it.
  // Keep real parseQuery, createSemaphore, jsonRes, jsonError; only override requireRateLimit.
  await mockLib('serve-helpers.mjs', {
    requireRateLimit: () => true,
    parseQuery(urlStr) {
      try {
        return Object.fromEntries(new URL(urlStr, 'http://x').searchParams);
      } catch {
        return {};
      }
    },
    jsonRes(res, status, body) {
      const data = JSON.stringify(body);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(data),
      });
      res.end(data);
    },
    jsonError(res, status, message, err) {
      const code = err?.code;
      const body = { ok: false, error: message, ...(code && { code }) };
      const data = JSON.stringify(body);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(data),
      });
      res.end(data);
    },
    createSemaphore(max, timeout, label) {
      let count = 0;
      const queue = [];
      return {
        max,
        maxQueue: Infinity,
        activeCount() {
          return count;
        },
        queueLength() {
          return queue.length;
        },
        acquire() {
          if (count < max) {
            count++;
            return Promise.resolve(() => {
              count = Math.max(0, count - 1);
            });
          }
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(label)), timeout);
            queue.push(() => {
              clearTimeout(timer);
              count++;
              resolve(() => {
                count = Math.max(0, count - 1);
              });
            });
          });
        },
        release() {
          count = Math.max(0, count - 1);
          if (queue.length) {
            count++;
            queue.shift()();
          }
        },
      };
    },
    scrapeSemaphore: {
      acquire() {
        return Promise.resolve(() => {});
      },
      release() {},
      max: 2,
      maxQueue: Infinity,
      activeCount() {
        return 0;
      },
      queueLength() {
        return 0;
      },
    },
  });

  const mod = await import('../lib/serve-handlers.mjs');
  handleScrape = mod.handleScrape;
  handleExtract = mod.handleExtract;
  handleMap = mod.handleMap;
  handleCrawl = mod.handleCrawl;
  parseScrapeQuery = mod.parseScrapeQuery;
  _resetDomainRate = mod._resetDomainRate;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function fakeReq(url) {
  return { method: 'GET', url, headers: {}, socket: { remoteAddress: '127.0.0.1' } };
}

function fakeRes() {
  let _status = 200;
  const _headers = {};
  let _body = '';
  return {
    get statusCode() {
      return _status;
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
    writeHead(s) {
      _status = s;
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

function resetMocks() {
  mockValidateUrl.mock.resetCalls();
  mockValidateUrl.mock.mockImplementation(async () => true);
  mockScrapeUrl.mock.resetCalls();
  mockScrapeUrl.mock.mockImplementation(async () => ({
    content: 'scraped',
    tier: 'light',
    waf: null,
  }));
  mockCrawl.mock.resetCalls();
  mockCrawl.mock.mockImplementation(async function* () {
    yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
  });
  mockFetchAndExtract.mock.resetCalls();
  mockFetchAndExtract.mock.mockImplementation(async () => ({ title: 'extracted', links: [] }));
  mockFetchSitemap.mock.resetCalls();
  mockFetchSitemap.mock.mockImplementation(async () => ['https://example.com/safe']);
  mockRecordScrape.mock.resetCalls();
  _resetDomainRate?.();
}

// ─── handleScrape ───────────────────────────────────────────────────────────

describe('handleScrape', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('returns scraped content on success', async () => {
    resetMocks();
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com&tier=light'), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.jsonBody.ok, true);
    assert.equal(res.jsonBody.tier, 'light');
    assert.equal(res.jsonBody.content, 'scraped');
    assert.equal(mockScrapeUrl.mock.callCount(), 1);
  });

  it('returns 400 on missing url param', async () => {
    resetMocks();
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape'), res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('Invalid request'));
  });

  it('returns 400 on invalid tier', async () => {
    resetMocks();
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com&tier=turbo'), res);
    assert.equal(res.statusCode, 400);
    // the tier is rejected during QUERY PARSING, which answers with the generic
    // 'Invalid request' (serve-handlers.mjs:233) — validateTierHint never runs, so
    // asserting an 'invalid tier' substring here would pin a message that this
    // path never produces.
    assert.ok(res.jsonBody.error, 'error message must be present');
  });

  it('returns 400 on SSRF-blocked URL', async () => {
    resetMocks();
    mockValidateUrl.mock.mockImplementation(async () => false);
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape?url=http://127.0.0.1/admin'), res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.code, 'SSRF_BLOCKED');
  });

  it('records ok on successful scrape', async () => {
    resetMocks();
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com'), res);
    assert.equal(mockRecordScrape.mock.callCount(), 1);
    assert.equal(mockRecordScrape.mock.calls[0].arguments[0], 'ok');
  });

  it('records error on scrape failure', async () => {
    resetMocks();
    mockScrapeUrl.mock.mockImplementation(async () => {
      throw new Error('boom');
    });
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com'), res);
    assert.equal(res.statusCode, 500);
    assert.equal(mockRecordScrape.mock.calls[0].arguments[0], 'error');
  });

  it('parses JSON format content as object', async () => {
    resetMocks();
    mockScrapeUrl.mock.mockImplementation(async () => ({
      content: JSON.stringify({ key: 'val' }),
      tier: 'light',
      waf: null,
    }));
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com&format=json'), res);
    assert.equal(typeof res.jsonBody.content, 'object');
    assert.equal(res.jsonBody.content.key, 'val');
  });

  it('rate-limits same-domain rapid scrapes', async () => {
    resetMocks();
    const res1 = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com'), res1);
    assert.equal(res1.statusCode, 200);

    // Second request to same domain within 500ms
    const res2 = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com/path2'), res2);
    assert.equal(res2.statusCode, 429);
    assert.ok(res2.jsonBody.error.includes('Rate limit'));
  });

  it('allows requests to different domains', async () => {
    resetMocks();
    const res1 = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://a.com'), res1);
    assert.equal(res1.statusCode, 200);

    const res2 = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://b.com'), res2);
    assert.equal(res2.statusCode, 200);
  });

  it('passes selector to scrapeUrl', async () => {
    resetMocks();
    const res = fakeRes();
    await handleScrape(fakeReq('/scrape?url=https://example.com&selector=article'), res);
    const args = mockScrapeUrl.mock.calls[0].arguments;
    assert.equal(args[3].selector, 'article');
  });
});

// ─── handleExtract ──────────────────────────────────────────────────────────

describe('handleExtract', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('returns extracted content on success', async () => {
    resetMocks();
    const res = fakeRes();
    await handleExtract(fakeReq('/extract?url=https://example.com&extract=title=h1'), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.jsonBody.ok, true);
    assert.deepEqual(res.jsonBody.content, { title: 'extracted', links: [] });
    assert.equal(mockFetchAndExtract.mock.callCount(), 1);
  });

  it('returns 400 on missing url', async () => {
    resetMocks();
    const res = fakeRes();
    await handleExtract(fakeReq('/extract?extract=title=h1'), res);
    assert.equal(res.statusCode, 400);
    // handleExtract/handleMap/handleCrawl answer 'url parameter required'
    // (serve-handlers.mjs:336/:392/:433). Only handleScrape goes through
    // parseScrapeQuery and gets the generic 'Invalid request' (:233) — copying
    // that string here pinned a message these handlers never produce.
    assert.ok(res.jsonBody.error.includes('url parameter required'));
  });

  it('returns 400 on missing extract spec', async () => {
    resetMocks();
    const res = fakeRes();
    await handleExtract(fakeReq('/extract?url=https://example.com'), res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('extract parameter required'));
  });

  it('returns 400 on SSRF-blocked URL', async () => {
    resetMocks();
    mockValidateUrl.mock.mockImplementation(async () => false);
    const res = fakeRes();
    await handleExtract(fakeReq('/extract?url=http://127.0.0.1&extract=title=h1'), res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.code, 'SSRF_BLOCKED');
  });

  it('records error on extract failure', async () => {
    resetMocks();
    mockFetchAndExtract.mock.mockImplementation(async () => {
      throw new Error('parse fail');
    });
    const res = fakeRes();
    await handleExtract(fakeReq('/extract?url=https://example.com&extract=title=h1'), res);
    assert.equal(res.statusCode, 500);
    assert.equal(mockRecordScrape.mock.calls[0].arguments[0], 'error');
  });

  it('records ok on successful extract', async () => {
    resetMocks();
    const res = fakeRes();
    await handleExtract(fakeReq('/extract?url=https://example.com&extract=title=h1'), res);
    assert.equal(mockRecordScrape.mock.calls[0].arguments[0], 'ok');
  });
});

// ─── handleMap ──────────────────────────────────────────────────────────────

describe('handleMap', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('returns sitemap URLs on success', async () => {
    resetMocks();
    const res = fakeRes();
    await handleMap(fakeReq('/map?url=https://example.com/sitemap.xml'), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.jsonBody.ok, true);
    assert.ok(Array.isArray(res.jsonBody.urls));
    assert.equal(res.jsonBody.count, res.jsonBody.urls.length);
  });

  it('returns 400 on missing url', async () => {
    resetMocks();
    const res = fakeRes();
    await handleMap(fakeReq('/map'), res);
    assert.equal(res.statusCode, 400);
    // handleExtract/handleMap/handleCrawl answer 'url parameter required'
    // (serve-handlers.mjs:336/:392/:433). Only handleScrape goes through
    // parseScrapeQuery and gets the generic 'Invalid request' (:233) — copying
    // that string here pinned a message these handlers never produce.
    assert.ok(res.jsonBody.error.includes('url parameter required'));
  });

  it('returns 400 on SSRF-blocked URL', async () => {
    resetMocks();
    mockValidateUrl.mock.mockImplementation(async () => false);
    const res = fakeRes();
    await handleMap(fakeReq('/map?url=http://127.0.0.1/sitemap.xml'), res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.code, 'SSRF_BLOCKED');
  });

  it('filters SSRF-blocked URLs from sitemap results', async () => {
    resetMocks();
    mockFetchSitemap.mock.mockImplementation(async () => [
      'https://example.com/safe',
      'http://127.0.0.1/secret',
      'http://10.0.0.1/hidden',
    ]);
    mockValidateUrl.mock.mockImplementation(
      async (u) => !u.includes('127.0.0.1') && !u.includes('10.0.0.1'),
    );
    const res = fakeRes();
    await handleMap(fakeReq('/map?url=https://example.com/sitemap.xml'), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.jsonBody.urls, ['https://example.com/safe']);
    assert.equal(res.jsonBody.count, 1);
  });

  it('returns 502 on sitemap fetch failure', async () => {
    resetMocks();
    mockFetchSitemap.mock.mockImplementation(async () => {
      throw new Error('fetch failed');
    });
    const res = fakeRes();
    await handleMap(fakeReq('/map?url=https://example.com/sitemap.xml'), res);
    assert.equal(res.statusCode, 502);
    assert.ok(res.jsonBody.error.includes('Sitemap'));
  });
});

// ─── handleCrawl ────────────────────────────────────────────────────────────

describe('handleCrawl', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('returns NDJSON stream on success', async () => {
    resetMocks();
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl?url=https://example.com'), res);
    assert.equal(res.statusCode, 200);
    const lines = res.body
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.ok(lines.length >= 1);
    assert.equal(lines[0].url, 'https://example.com');
    assert.ok(!('html' in lines[0]), 'html stripped from output');
  });

  it('returns 400 on missing url', async () => {
    resetMocks();
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl'), res);
    assert.equal(res.statusCode, 400);
    // handleExtract/handleMap/handleCrawl answer 'url parameter required'
    // (serve-handlers.mjs:336/:392/:433). Only handleScrape goes through
    // parseScrapeQuery and gets the generic 'Invalid request' (:233) — copying
    // that string here pinned a message these handlers never produce.
    assert.ok(res.jsonBody.error.includes('url parameter required'));
  });

  it('returns 400 on SSRF-blocked URL', async () => {
    resetMocks();
    mockValidateUrl.mock.mockImplementation(async () => false);
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl?url=http://127.0.0.1'), res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonBody.code, 'SSRF_BLOCKED');
  });

  it('returns error JSONL on crawl failure', async () => {
    resetMocks();
    mockCrawl.mock.mockImplementation(async function* () {
      throw new Error('network down');
      yield undefined; // eslint-disable-line no-unreachable
    });
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl?url=https://example.com'), res);
    const lines = res.body
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.ok(lines[0].$error);
  });

  it('strips html field from crawl output (XSS safety)', async () => {
    resetMocks();
    mockCrawl.mock.mockImplementation(async function* () {
      yield { url: 'https://a.com', html: '<script>alert(1)</script>', depth: 0, links: [] };
    });
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl?url=https://a.com'), res);
    const lines = res.body
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.ok(!('html' in lines[0]));
  });

  it('records ok on successful crawl', async () => {
    resetMocks();
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl?url=https://example.com'), res);
    assert.equal(mockRecordScrape.mock.calls[0].arguments[0], 'ok');
  });

  it('records error on crawl failure', async () => {
    resetMocks();
    mockCrawl.mock.mockImplementation(async function* () {
      throw new Error('fail');
      yield undefined; // eslint-disable-line no-unreachable
    });
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl?url=https://example.com'), res);
    assert.equal(mockRecordScrape.mock.calls[0].arguments[0], 'error');
  });

  it('parses valid tierHint', async () => {
    resetMocks();
    const tierHint = encodeURIComponent(JSON.stringify({ '*': 'light' }));
    const res = fakeRes();
    await handleCrawl(fakeReq(`/crawl?url=https://example.com&tierHint=${tierHint}`), res);
    assert.equal(res.statusCode, 200);
    assert.equal(mockCrawl.mock.callCount(), 1);
  });

  it('rejects invalid tierHint', async () => {
    resetMocks();
    const tierHint = encodeURIComponent(JSON.stringify({ '*': 'turbo' }));
    const res = fakeRes();
    await handleCrawl(fakeReq(`/crawl?url=https://example.com&tierHint=${tierHint}`), res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('Invalid tier'));
  });

  it('rejects malformed tierHint JSON', async () => {
    resetMocks();
    const res = fakeRes();
    await handleCrawl(fakeReq('/crawl?url=https://example.com&tierHint=not-json'), res);
    assert.equal(res.statusCode, 400);
    assert.ok(res.jsonBody.error.includes('Invalid tierHint'));
  });
});

// ─── INC-18: dedupKey includes checkRobots + error→status mapping ───

describe(
  'INC-18: dedupKey includes checkRobots + error taxonomy',
  { skip: !hasMockModule && 'mock.module unavailable' },
  () => {
    it('passes checkRobots=false to scrapeUrl when no-check-robots=true', async () => {
      resetMocks();
      _resetDomainRate();
      const res = fakeRes();
      await handleScrape(fakeReq('/scrape?url=https://a.example.com&no-check-robots=true'), res);
      assert.equal(res.statusCode, 200);
      assert.equal(mockScrapeUrl.mock.callCount(), 1);
      assert.equal(mockScrapeUrl.mock.calls[0].arguments[3].checkRobots, false);
    });

    it('passes checkRobots=true to scrapeUrl when no-check-robots absent', async () => {
      resetMocks();
      _resetDomainRate();
      const res = fakeRes();
      await handleScrape(fakeReq('/scrape?url=https://b.example.com'), res);
      assert.equal(res.statusCode, 200);
      assert.equal(mockScrapeUrl.mock.callCount(), 1);
      assert.equal(mockScrapeUrl.mock.calls[0].arguments[3].checkRobots, true);
    });

    it('SSRF_BLOCKED scrape error returns 400, not 500', async () => {
      resetMocks();
      const { PagehaulError, SSRF_BLOCKED } = await import('../lib/errors.mjs');
      mockScrapeUrl.mock.mockImplementation(async () => {
        throw new PagehaulError(SSRF_BLOCKED, 'blocked');
      });
      const res = fakeRes();
      await handleScrape(fakeReq('/scrape?url=http://127.0.0.1/admin'), res);
      assert.equal(res.statusCode, 400);
      assert.equal(res.jsonBody.code, 'SSRF_BLOCKED');
    });

    it('RATE_LIMITED scrape error returns 429, not 500', async () => {
      resetMocks();
      const { PagehaulError, RATE_LIMITED } = await import('../lib/errors.mjs');
      mockScrapeUrl.mock.mockImplementation(async () => {
        throw new PagehaulError(RATE_LIMITED, 'rate limited');
      });
      const res = fakeRes();
      await handleScrape(fakeReq('/scrape?url=https://example.com'), res);
      assert.equal(res.statusCode, 429);
    });

    it('NOT_FOUND scrape error returns 404, not 500', async () => {
      resetMocks();
      const { PagehaulError, NOT_FOUND } = await import('../lib/errors.mjs');
      mockScrapeUrl.mock.mockImplementation(async () => {
        throw new PagehaulError(NOT_FOUND, 'not found');
      });
      const res = fakeRes();
      await handleScrape(fakeReq('/scrape?url=https://example.com/missing'), res);
      assert.equal(res.statusCode, 404);
    });

    it('FETCH_FAILED scrape error returns 502, not 500', async () => {
      resetMocks();
      const { PagehaulError, FETCH_FAILED } = await import('../lib/errors.mjs');
      mockScrapeUrl.mock.mockImplementation(async () => {
        throw new PagehaulError(FETCH_FAILED, 'fetch failed');
      });
      const res = fakeRes();
      await handleScrape(fakeReq('/scrape?url=https://example.com'), res);
      assert.equal(res.statusCode, 502);
    });
  },
);

// ─── parseScrapeQuery (direct) ──────────────────────────────────────────────

describe('parseScrapeQuery (direct)', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('parses valid query', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com', tier: 'light', format: 'json' });
    assert.equal(r.url, 'https://example.com');
    assert.equal(r.tier, 'light');
    assert.equal(r.format, 'json');
  });

  it('applies defaults', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com' });
    assert.equal(r.tier, 'auto');
    assert.equal(r.format, 'markdown');
  });

  it('throws on missing url', async () => {
    await assert.rejects(() => parseScrapeQuery({}), /url parameter required/);
  });

  it('throws on invalid url', async () => {
    await assert.rejects(() => parseScrapeQuery({ url: 'not-a-url' }), /valid URL/);
  });

  it('throws on non-http url', async () => {
    await assert.rejects(() => parseScrapeQuery({ url: 'ftp://x.com' }), /http/);
  });

  it('throws on invalid tier', async () => {
    await assert.rejects(
      () => parseScrapeQuery({ url: 'https://example.com', tier: 'turbo' }),
      /invalid tier/,
    );
  });

  it('throws on invalid format', async () => {
    await assert.rejects(
      () => parseScrapeQuery({ url: 'https://example.com', format: 'xml' }),
      /invalid format/,
    );
  });

  it('lowercases tier and format', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com', tier: 'LIGHT', format: 'JSON' });
    assert.equal(r.tier, 'light');
    assert.equal(r.format, 'json');
  });

  it('extracts selector', async () => {
    const r = await parseScrapeQuery({ url: 'https://example.com', selector: 'article' });
    assert.equal(r.selector, 'article');
  });
});
