// SPDX-License-Identifier: MIT
// TD-01 coverage pin: lift fetch.mjs, crawl-page.mjs, cli-server.mjs above the 80% gate.
// why pins: c8 flags these three modules (<80% lines/branches/functions/statements); a
// regression that re-opens the gap must fail RED here, not silently in CI.
// Family rule: each transport / error arm is exercised, not just one call-site.
// Mock-based and deterministic: no network, no browser, no worker threads.
// NOTE: mock.module needs --experimental-test-module-mocks on Node 25; the sanctioned
// runner (npm test / npm run coverage) injects it on Node>=24.17.
// IMPORTANT: never assign process.stdout.write globally (see tests/regression/no-stdout-hijack.test.mjs);
// observe runSitemap via its injectable write sink, and spy briefly for runExtract.
import { describe, it, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mockLib, mockExternal } from './helpers/module-mock.mjs';

import {
  PagehaulError,
  DNS_LOOKUP_FAILED,
  TIMEOUT_ERROR,
  INVALID_URL,
  SSRF_BLOCKED,
  MISSING_FIELD,
  CONTENT_BLOCKED,
  CONTENT_TOO_SHORT,
} from '../lib/errors.mjs';

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

// ── mutable impls (one mock surface serves every arm) ───────────────────
let validateUrlImpl = (u) => true; // SYNC: crawl-page calls validateUrl without await
let fetchRawImpl = async () => ({
  body:
    '<html><head><title>Example</title><meta property="og:title" content="OG Title">' +
    '<meta name="twitter:card" content="summary"></head>' +
    '<body><a href="http://example.com/keep">keep</a><a href="http://169.254.169.254/">block</a>' +
    '<article>real content here</article></body></html>',
  url: 'http://example.com/page',
  headers: {},
});
let detectWafImpl = () => ({ detected: false, vendor: null });
let detectSoftBlockImpl = () => ({ detected: false, type: null });
let extractLinksImpl = () => [
  'http://example.com/keep',
  'http://169.254.169.254/',
  'javascript:alert(1)',
];
let sitemapResult = ['http://example.com/a', 'http://example.com/b'];
let sitemapResultThrows = null;
let sitemapDiscovered = null;
let startServerImpl = async () => undefined;

function reset() {
  validateUrlImpl = (u) => true;
  fetchRawImpl = async () => ({
    body:
      '<html><head><title>Example</title><meta property="og:title" content="OG Title">' +
      '<meta name="twitter:card" content="summary"></head>' +
      '<body><a href="http://example.com/keep">keep</a><a href="http://169.254.169.254/">block</a>' +
      '<article>real content here</article></body></html>',
    url: 'http://example.com/page',
    headers: {},
  });
  detectWafImpl = () => ({ detected: false, vendor: null });
  detectSoftBlockImpl = () => ({ detected: false, type: null });
  extractLinksImpl = () => [
    'http://example.com/keep',
    'http://169.254.169.254/',
    'javascript:alert(1)',
  ];
  sitemapResult = ['http://example.com/a', 'http://example.com/b'];
  sitemapResultThrows = null;
  sitemapDiscovered = null;
  startServerImpl = async () => undefined;
}

afterEach(reset);

// ssrf.mjs is mocked once and shared by crawl-page AND cli-server.
// validateUrl defaults to allow; tests flip it per arm.
await mockLib('ssrf.mjs', {
  validateUrl: (u) => validateUrlImpl(u),
  redactUrl: (u) => u,
  assertUrlSafe: async () => undefined,
  stripBidiFromResult: () => undefined,
  redactUrlsInText: (t) => t,
});
await mockLib('browser.mjs', { getAbortSignal: () => null });
await mockLib('waf.mjs', { detectWaf: () => detectWafImpl() });
await mockLib('quality.mjs', { detectSoftBlock: () => detectSoftBlockImpl() });
await mockLib('crawl-frontier.mjs', { extractLinks: () => extractLinksImpl() });
await mockLib('format.mjs', {
  extractReadable: async () => ({ textContent: 'readable text', content: 'content' }),
});
await mockLib('logger.mjs', { createLogger: () => () => {} });
await mockLib('robots.mjs', {
  fetchSitemap: async () => {
    if (sitemapResultThrows) throw sitemapResultThrows;
    return [...sitemapResult];
  },
  discoverSitemapUrl: async () => sitemapDiscovered,
});
await mockLib('proxy.mjs', { getEnvProxy: () => null });
await mockLib('extract.mjs', {
  fetchAndExtract: async () => ({ fields: { title: 'Example Page' } }),
});
await mockLib('cli-utils.mjs', {
  log: () => undefined,
  sanitizeControlChars: (v) => v,
  formatCliError: (err) => String(err),
});

// serve.mjs is loaded lazily by cli-server (runServer); mocked by absolute file URL.
const serveHref = new URL('serve.mjs', 'file://' + process.cwd() + '/').href;
await mockExternal(serveHref, {
  startServer: async (...a) => startServerImpl(...a),
});

// ── fetch.mjs: transport + re-export surface ────────────────────────────
// (imported REAL here, before crawl-page's before-hook re-mocks fetch.mjs for its section)
describe('fetch.mjs transport surface', () => {
  it('getTransport returns known transports and throws for unknown', async () => {
    const mod = await import('../lib/fetch.mjs');
    const { getTransport, TRANSPORTS } = mod;
    assert.equal(getTransport('undici'), TRANSPORTS.undici);
    assert.equal(getTransport('impit'), TRANSPORTS.impit);
    assert.equal(getTransport('tls-client'), TRANSPORTS['tls-client']);
    assert.throws(() => getTransport('bogus'), /Unknown transport: bogus/);
  });

  it('_adaptRawResponse maps status, ok and body', async () => {
    const { _adaptRawResponse } = await import('../lib/fetch.mjs');
    const adapted = await _adaptRawResponse(
      { status: 201, headers: { get: () => null, entries: () => [] }, body: '<p>x</p>' },
      'http://example.com/hop',
    );
    assert.equal(adapted.status, 201);
    assert.equal(adapted.ok, true);
    assert.equal(adapted.url, 'http://example.com/hop');
    assert.equal(await adapted.text(), '<p>x</p>');
  });

  it('initTransports populates supportedProfiles', async () => {
    const { initTransports, ImpitTransport, UndiciTransport } = await import('../lib/fetch.mjs');
    await initTransports();
    assert.ok(
      Array.isArray(ImpitTransport.supportedProfiles) &&
        ImpitTransport.supportedProfiles.length > 0,
    );
    assert.ok(
      Array.isArray(UndiciTransport.supportedProfiles) &&
        UndiciTransport.supportedProfiles.length > 0,
    );
  });

  it('getBestTransport picks impit when the profile has one', async () => {
    const { getBestTransport, ImpitTransport } = await import('../lib/fetch.mjs');
    assert.equal(await getBestTransport('chrome131'), ImpitTransport);
  });

  it('hasNativeTlsFingerprint consults the resolved profile', async () => {
    const { hasNativeTlsFingerprint } = await import('../lib/fetch.mjs');
    assert.equal(await hasNativeTlsFingerprint('chrome131'), true);
    // unknown profile falls back to the default (chrome131, which has impitProfile)
    assert.equal(typeof (await hasNativeTlsFingerprint('nope')), 'boolean');
  });
});

// ── crawl-page.mjs: processCrawlPage arms ───────────────────────────────
// fetch.mjs is re-mocked HERE (after the fetch section measured it real) so crawl-page
// never hits the network.
describe('crawl-page.mjs processCrawlPage', () => {
  let processCrawlPage;
  const baseCrawlOpts = {
    sameDomain: true,
    obeyRobots: false,
    robotsRules: {},
    format: 'html',
    includeMetadata: false,
    tier: 'ultralight',
    proxy: undefined,
    timeout: 10_000,
    includeXhr: false,
    includeHeaders: false,
    maxBodySize: undefined,
    maxBytes: undefined,
  };
  const seedUrl = { host: 'example.com' };
  const watchState = { results: [] };

  before(async () => {
    await mockLib('fetch.mjs', { fetchRaw: async (u, o) => fetchRawImpl(u, o) });
    const mod = await import('../lib/crawl-page.mjs');
    processCrawlPage = mod.processCrawlPage;
  });

  const call = (overrides = {}) =>
    processCrawlPage({
      url: 'http://example.com/page',
      depth: 1,
      crawlOpts: { ...baseCrawlOpts, ...overrides.crawlOpts },
      seedUrl,
      maxPages: overrides.maxPages ?? 10,
      watchState: overrides.watchState ?? watchState,
      saveActiveCheckpoint: async () => undefined,
    });

  it('returns null result when the page limit is hit', async () => {
    const out = await call({
      watchState: { results: [{ url: 'a' }, { url: 'b' }] },
      maxPages: 2,
    });
    assert.equal(out.result, null);
    assert.deepEqual(out.newLinks, []);
    assert.equal(out.shouldContinue, false);
  });

  it('skips on DNS lookup failure', async () => {
    fetchRawImpl = async () => {
      throw new PagehaulError(DNS_LOOKUP_FAILED, 'DNS lookup failed', { suggestion: 'check DNS' });
    };
    const out = await call();
    assert.equal(out.result.error.code, DNS_LOOKUP_FAILED);
    assert.equal(out.shouldContinue, true);
  });

  it('skips on timeout', async () => {
    fetchRawImpl = async () => {
      throw new PagehaulError(TIMEOUT_ERROR, 'timed out', { suggestion: 'raise --timeout' });
    };
    const out = await call();
    assert.equal(out.result.error.code, TIMEOUT_ERROR);
    assert.equal(out.shouldContinue, true);
  });

  it('skips on invalid URL', async () => {
    fetchRawImpl = async () => {
      throw new PagehaulError(INVALID_URL, 'bad url', { suggestion: 'fix url' });
    };
    const out = await call();
    assert.equal(out.result.error.code, INVALID_URL);
    assert.equal(out.shouldContinue, true);
  });

  it('generic fetch error becomes FETCH_ERROR', async () => {
    fetchRawImpl = async () => {
      throw new Error('connection refused');
    };
    const out = await call();
    assert.equal(out.result.error.code, 'FETCH_ERROR');
    assert.equal(out.shouldContinue, true);
  });

  it('skips WAF challenge pages', async () => {
    detectWafImpl = () => ({ detected: true, vendor: 'Cloudflare' });
    const out = await call();
    assert.equal(out.result.error.code, CONTENT_BLOCKED);
    assert.match(out.result.error.message, /Cloudflare/);
  });

  it('skips soft blocks', async () => {
    detectSoftBlockImpl = () => ({ detected: true, type: 'captcha' });
    const out = await call();
    assert.equal(out.result.error.code, CONTENT_BLOCKED);
    assert.match(out.result.error.message, /captcha/);
  });

  it('skips content shorter than 50 chars', async () => {
    fetchRawImpl = async () => ({ body: 'tiny', url: 'http://example.com/page', headers: {} });
    const out = await call();
    assert.equal(out.result.error.code, CONTENT_TOO_SHORT);
  });

  it('validates and filters extracted links (SSRF blocked dropped)', async () => {
    // crawl-page calls validateUrl SYNCHRONOUSLY (no await), so the mock throws sync
    // and crawl-page's try/catch drops the blocked link.
    validateUrlImpl = (u) => {
      if (u.includes('169.254.') || u.startsWith('javascript:')) {
        throw new PagehaulError(SSRF_BLOCKED, 'blocked');
      }
      return true;
    };
    const out = await call();
    assert.deepEqual(out.newLinks, ['http://example.com/keep']);
  });

  it('html format keeps raw content and extracts title + metadata', async () => {
    baseCrawlOpts.format = 'html';
    baseCrawlOpts.includeMetadata = true;
    const out = await call();
    assert.equal(out.result.content.includes('real content here'), true);
    assert.equal(out.result.title, 'Example');
    assert.equal(out.result.metadata.openGraph.title, 'OG Title');
    assert.equal(out.result.metadata.twitter.card, 'summary');
  });

  it('non-html format runs extractReadable for content', async () => {
    baseCrawlOpts.format = 'markdown';
    const out = await call();
    assert.equal(out.result.content, 'readable text');
  });
});

// ── cli-server.mjs: runSitemap / runExtract / runServer ─────────────────
describe('cli-server.mjs', () => {
  let runSitemap, runExtract, runServer;

  before(async () => {
    const mod = await import('../lib/cli-server.mjs');
    runSitemap = mod.runSitemap;
    runExtract = mod.runExtract;
    runServer = mod.runServer;
  });

  it('runSitemap writes sitemap URLs through the injectable sink', async () => {
    validateUrlImpl = (u) => true;
    sitemapResult = ['http://example.com/a', 'http://example.com/b'];
    sitemapDiscovered = null;
    const written = [];
    await runSitemap({ sitemap: 'http://example.com/sitemap.xml' }, (chunk) => {
      written.push(chunk);
      return true;
    });
    assert.equal(written.join(''), 'http://example.com/a\nhttp://example.com/b\n');
  });

  it('runSitemap reads merged.url when no sitemap given', async () => {
    validateUrlImpl = (u) => true;
    sitemapResult = ['http://example.com/a'];
    sitemapDiscovered = null;
    const written = [];
    await runSitemap({ url: 'http://example.com/sitemap.xml' }, (chunk) => {
      written.push(chunk);
      return true;
    });
    assert.equal(written.join(''), 'http://example.com/a\n');
  });

  it('runSitemap throws SSRF_BLOCKED for a blocked sitemap URL', async () => {
    validateUrlImpl = (u) => {
      if (u === 'http://blocked.internal/') throw new PagehaulError(SSRF_BLOCKED, 'blocked');
      return true;
    };
    await assert.rejects(
      runSitemap({ sitemap: 'http://blocked.internal/' }, () => undefined),
      (err) => err.code === SSRF_BLOCKED,
    );
  });

  it('runSitemap _sitemapFail on fetchSitemap throw', async () => {
    validateUrlImpl = (u) => true;
    sitemapResult = null;
    sitemapResultThrows = new Error('upstream down');
    sitemapDiscovered = null;
    const origExit = process.exit;
    process.exit = () => {
      throw new Error('process.exit stubbed');
    };
    try {
      await assert.rejects(
        runSitemap({ sitemap: 'http://example.com/sitemap.xml' }, () => undefined),
      );
    } finally {
      process.exit = origExit;
    }
  });

  it('runSitemap discovers via robots.txt then exits when nothing found', async () => {
    validateUrlImpl = (u) => true;
    sitemapResult = [];
    sitemapResultThrows = null;
    sitemapDiscovered = 'http://example.com/discovered.xml';
    const origExit = process.exit;
    process.exit = () => {
      throw new Error('process.exit stubbed');
    };
    try {
      await assert.rejects(
        runSitemap({ sitemap: 'http://example.com/sitemap.xml' }, () => undefined),
      );
    } finally {
      process.exit = origExit;
    }
  });

  it('runSitemap throws SSRF_BLOCKED when the discovered URL is blocked', async () => {
    validateUrlImpl = (u) => {
      if (u === 'http://example.com/discovered.xml')
        throw new PagehaulError(SSRF_BLOCKED, 'blocked');
      return true;
    };
    sitemapResult = [];
    sitemapResultThrows = null;
    sitemapDiscovered = 'http://example.com/discovered.xml';
    const origExit = process.exit;
    process.exit = () => {
      throw new Error('process.exit stubbed');
    };
    try {
      await assert.rejects(
        runSitemap({ sitemap: 'http://example.com/sitemap.xml' }, () => undefined),
        (err) => err.code === SSRF_BLOCKED,
      );
    } finally {
      process.exit = origExit;
    }
  });

  it('runExtract throws MISSING_FIELD without a url', async () => {
    await assert.rejects(runExtract({}), (err) => err.code === MISSING_FIELD);
  });

  it('runExtract throws LLM_REMOVED for llm-* flags', async () => {
    await assert.rejects(
      runExtract({ url: 'http://example.com/', 'llm-extract': true }),
      (err) => err.code === 'LLM_REMOVED',
    );
  });

  it('runExtract writes JSON through its injectable sink', async () => {
    validateUrlImpl = (u) => true;
    const calls = [];
    await runExtract({ url: 'http://example.com/page' }, (chunk) => {
      calls.push(chunk);
      return true;
    });
    const jsonChunk = calls.find((c) => {
      try {
        return JSON.parse(c).fields?.title === 'Example Page';
      } catch {
        return false;
      }
    });
    assert.ok(jsonChunk, 'runExtract did not write JSON with fields.title');
  });

  it('runServer forwards port/host to startServer', async () => {
    let received = null;
    startServerImpl = async (opts) => {
      received = opts;
    };
    await runServer({ port: 7717, host: '127.0.0.1' });
    assert.deepEqual(received, { port: 7717, host: '127.0.0.1' });
  });

  it('runServer uses env/default port and host when not provided', async () => {
    let received = null;
    startServerImpl = async (opts) => {
      received = opts;
    };
    delete process.env.PAGEHAUL_PORT;
    delete process.env.PAGEHAUL_HOST;
    await runServer({});
    assert.deepEqual(received, { port: 7717, host: '127.0.0.1' });
  });
});
