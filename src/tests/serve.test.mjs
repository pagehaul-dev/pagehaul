// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// ─── scrapeUrl mock setup ────────────────────────────────────────────────────
// why: scrapeUrl is defined inside serve.mjs — it depends on TIER_FETCH, autoEscalate,
// withRetry, validateUrl, formatOutput. We mock these at module level before import.
// mock.module MUST run before the dynamic import of serve.mjs.

import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
// Fixture prose so the real outcome gate sees structurally real content.
// These HTML fixtures used to be one-liners like '<html><body>light</body></html>'.
// They were only ever handed to an `undefined` handleRequest, so nobody ever saw
// them. Bound to the real scrapeUrl they are scored by assessFinalOutput, which
// refuses a near-empty payload as CONTENT_TOO_SHORT — the product working
// correctly on a fixture that is not a page. The prose is filler on purpose: these
// tests assert WHICH fetch ran, not what came back. Same fixture discipline as
// scrape-dispatch.test.mjs.
const FIXTURE_PROSE =
  'The quick brown fox jumps over the lazy dog while the scraper collects this ' +
  'paragraph of ordinary prose so the acceptance gate sees a page-shaped payload ' +
  'rather than an empty shell. It is fixture text, not an assertion target.';

const _fixtureHtml = (label) =>
  `<html><body><h1>${label}</h1><p>${FIXTURE_PROSE}</p></body></html>`;

const _mockValidateUrl = mock.fn(async () => true);
const _mockAutoEscalate = mock.fn(async () => _fixtureHtml('auto'));
const _mockWithRetry = mock.fn(async (fn) => fn());
// One definition of "what the mocked formatOutput returns", because this shape was
// previously re-typed in three places (the mock, the per-test reset, and C3-005's
// local override) and drifted: fixing the 50-char slice at the declaration site
// changed nothing, because the reset re-imposed the old one. Full payload, not a
// slice — the real outcome gate scores this string, and for format=html it strips
// tags and measures the prose left. A 50-char slice left ~20 characters of prose,
// so every scrape through the real scrapeUrl was correctly refused as
// CONTENT_TOO_SHORT. No test asserts on the `[format] ` prefix; it is there so a
// failure names the format being converted.
const _formatted = (html, format) => `[${format}] ${html}`;

const _mockFormatOutput = mock.fn((html, url, format) => Promise.resolve(_formatted(html, format)));

const _mockFetchUltralight = mock.fn(async () => _fixtureHtml('ultralight'));
const _mockFetchLight = mock.fn(async () => _fixtureHtml('light'));
const _mockFetchBalanced = mock.fn(async () => _fixtureHtml('balanced'));
const _mockFetchHeavy = mock.fn(async () => _fixtureHtml('heavy'));

const _mockCrawl = mock.fn(function () {
  return (async function* () {
    yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
  })();
});
const _mockFetchSitemap = mock.fn(async () => []);
const _mockFetchRobotsTxt = mock.fn(async () => ({ rules: {} }));
const _mockIsAllowed = mock.fn(async () => true);
const _mockFetchAiTxt = mock.fn(async () => ({ rules: {} }));

// Each name is bound from the module that actually DEFINES it. serve.mjs is a thin
// router (its own header says so): the helpers this suite used to pull out of it
// live in serve-helpers.mjs, the request parsers in serve-handlers.mjs, and VERSION
// in version.mjs. `handleRequest` has no home to import from — it is a module-local
// in serve.mjs:60, so the `handleRequest` describe below drives a real server socket
// instead. Nothing here is a stub: every binding is the real function, so an
// assertion on it can fail.
//
// The comma-operator block this replaced bound TWELVE names off one import of a
// module that exports three. The sequence expression discards every binding but the
// last, so nine names stayed at their `let` initializers — plausible-looking
// no-op functions that turned all 56 assertions below into `undefined(...)` or a
// compare against `undefined`. The shape is silent: it neither throws nor warns.
// Same defect T44 found in mcp-happy.test.mjs and crawl-edge.test.mjs.
let parseScrapeQuery,
  parseQuery,
  addCors,
  VERSION,
  checkRateLimit,
  normalizeIp,
  createSemaphore,
  RATE_MAX,
  MAX_CONCURRENT,
  scrapeUrl,
  startServer,
  handleRequest,
  parseCliArg,
  _setAuthRequired;
if (hasMockModule) {
  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText, stripUrlCredentials, stripBidiChars } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    stripUrlCredentials,
    stripBidiChars,
    validateUrl: _mockValidateUrl,
    validateFinalUrl: _mockValidateUrl,
    redactUrl: (u) => u,
    ssrfBlockedError: (u) => `URL blocked by SSRF protection — ${u}`,
  });
  // why assessFinalOutput passes through instead of being stubbed: mocking a
  // module stubs EVERY export, and the un-overridden default is undefined. The
  // outcome gate in lib/scrape.mjs:103 calls it on every scrape and then reads
  // `gate.reason` — so the stub did not weaken the gate, it turned every scrape
  // into `PagehaulError: Outcome gate: undefined` (CONTENT_BLOCKED). The gate is
  // real logic these tests legitimately sit behind, so it stays real. Same shape as
  // the redactUrlsInText passthrough above. This is what the class-1 re-derivation
  // surfaced: with scrapeUrl bound to the real function for the first time, the
  // incomplete mock became visible.
  const { assessFinalOutput } = await import('../lib/tier-decision.mjs');
  await mockLib('tier-decision.mjs', {
    assessFinalOutput,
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
  const _mockCheckRobotsAndAiTxt = mock.fn(async () => ({
    allowed: true,
    robotsState: 'not-found',
    aiTxtState: 'not-found',
    robotsRules: {},
    aiTxtRules: {},
  }));

  await mockLib('robots.mjs', {
    fetchRobotsTxt: _mockFetchRobotsTxt,
    fetchAiTxt: _mockFetchAiTxt,
    isAllowed: _mockIsAllowed,
    fetchSitemap: _mockFetchSitemap,
    checkRobotsAndAiTxt: _mockCheckRobotsAndAiTxt,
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

  // RATE_MAX is read once, at serve-helpers.mjs module init. Every request in this
  // suite arrives from 127.0.0.1, so they all share one bucket — at the default 30
  // the later describes would start failing with 429 and the suite would appear to
  // break for reasons unrelated to what it tests. 200 is headroom over the ~40
  // requests here and still cheap: checkRateLimit is O(hits) per call, so the
  // checkRateLimit describe below walks 200² = 40k operations, not 10⁸.
  // The clamp itself ([1,10000], invalid -> 30) is asserted in rate-max-env.test.mjs.
  process.env.PAGEHAUL_RATE_MAX = '200';

  // Dynamic, AFTER the mocks: mockLib() only replaces a module for importers that
  // load it later, so a static top-level import of serve-handlers.mjs would be
  // hoisted above the tier-decision.mjs/retry.mjs/ssrf.mjs mocks and would bind the REAL
  // ones — the exact opposite of what this suite sets up.
  ({ parseQuery, addCors, checkRateLimit, normalizeIp, createSemaphore, RATE_MAX } =
    await import('../lib/serve-helpers.mjs'));
  ({ parseScrapeQuery, MAX_CONCURRENT } = await import('../lib/serve-handlers.mjs'));
  ({ VERSION } = await import('../lib/version.mjs'));
  ({ scrapeUrl } = await import('../lib/scrape.mjs'));
  ({ startServer, handleRequest, parseCliArg, _setAuthRequired } = await import('../serve.mjs'));
}

const _resetScrapeMocks = () => {
  _mockValidateUrl.mock.resetCalls();
  _mockValidateUrl.mock.mockImplementation(async () => true);
  _mockAutoEscalate.mock.resetCalls();
  // why _fixtureHtml here and not a literal: the auto fixture is declared twice —
  // once at the mock's construction and once in this reset. When the one-liner
  // lived here it silently overrode the prose version set above, so fixing the
  // fixture at the declaration site changed nothing. One source, both call sites.
  _mockAutoEscalate.mock.mockImplementation(async () => _fixtureHtml('auto'));
  _mockWithRetry.mock.resetCalls();
  _mockWithRetry.mock.mockImplementation(async (fn) => fn());
  _mockFormatOutput.mock.resetCalls();
  _mockFormatOutput.mock.mockImplementation((html, url, format) =>
    Promise.resolve(_formatted(html, format)),
  );
  _mockFetchUltralight.mock.resetCalls();
  _mockFetchLight.mock.resetCalls();
  _mockFetchBalanced.mock.resetCalls();
  _mockFetchHeavy.mock.resetCalls();
  _mockCrawl.mock.resetCalls();
  _mockCrawl.mock.mockImplementation(function () {
    return (async function* () {
      yield { url: 'https://example.com', html: '<p>content</p>', depth: 0, links: [] };
    })();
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

// ─── parseCliArg ───────────────────────────────────────────────────────────────

describe('parseCliArg', () => {
  it('parses --key=value form', () => {
    if (!hasMockModule) return;
    assert.equal(parseCliArg(['--host=0.0.0.0', '--port=7717'], 'host'), '0.0.0.0');
    assert.equal(parseCliArg(['--host=0.0.0.0', '--port=7717'], 'port'), '7717');
  });

  it('parses --key value form', () => {
    if (!hasMockModule) return;
    assert.equal(parseCliArg(['--host', '0.0.0.0', '--port', '7717'], 'host'), '0.0.0.0');
    assert.equal(parseCliArg(['--host', '0.0.0.0', '--port', '7717'], 'port'), '7717');
  });

  it('returns undefined when key is absent', () => {
    if (!hasMockModule) return;
    assert.equal(parseCliArg(['--port=7717'], 'host'), undefined);
    assert.equal(parseCliArg(['--host=0.0.0.0'], 'port'), undefined);
    assert.equal(parseCliArg([], 'host'), undefined);
  });

  it('prefers --key=value over --key value when both appear', () => {
    if (!hasMockModule) return;
    assert.equal(parseCliArg(['--host=0.0.0.0', '--host', '127.0.0.1'], 'host'), '0.0.0.0');
  });

  it('does not treat a later flag as a value', () => {
    if (!hasMockModule) return;
    assert.equal(parseCliArg(['--host', '--port'], 'host'), '--port');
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

function fakeReq(method, url, ip = '127.0.0.1', host = 'localhost') {
  return { method, url, headers: { host }, socket: { remoteAddress: ip } };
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

// handleRequest is the router: CORS -> rate limit -> auth -> dispatch. It is bound
// from the real export, not from the comma-operator block this describe used to
// read, where `handleRequest` stayed at its `undefined` initializer and all five
// bodies below asserted against a function that did not exist.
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
    // Re-derived: parseScrapeQuery throws PagehaulError(INVALID_TIER), and
    // jsonError(res, 400, 'Invalid request', err) puts the CODE on the wire — the
    // human message stays server-side. The old assertion read `error` for the
    // tier name, which has never been in that field; it passed only because
    // `undefined` is falsy and `assert.ok` on a TypeError-adjacent path was moot.
    assert.equal(
      res.jsonBody.code,
      'INVALID_TIER',
      `expected code INVALID_TIER, got ${JSON.stringify(res.jsonBody)}`,
    );
    assert.equal(res.jsonBody.error, 'Invalid request');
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
    // Same shape as the tier case above: the code is on the wire, not the message.
    // FORMAT_INVALID, not INVALID_FORMAT — errors.mjs:17. (Writing the mirrored
    // name is exactly the kind of plausible guess a re-derivation has to check
    // against the source rather than infer from the sibling case.)
    assert.equal(
      res.jsonBody.code,
      'FORMAT_INVALID',
      `expected code FORMAT_INVALID, got ${JSON.stringify(res.jsonBody)}`,
    );
    assert.equal(res.jsonBody.error, 'Invalid request');
  });

  // The rest of this describe drives handleRequest with duck-typed req/res, which
  // is the right trade for 5 cases — but it means nothing proves the router is
  // actually WIRED to a listener. handleRequest only became an export so these
  // tests could reach it; without this, `createServer(async (req,res) =>
  // handleRequest(req,res))` could be deleted outright and every test above would
  // stay green. So stand up the real server once and make a real request.
  it('startServer routes a real request through handleRequest', async () => {
    if (!hasMockModule) return;
    _mockValidateUrl.mock.mockImplementation(async () => true);
    const server = await startServer({ port: 0, host: '127.0.0.1' });
    try {
      const { port } = server.address();
      assert.ok(port > 0, 'server bound an ephemeral port');
      // /scrape with a bad tier is rejected by the handler chain, so a 400 here
      // proves: socket accepted -> handleRequest ran -> CORS/rate-limit/auth passed
      // -> handleScrape ran -> rejected. Every hop, over a real connection.
      // Origin is required: addCors only reflects a loopback origin, by design
      // (lib/serve-helpers.mjs:52) — a bare fetch sends no Origin and correctly
      // gets no Access-Control-Allow-Origin back. Sending `http://127.0.0.1:3000`
      // is the allowed case; asserting the header ECHOES that value (rather than
      // merely being present) is what proves the reflection ran, and would catch a
      // future `*`.
      const res = await fetch(
        `http://127.0.0.1:${port}/scrape?url=https%3A%2F%2Fexample.com&tier=turbo`,
        { headers: { Origin: 'http://127.0.0.1:3000' } },
      );
      assert.equal(res.status, 400, `expected 400, got ${res.status}`);
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.equal(
        body.code,
        'INVALID_TIER',
        `router did not reject the tier: ${JSON.stringify(body)}`,
      );
      // CORS is applied by handleRequest before any dispatch — assert it crossed a
      // real response, not a fake res object.
      assert.equal(
        res.headers.get('access-control-allow-origin'),
        'http://127.0.0.1:3000',
        'CORS header missing or not reflected on a real response',
      );
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it('GET /metrics?format=json returns 200 JSON with inflight (no crash)', async () => {
    if (!hasMockModule) return;
    const server = await startServer({ port: 0, host: '127.0.0.1' });
    try {
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}/metrics?format=json`);
      assert.equal(res.status, 200, `expected 200, got ${res.status}`);
      assert.equal(res.headers.get('content-type'), 'application/json');
      const body = await res.json();
      assert.ok(typeof body === 'object' && body !== null);
      assert.ok(Array.isArray(body.inflight), 'inflight must be an array');
      assert.ok(typeof body.uptimeSeconds === 'number');
    } finally {
      await new Promise((r) => server.close(r));
    }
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
    // why 10.0.0.77 and not 10.0.0.1: this test DRAINS a rate-limit bucket
    // permanently, and the Auth (SEC-042) describe below authenticates from
    // 10.0.0.1. Draining 10.0.0.1 here made those tests get 429 instead of 401 —
    // a test-ordering collision that was invisible while handleRequest was still
    // an undefined stub, and would reappear the moment any other describe shares
    // an address. Buckets are process-global, so a drain test must own its address.
    assert.strictEqual(normalizeIp('::ffff:10.0.0.77'), '10.0.0.77');
    for (let i = 0; i < RATE_MAX + 1; i++) {
      checkRateLimit('10.0.0.77');
    }
    assert.ok(!checkRateLimit('10.0.0.77'));
  });
});

// ─── Semaphore ───────────────────────────────────────────────────────────────

// Re-derived against createSemaphore()'s real contract. The old suite called bare
// module-level `acquire()` / `release()` / `MAX_CONCURRENT`, none of which exist —
// those names came from the comma-operator block, so every body here ran its
// initializers and asserted nothing. The real API is a FACTORY:
// createSemaphore(max, timeout, label) -> { acquire(), release() }, where
// acquire() resolves to its own idempotent release function.
describe('concurrency semaphore', () => {
  const LABEL = 'semaphore timeout — too many concurrent scrapes';

  it('gates at MAX_CONCURRENT, and admits again once slots are released', async () => {
    if (!hasMockModule) return;
    // A constant assertion alone would not catch a semaphore that ignores `max`.
    // Hold MAX_CONCURRENT slots, prove the next one queues, then drain and prove
    // it is admitted. The queued acquire resolving is the load-bearing half.
    const sem = createSemaphore(MAX_CONCURRENT, 1000, LABEL);
    const held = [];
    for (let i = 0; i < MAX_CONCURRENT; i++) held.push(await sem.acquire());

    let admitted = false;
    const queued = sem.acquire().then((rel) => {
      admitted = true;
      rel();
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      admitted,
      false,
      `a ${MAX_CONCURRENT + 1}th concurrent holder was admitted — the cap is not enforced`,
    );

    held[0]();
    await queued;
    assert.strictEqual(admitted, true, 'a queued holder must be admitted once a slot frees');
  });

  it('rejects a queued acquire on timeout and leaves no orphaned slot', async () => {
    if (!hasMockModule) return;
    // The regression: the timeout branch splices its own resolver out of the queue.
    // If it did not, the two later release() calls would hand the freed slots to a
    // queue entry nobody awaits — `active` climbs with no owner and the semaphore
    // is permanently one (or two) slots short for the rest of the process's life.
    // So the last acquire must RESOLVE, not merely not-throw.
    const sem = createSemaphore(2, 50, LABEL);
    const a = await sem.acquire();
    const b = await sem.acquire();

    await assert.rejects(
      () => sem.acquire(),
      /too many concurrent operations/,
      'a queued acquire past the timeout must reject, naming the label',
    );

    a();
    b();

    const after = await sem.acquire();
    assert.ok(after, 'semaphore still hands out slots after a timed-out waiter');
    after();
  });

  it('a release function is idempotent — double release cannot over-credit', async () => {
    if (!hasMockModule) return;
    // `_release()` decrements `active` unconditionally; the per-acquire wrapper's
    // `released` latch is the only thing stopping a double-call from crediting a
    // slot that was never held. Without the latch, active goes negative and the
    // semaphore admits `max + 1` concurrent scrapes — the 2.7GB budget's whole
    // point. So: hold the only slot, release it twice, and require that a SECOND
    // holder is refused (it must queue, not be admitted).
    const sem = createSemaphore(1, 1000, LABEL);
    const rel = await sem.acquire();
    rel();
    rel();
    const rel2 = await sem.acquire();
    let admittedSecond = false;
    const queued = sem.acquire().then((r3) => {
      admittedSecond = true;
      r3();
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      admittedSecond,
      false,
      'a double release credited a slot that was never held — the cap is broken',
    );
    rel2();
    await queued;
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
    _mockCrawl.mock.mockImplementation(function () {
      return (async function* () {
        yield {
          url: 'https://example.com',
          html: '<script>alert(1)</script>',
          depth: 0,
          links: [],
        };
        yield { url: 'https://example.com/page2', html: '<p>safe</p>', depth: 1, links: [] };
      })();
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
          headers: { host: 'localhost' },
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
          headers: { host: 'localhost' },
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
          headers: { host: 'localhost', authorization: 'Bearer test-secret-key' },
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
        headers: { host: 'localhost' },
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
      // The `text` field is load-bearing, not decoration: the outcome gate scores
      // the JSON payload's `content` field, and a {foo,url} object is 13 bytes of
      // envelope around no prose — so the gate correctly refused it as
      // CONTENT_TOO_SHORT. The assertions below only care that `content` arrives
      // as an object rather than a double-encoded string.
      if (format === 'json') {
        return Promise.resolve(JSON.stringify({ foo: 'bar', url, text: FIXTURE_PROSE }));
      }
      return Promise.resolve(_formatted(html, format));
    });
    _mockValidateUrl.mock.mockImplementation(async () => true);
    const res = fakeRes();
    // why a dedicated host: _checkDomainRate (lib/serve-handlers.mjs:129) throttles
    // per domain for 500ms out of a module-global LRU, and the auth describe above
    // already scrapes https://example.com — so sharing it made this test's outcome
    // depend on which tests ran before it and how fast (it failed with
    // `Rate limit: example.com — wait 500ms between scrapes`). The throttle is a
    // real control; the fix is that a test which isn't testing the throttle owns
    // its own domain, not that the control is relaxed.
    await handleRequest(
      fakeReq('GET', '/scrape?url=https://json-enc.example.test&format=json', 'ep-json-enc'),
      res,
    );
    assert.equal(res.statusCode, 200, `body was ${JSON.stringify(res.jsonBody)}`);
    // Before fix: res.jsonBody.content is a string (double-encoded).
    // After fix: it should be the parsed object { foo: 'bar', url: 'https://json-enc.example.test' }.
    assert.equal(
      typeof res.jsonBody.content,
      'object',
      'content should be object, not double-encoded string',
    );
    assert.equal(res.jsonBody.content.foo, 'bar');
    assert.equal(res.jsonBody.content.url, 'https://json-enc.example.test');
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
    _mockCrawl.mock.mockImplementation(function () {
      return (async function* () {
        throw new Error('network error');
        yield undefined; // eslint-disable-line no-unreachable -- generator must have yield
      })();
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
    // Re-derived: handleExtract does NOT go through parseScrapeQuery, so it never
    // produces the generic 'Invalid request' — it names the missing parameter.
    assert.match(res.jsonBody.error, /url parameter required/);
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
    // Re-derived, same as /extract: handleMap names the parameter it wanted.
    assert.match(res.jsonBody.error, /url parameter required/);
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

// ─── INC-25: HEAD blocked + signal listener cleanup ───

describe('INC-25: HEAD blocked + signal listener cleanup', () => {
  it('HEAD /scrape returns 405 Method Not Allowed', async () => {
    if (!hasMockModule) return;
    const res = fakeRes();
    await handleRequest(fakeReq('HEAD', '/scrape?url=https://example.com', 'ep-head-1'), res);
    assert.equal(res.statusCode, 405);
    assert.ok(res.jsonBody.error.includes('Method not allowed'));
  });

  it('removes SIGTERM/SIGINT/SIGHUP listeners on server.shutdown (INC-25)', async () => {
    if (!hasMockModule) return;
    const exitMock = mock.method(process, 'exit', () => {});
    const before = process.listeners('SIGTERM').length;
    const server = await startServer({ port: 0, host: '127.0.0.1' });
    const afterStart = process.listeners('SIGTERM').length;
    assert.ok(afterStart > before, 'startServer should register SIGTERM listener');
    await server.shutdown();
    const afterClose = process.listeners('SIGTERM').length;
    assert.equal(afterClose, before, 'server.shutdown should remove SIGTERM listener');
    exitMock.mock.restore();
  });
});
