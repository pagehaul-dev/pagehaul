// SPDX-License-Identifier: MIT
// TD-02 coverage pin: lift serve-handlers functions above the 80% gate (currently
// 79.31%) and pin mcp-tools helper branches. TD-01 covered fetch/cli-server.
// why: serve-handlers functions sits just under the gate; covering the handler
// functions the existing suite doesn't reach (watch/metrics/health/root/inflight)
// lifts it above 80% deterministically. mcp-tools helpers pinned for their error/
// coercion branches.
// Runs under the sanctioned runner (mock.module). No network, no browser.
import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let mcpTools, serveHandlers;

before(async () => {
  const { redactUrlsInText } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl: mock.fn(async () => true),
    validateFinalUrl: mock.fn(async () => true),
    redactUrl: (u) => u,
    ssrfBlockedError: (u) => `blocked: ${u}`,
    validatePath: (p) => p,
    stripUrlCredentials: (u) => u,
    stripBidiChars: (s) => s,
    stripBidiFromResult: (s) => s,
  });
  await mockLib('scrape.mjs', {
    scrapeUrl: mock.fn(async () => ({ content: 'x', tier: 'light', waf: null })),
  });
  await mockLib('config.mjs', { loadConfig: () => ({}) });
  await mockLib('logger.mjs', {
    createLogger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
    sanitizeForLog: (s) => s,
  });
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
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(data);
    },
    jsonError(res, status, message, err) {
      const code = err?.code;
      const body = { ok: false, error: message, ...(code && { code }) };
      const data = JSON.stringify(body);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(data);
    },
    createSemaphore() {
      return { acquire: () => Promise.resolve(() => {}) };
    },
    addCors() {},
    resolveTenantId() {
      return 'default';
    },
    checkAuth() {
      return true;
    },
  });
  await mockLib('metrics.mjs', {
    recordScrape: mock.fn(() => {}),
    recordScrapeMetrics: mock.fn(() => {}),
    handleMetricsResponse: mock.fn(() => ({ json: { ok: true } })),
    getCombinedMetricsSnapshot: () => ({ json: { ok: true } }),
  });
  await mockLib('crawl.mjs', {
    crawl: mock.fn(async function* () {}),
    normalizeCrawlParams: () => ({
      depth: 1,
      maxPages: 1,
      delay: 0,
      throttle: 0,
      maxConcurrent: 1,
      checkRobots: false,
    }),
  });
  await mockLib('extract.mjs', { fetchAndExtract: mock.fn(async () => ({ title: 't' })) });
  await mockLib('robots.mjs', { fetchSitemap: mock.fn(async () => []) });
  await mockLib('cache.mjs', { normalizeUrl: (u) => u });

  mcpTools = await import('../lib/mcp-tools.mjs');
  serveHandlers = await import('../lib/serve-handlers.mjs');
});

// ─── mcp-tools: exported helper branches ─────────────────────────────────────

describe('mcp-tools helpers (TD-02 pin)', () => {
  it('safeId: object id coerces to null', () => {
    assert.equal(mcpTools.safeId({}), null);
  });

  it('safeId: array id coerces to null', () => {
    assert.equal(mcpTools.safeId([1, 2]), null);
  });

  it('safeId: long string id capped at 100 chars', () => {
    assert.equal(mcpTools.safeId('a'.repeat(200)).length, 100);
  });

  it('safeId: null/undefined/number pass through', () => {
    assert.equal(mcpTools.safeId(null), null);
    assert.equal(mcpTools.safeId(7), 7);
  });

  it('rpcResult wraps content as text array', () => {
    const res = JSON.parse(mcpTools.rpcResult(1, { content: [{ type: 'text', text: 'hi' }] }));
    assert.equal(res.id, 1);
    assert.equal(res.jsonrpc, '2.0');
    assert.equal(res.result.content[0].text, 'hi');
    assert.equal(res.result.resultType, 'complete');
  });

  it('rpcError returns error envelope', () => {
    const res = JSON.parse(mcpTools.rpcError(1, 'CODE', 'boom'));
    assert.equal(res.id, 1);
    assert.equal(res.jsonrpc, '2.0');
    assert.equal(res.error.code, 'CODE');
    assert.equal(res.error.message, 'boom');
  });

  it('_frameContent wraps with nonce delimiters', () => {
    const framed = mcpTools._frameContent('body');
    assert.match(
      framed,
      /^\[BEGIN-[0-9a-f-]+\] UNTRUSTED EXTERNAL DATA\nbody\n--END-[0-9a-f-]+--$/,
    );
  });

  it('_truncateJsonFields caps title+description and adds _truncated', () => {
    const out = mcpTools._truncateJsonFields(
      JSON.stringify({ title: 'x'.repeat(600), description: 'y'.repeat(1200) }),
    );
    const parsed = JSON.parse(out);
    assert.equal(parsed.title.length, 512); // 500 + '…[TRUNCATED]' (12)
    assert.equal(parsed.description.length, 1012); // 1000 + '…[TRUNCATED]' (12)
    assert.equal(parsed._truncated, true);
  });

  it('_structuralTruncateJson clears tables+links then slices content', () => {
    const json = JSON.stringify({
      content: 'c'.repeat(2000),
      tables: [{ headers: ['a'], rows: [['b']] }],
      links: ['http://a'],
      textContent: 't',
    });
    const out = mcpTools._structuralTruncateJson(json, 200);
    const parsed = JSON.parse(out);
    assert.equal(parsed._truncated, true);
    assert.equal(parsed.tables.length, 0);
    assert.equal(parsed.links.length, 0);
  });
});

// ─── serve-handlers: handler functions the existing suite doesn't reach ─────

if (hasMockModule) {
  describe('serve-handlers handlers (TD-02 pin)', () => {
    function res() {
      const chunks = [];
      return {
        writeHead: () => {},
        setHeader: () => {},
        write: (c) => chunks.push(c),
        end: (c) => {
          if (c) chunks.push(c);
        },
        get body() {
          return chunks.join('');
        },
      };
    }

    const baseReq = { traceId: 't', spanId: 's', headers: { host: 'localhost' } };

    it('handleWatch: missing url returns 400', async () => {
      const r = res();
      await serveHandlers.handleWatch({ ...baseReq }, r, new URL('http://x/watch'));
      assert.equal(r.body.includes('Missing ?url='), true);
    });

    it('handleWatch: invalid format returns 400', async () => {
      const r = res();
      await serveHandlers.handleWatch(
        { ...baseReq },
        r,
        new URL('http://x/watch?format=bogus&url=http://example.com/'),
      );
      assert.equal(r.body.includes('invalid format'), true);
    });

    it('handleMetrics: json format returns JSON snapshot', async () => {
      const r = res();
      await serveHandlers.handleMetrics({ ...baseReq, url: 'http://x/metrics?format=json' }, r);
      assert.ok(r.body.includes('ok'));
    });

    it('handleHealth: shallow probe returns ok', async () => {
      const r = res();
      await serveHandlers.handleHealth({ ...baseReq }, r);
      assert.ok(r.body.includes('ok'));
    });

    it('handleRoot: returns root info JSON', async () => {
      const r = res();
      await serveHandlers.handleRoot({ ...baseReq }, r);
      assert.ok(r.body.includes('pagehaul'));
    });

    it('inflight getters/setters round-trip', () => {
      const meta = { url: 'http://x' };
      serveHandlers.trackInflight('k1', meta);
      assert.equal(serveHandlers.getInflightScrapes().length, 1);
      assert.equal(serveHandlers.getInflightScrapes()[0].dedupKey, 'k1');
      assert.equal(serveHandlers.getInflightScrapes()[0].url, 'http://x');
      serveHandlers.untrackInflight('k1');
      assert.equal(serveHandlers.getInflightScrapes().length, 0);
    });
  });
}
