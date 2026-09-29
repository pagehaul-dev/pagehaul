// SPDX-License-Identifier: MIT
/**
 * Scrape dispatch tests — covers runScrape, runBatch, runCrawl, runExtract.
 * Separate file because scrape.test.mjs has static import of ssrf.mjs (breaks mock.module).
 *
 * GAP: every test below is gated on `hasMockModule`, so on Node <24.17 (this box runs
 * 24.16) the bodies never execute — they are registered but vacuous. The runBatch cases
 * assert a no-throw contract only; they previously carried `assert.ok(true)` placeholders
 * that could never fail while the test names promised behavioral verification. Writing
 * real assertions here is blocked until a Node with `mock.module` can run them: an
 * assertion nobody can execute is unverified code, which is worse than an honest
 * no-throw test. Upgrade path: on Node >=24.17, assert against `mock.fn` `.mock.calls`
 * (e.g. that the loopback URL in the SSRF case never reached the fetch layer).
 */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// ─── Mocks (BEFORE dynamic import) ────────────────────────────────────────────
// Mock variables hoisted to module scope so _resetAll() can access them.
const _mockValidateUrl = mock.fn(async () => true);
const _mockRedactUrl = mock.fn((u) => u);
const _mockValidatePath = mock.fn((p) => p);
const _mockGetCached = mock.fn(() => null);
const _mockSetCache = mock.fn();
const _mockWithRetry = mock.fn(async (fn) => fn());
const _mockRateLimit = mock.fn(async () => {});
const _mockAutoEscalate = mock.fn(async () => '<html>auto</html>');
const _mockFetchUltra = mock.fn(async () => '<html>ultralight</html>');
const _mockFetchLight = mock.fn(async () => '<html>light</html>');
const _mockFetchAndExtract = mock.fn(async () => ({ fields: { title: 'Test' }, meta: {} }));
// why the prose tail: the REAL assessFinalOutput now runs on this path (it is
// passed through from engine.mjs below), and `_isStructurallyPoor` refuses any
// payload under 3 non-empty lines without one >80-char sentence. The old stub
// returned a 25-char string that the gate correctly rejected with `too-short`,
// so the dispatch assertion never ran. The marker word stays in the payload so
// `result.includes('light')` / `includes('auto')` still mean what they said.
const _PROSE = 'Fixture prose so the real outcome gate sees structurally real content. '.repeat(2);
const _mockFormatOutput = mock.fn((html, url, format) =>
  Promise.resolve(`[${format}] ${html.slice(0, 30)}\n\n${_PROSE}`),
);
// robots.mjs is mocked, and a mocked module namespace is FROZEN — these tests
// used to reassign `robotsMock.isAllowed` / `.fetchSitemap`, which now throws
// "Cannot assign to read only property". The mock delegates to these bindings
// so a test assigns here instead.
let _robotsIsAllowed = () => true;
let _robotsFetchSitemap = async () => ['https://example.com/page1'];

const _mockCrawl = mock.fn(async function* () {
  yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
});

import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let runScrape, runBatch, runCrawl, runExtract, runSitemap;
if (hasMockModule) {
  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl: _mockValidateUrl,
    validateFinalUrl: mock.fn(async () => true),
    validateRedirectUrl: mock.fn(async () => true),
    stripUrlCredentials: mock.fn((u) => u),
    redactUrl: _mockRedactUrl,
    clearDnsCache: mock.fn(),
    validatePath: _mockValidatePath,
    validateHeader: mock.fn(() => true),
    ssrfBlockedError: mock.fn((u) => `URL blocked by SSRF protection — ${u}`),
    // why not a no-op: runScrape's entry guard is assertUrlSafe (cli-handlers.mjs:75),
    // NOT validateUrl. A no-op mock silently unlocked every URL, so the two SSRF
    // tests below "passed" by never being challenged. Mirror the real contract
    // (ssrf.mjs:353) so a test that flips _mockValidateUrl to false sees the throw.
    assertUrlSafe: async (u) => {
      if (!(await _mockValidateUrl(u))) throw new Error(`URL blocked by SSRF protection — ${u}`);
    },
  });

  // Same trap, next module: cli-handlers.mjs:13 and lib/scrape.mjs:8 both import
  // `assessFinalOutput` and call it on the DISPATCH path. Mocking engine.mjs
  // without it left the stub's `undefined` in force, and every dispatch test died
  // with `Error [PagehaulError]: Outcome gate: undefined` before it could assert
  // which fetch was called. The gate is real logic these tests legitimately sit
  // behind, so it passes through rather than being stubbed to `true`.
  const { assessFinalOutput } = await import('../lib/engine.mjs');
  await mockLib('engine.mjs', {
    assessFinalOutput,
    TIER_FETCH: {
      ultralight: _mockFetchUltra,
      light: _mockFetchLight,
      balanced: mock.fn(async () => '<html>balanced</html>'),
      heavy: mock.fn(async () => '<html>heavy</html>'),
    },
    autoEscalate: _mockAutoEscalate,
    getRetryCount: (tier) => (['ultralight', 'light'].includes(tier) ? 2 : 1),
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
  await mockLib('cache.mjs', {
    getCached: _mockGetCached,
    setCache: _mockSetCache,
    normalizeUrl: (u) => u,
  });
  await mockLib('format.mjs', {
    formatOutput: _mockFormatOutput,
  });
  await mockLib('retry.mjs', {
    withRetry: _mockWithRetry,
    rateLimit: _mockRateLimit,
  });
  await mockLib('browser.mjs', {
    extractFromContext: mock.fn(async () => ({ content: '<html>pool</html>' })),
    triggerShutdown: mock.fn(),
    BALANCED_BLOCK_PATTERNS: [],
    HEAVY_BLOCK_PATTERNS: [],
    getAbortSignal: () => ({ aborted: false }),
    _trackBrowser: mock.fn(),
    _untrackBrowser: mock.fn(),
  });
  await mockLib('browser-pool.mjs', {
    createBrowserPool: mock.fn(async () => ({
      borrow: mock.fn(async () => ({})),
      return: mock.fn(async () => {}),
      close: mock.fn(async () => {}),
    })),
    closeBrowserPool: mock.fn(async () => {}),
  });
  await mockLib('extract.mjs', {
    fetchAndExtract: _mockFetchAndExtract,
  });
  await mockLib('proxy.mjs', {
    loadProxyList: mock.fn(() => []),
    createRotator: mock.fn(() => ({ next: () => null })),
    redactProxy: mock.fn((p) => p || 'none'),
    getEnvProxy: mock.fn(() => null),
  });
  await mockLib('config.mjs', {
    loadConfig: () => ({}),
  });
  await mockLib('robots.mjs', {
    fetchRobotsTxt: mock.fn(async () => ({ rules: {} })),
    isAllowed: (...a) => _robotsIsAllowed(...a),
    fetchSitemap: (...a) => _robotsFetchSitemap(...a),
  });
  await mockLib('checkpoint.mjs', {
    createCheckpointPath: () => '/tmp/test-cp.json',
    hasCheckpoint: () => false,
  });
  mock.module('node:child_process', {
    exports: { execFileSync: mock.fn() },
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

  {
    ({ runScrape, runBatch, runCrawl, runExtract, runSitemap } =
      await import('../lib/cli-handlers.mjs'));
  }
}

function _resetAll() {
  _mockValidateUrl.mock.resetCalls();
  _mockValidateUrl.mock.mockImplementation(async () => true);
  _mockGetCached.mock.resetCalls();
  _mockGetCached.mock.mockImplementation(() => null);
  _mockSetCache.mock.resetCalls();
  _mockWithRetry.mock.resetCalls();
  _mockWithRetry.mock.mockImplementation(async (fn) => fn());
  _mockRateLimit.mock.resetCalls();
  _mockAutoEscalate.mock.resetCalls();
  _mockAutoEscalate.mock.mockImplementation(async () => '<html>auto</html>');
  _mockFetchUltra.mock.resetCalls();
  _mockFetchLight.mock.resetCalls();
  _mockFetchAndExtract.mock.resetCalls();
  _mockFetchAndExtract.mock.mockImplementation(async () => ({
    fields: { title: 'Test' },
    meta: {},
  }));
  _mockFormatOutput.mock.resetCalls();
  _mockCrawl.mock.resetCalls();
  _mockCrawl.mock.mockImplementation(async function* () {
    yield { url: 'https://example.com', html: '<p>ok</p>', depth: 0, links: [] };
  });
}

// ─── runScrape ───────────────────────────────────────────────────────────────

describe('runScrape', () => {
  it('throws on non-http URL', async () => {
    if (!hasMockModule) return;
    await assert.rejects(() => runScrape('ftp://example.com', 'light', 'markdown'), /valid URL/);
  });

  it('normalizes scheme-less bare hostnames to http:// before fetch', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const result = await runScrape('httpbin.org/html', 'ultralight', 'markdown');
    assert.ok(result.includes('ultralight'));
    // TIER_FETCH receives the normalized URL, not the bare hostname (CRITICAL-1)
    assert.equal(_mockFetchUltra.mock.calls[0].arguments[0], 'http://httpbin.org/html');
  });

  it('rejects SSRF-blocked URL', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockValidateUrl.mock.mockImplementation(async () => false);
    await assert.rejects(
      () => runScrape('http://127.0.0.1/admin', 'light', 'markdown'),
      /SSRF protection/,
    );
  });

  it('returns cached content on HIT', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockGetCached.mock.mockImplementation(() => 'CACHED_CONTENT');
    const result = await runScrape('https://example.com', 'light', 'markdown');
    assert.equal(result, 'CACHED_CONTENT');
    assert.equal(_mockWithRetry.mock.callCount(), 0, 'should not fetch on cache hit');
  });

  it('skips cache when noCache=true', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockGetCached.mock.mockImplementation(() => 'CACHED_CONTENT');
    const result = await runScrape('https://example.com', 'light', 'markdown', { noCache: true });
    assert.notEqual(result, 'CACHED_CONTENT');
    assert.equal(_mockWithRetry.mock.callCount(), 1, 'should fetch when noCache=true');
  });

  it('enforces tier cap', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await assert.rejects(
      () => runScrape('https://example.com', 'heavy', 'markdown', { maxTierIdx: 1 }),
      /exceeds profile cap/,
    );
  });

  it('auto mode uses autoEscalate', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const result = await runScrape('https://example.com', 'auto', 'markdown');
    assert.equal(_mockAutoEscalate.mock.callCount(), 1);
    assert.ok(result.includes('auto'));
  });

  it('explicit tier calls TIER_FETCH', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const result = await runScrape('https://example.com', 'light', 'markdown');
    assert.equal(_mockFetchLight.mock.callCount(), 1);
    assert.ok(result.includes('light'));
  });

  it('throws on unknown tier', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await assert.rejects(
      () => runScrape('https://example.com', 'turbo', 'markdown'),
      /Unknown tier/,
    );
  });

  it('HTTP tiers get retry count=2', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await runScrape('https://example.com', 'light', 'markdown');
    assert.equal(_mockWithRetry.mock.calls[0].arguments[2], 2);
  });

  it('browser tiers get retry count=1', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await runScrape('https://example.com', 'balanced', 'markdown');
    assert.equal(_mockWithRetry.mock.calls[0].arguments[2], 1);
  });

  it('writes output to file via --out', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const tmpFile = path.join(os.tmpdir(), `pagehaul-test-${Date.now()}.md`);
    try {
      await runScrape('https://example.com', 'light', 'markdown', { out: tmpFile });
      assert.ok(fs.existsSync(tmpFile));
      const content = fs.readFileSync(tmpFile, 'utf8');
      assert.ok(content.includes('light'));
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore cleanup error */
      }
    }
  });

  it('formats and caches output', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await runScrape('https://example.com', 'light', 'json');
    assert.equal(_mockFormatOutput.mock.callCount(), 1);
    assert.equal(_mockSetCache.mock.callCount(), 1);
  });

  it('error path logs and rethrows', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockAutoEscalate.mock.mockImplementation(async () => {
      throw new Error('network timeout');
    });
    await assert.rejects(
      () => runScrape('https://example.com', 'auto', 'markdown'),
      /network timeout/,
    );
  });
});

// ─── runBatch ────────────────────────────────────────────────────────────────

describe('runBatch', () => {
  it('processes URLs from file', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const tmpFile = path.join(os.tmpdir(), `pagehaul-batch-${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, 'https://example.com\nhttps://example.org\n');
    try {
      await runBatch(tmpFile, { tier: 'light', format: 'markdown' });
      // runBatch writes to stdout via process.stdout.write; the contract is
      // that it completes without throwing.
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore cleanup error */
      }
    }
  });

  it('does not throw when a URL is SSRF-blocked', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockValidateUrl.mock.mockImplementation(async (url) => {
      return !url.includes('127.0.0.1');
    });
    const tmpFile = path.join(os.tmpdir(), `pagehaul-batch-ssrf-${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, 'https://example.com\nhttp://127.0.0.1/admin\n');
    try {
      await runBatch(tmpFile, { tier: 'light', format: 'markdown' });
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore cleanup error */
      }
    }
  });

  it('handles rejected results', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockWithRetry.mock.mockImplementation(async (fn) => {
      const result = await fn();
      return result;
    });
    // First call succeeds, second throws
    let callIdx = 0;
    _mockFetchLight.mock.mockImplementation(async () => {
      callIdx++;
      if (callIdx === 2) throw new Error('fetch failed');
      return '<html>ok</html>';
    });
    const tmpFile = path.join(os.tmpdir(), `pagehaul-batch-err-${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, 'https://example.com\nhttps://fail.example.com\n');
    try {
      await runBatch(tmpFile, { tier: 'light', format: 'markdown' });
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore cleanup error */
      }
    }
  });
});

// ─── runExtract ──────────────────────────────────────────────────────────────

describe('runExtract', () => {
  it('throws on missing URL', async () => {
    if (!hasMockModule) return;
    await assert.rejects(() => runExtract({ extract: 'title=h1|text' }), /URL is required/);
  });

  it('blocks SSRF URLs', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockValidateUrl.mock.mockImplementation(async () => false);
    await assert.rejects(
      () => runExtract({ url: 'http://127.0.0.1/admin', extract: 'title=h1|text' }),
      /SSRF protection/,
    );
  });

  it('returns cached content', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const cached = JSON.stringify({ fields: { title: 'Cached' } });
    _mockGetCached.mock.mockImplementation(() => cached);
    await runExtract({ url: 'https://example.com', extract: 'title=h1|text' });
    assert.equal(_mockFetchAndExtract.mock.callCount(), 0, 'should not fetch on cache hit');
  });

  it('fetches and formats JSON', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await runExtract({ url: 'https://example.com', extract: 'title=h1|text' });
    assert.equal(_mockFetchAndExtract.mock.callCount(), 1);
    assert.equal(_mockSetCache.mock.callCount(), 1);
  });
});

// ─── runCrawl ────────────────────────────────────────────────────────────────

describe('runCrawl', () => {
  it('blocks SSRF seed URL', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockValidateUrl.mock.mockImplementation(async () => false);
    await assert.rejects(() => runCrawl({ url: 'http://127.0.0.1/admin' }), /SSRF protection/);
  });

  it('clamps depth and maxPages without throwing', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await runCrawl({ url: 'https://example.com', 'crawl-depth': '100', 'crawl-max-pages': '999' });
  });

  it('handles crawl errors', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockCrawl.mock.mockImplementation(async function* () {
      throw new Error('crawl crashed');
      yield undefined; // eslint-disable-line no-unreachable -- generator must have yield
    });
    const prevExitCode = process.exitCode;
    await runCrawl({ url: 'https://example.com' });
    assert.equal(process.exitCode, 1, 'should set exitCode=1 on crawl error');
    process.exitCode = prevExitCode; // restore
  });
});

// ─── runSitemap ──────────────────────────────────────────────────────────────

describe('runSitemap', () => {
  it('blocks SSRF URLs', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockValidateUrl.mock.mockImplementation(async () => false);
    await assert.rejects(
      () => runSitemap({ url: 'http://127.0.0.1/sitemap.xml' }),
      /SSRF protection/,
    );
  });

  it('strips ANSI escape codes from sitemap URLs', async () => {
    if (!hasMockModule) return;
    _resetAll();
    // why: attacker-controlled sitemap could inject terminal escape sequences
    const maliciousUrl = 'https://example.com/page\x1B[31mHIDDEN\x1B[0m';
    // Mock fetchSitemap to return ANSI-injected URL
    _robotsFetchSitemap = async () => [maliciousUrl];

    const output = [];
    const origWrite = process.stdout.write;
    process.stdout.write = (data) => {
      output.push(data);
      return true;
    };
    try {
      await runSitemap({ url: 'https://example.com/sitemap.xml' });
      const written = output.join('');
      // ANSI escape should be stripped
      assert.ok(
        !written.includes('\x1B'),
        `output must not contain ANSI escapes: ${JSON.stringify(written)}`,
      );
      assert.ok(written.includes('pageHIDDEN'), 'clean URL should be present');
    } finally {
      process.stdout.write = origWrite;
      _robotsFetchSitemap = async () => ['https://example.com/page1'];
    }
  });

  it('strips control characters from sitemap URLs', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const maliciousUrl = 'https://example.com/\x00\x01\x02page';
    _robotsFetchSitemap = async () => [maliciousUrl];

    const output = [];
    const origWrite = process.stdout.write;
    process.stdout.write = (data) => {
      output.push(data);
      return true;
    };
    try {
      await runSitemap({ url: 'https://example.com/sitemap.xml' });
      const written = output.join('');
      assert.ok(!written.includes('\x00'), 'output must not contain null bytes');
      assert.ok(written.includes('page'), 'clean URL should be present');
    } finally {
      process.stdout.write = origWrite;
      _robotsFetchSitemap = async () => ['https://example.com/page1'];
    }
  });
});

// ─── runScrape checkRobots ──────────────────────────────────────────────────

describe('runScrape checkRobots', () => {
  it('blocks URL disallowed by robots.txt', async () => {
    if (!hasMockModule) return;
    _resetAll();
    // why: mock isAllowed to return false — robots.txt disallows this URL
    _robotsIsAllowed = () => false;
    try {
      await assert.rejects(
        () => runScrape('https://example.com/private', 'light', 'markdown', { checkRobots: true }),
        /Blocked by robots\.txt/,
      );
    } finally {
      _robotsIsAllowed = () => true;
    }
  });

  it('allows URL permitted by robots.txt', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _robotsIsAllowed = () => true;
    const result = await runScrape('https://example.com/public', 'light', 'markdown', {
      checkRobots: true,
    });
    assert.ok(result, 'should return content for allowed URL');
  });

  it('skips robots check when checkRobots is false', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const prevIsAllowed = _robotsIsAllowed;
    _robotsIsAllowed = () => false;
    try {
      // should NOT throw even though robots disallows — checkRobots is false
      const result = await runScrape('https://example.com/private', 'light', 'markdown');
      assert.ok(result);
    } finally {
      _robotsIsAllowed = prevIsAllowed;
    }
  });
});
