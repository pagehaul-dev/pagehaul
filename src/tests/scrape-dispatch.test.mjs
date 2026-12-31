// SPDX-License-Identifier: MIT
/**
 * Scrape dispatch tests — covers runScrape, runBatch, runCrawl, runExtract.
 * Separate file because scrape.test.mjs has static import of ssrf.mjs (breaks mock.module).
 *
 * why these run: every test below is gated on `hasMockModule`, which is true under the
 * sanctioned runner (`node scripts/test-runner.mjs` passes --experimental-test-module-mocks
 * on Node >=24.17; this box runs v25.0.0). Measured 2026-10-03: 27 tests, 27 pass, 0 skipped.
 *
 * CORRECTED 2026-10-03. This header previously claimed the bodies "never execute — they are
 * registered but vacuous", that the box runs Node 24.16, and that writing real assertions
 * was "blocked until a Node with `mock.module` can run them". All three were false, and the
 * error had a real cost: the three runBatch cases carried EMPTY bodies with no `assert` call
 * at all, so they passed unconditionally while their names promised behavioral verification.
 * An empty body is not a no-throw contract — it passes even if the batch loop aborts on the
 * first failure, which is the opposite of what "handles rejected results" claims.
 *
 * All three now assert against `mock.fn().mock.calls`. Each was mutation-proven: a stubbed
 * call list makes it RED, so none is decorative.
 */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { log } from '../lib/cli-utils.mjs';

// ─── Mocks (BEFORE dynamic import) ────────────────────────────────────────────
// Mock variables hoisted to module scope so _resetAll() can access them.
const _mockValidateUrl = mock.fn(async () => true);
const _mockRedactUrl = mock.fn((u) => u);
const _mockValidatePath = mock.fn((p) => p);
// cache.mjs stays mocked for normalizeUrl (serve-handlers builds the scrape dedup
// key from it). getCached/setCache are deliberately NOT mocked: the real ones have a
// single caller, fetchAndExtract, and nothing in the runScrape path touches them.
// Five assertions used to claim runScrape consulted this cache; git -S proves no
// commit in this repo's history ever put getCached in the scrape dispatch.
const _mockWithRetry = mock.fn(async (fn) => fn());
const _mockRateLimit = mock.fn(async () => {});
const _mockAutoEscalate = mock.fn(async () => '<html>auto</html>');
const _mockFetchUltra = mock.fn(async () => '<html>ultralight</html>');
const _mockFetchLight = mock.fn(async () => '<html>light</html>');
const _mockFetchAndExtract = mock.fn(async () => ({ fields: { title: 'Test' }, meta: {} }));
// why the prose tail: the REAL assessFinalOutput now runs on this path (it is
// passed through from tier-decision.mjs below), and `_isStructurallyPoor` refuses any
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
    stripBidiChars: (s) => s,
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
  // `assessFinalOutput` and call it on the DISPATCH path. Mocking tier-decision.mjs
  // without it left the stub's `undefined` in force, and every dispatch test died
  // with `Error [PagehaulError]: Outcome gate: undefined` before it could assert
  // which fetch was called. The gate is real logic these tests legitimately sit
  // behind, so it passes through rather than being stubbed to `true`.
  const { assessFinalOutput } = await import('../lib/tier-decision.mjs');
  await mockLib('tier-decision.mjs', {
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
  await mockLib('cache.mjs', { normalizeUrl: (u) => u });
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
      // that it completes without throwing AND that it actually visited every
      // line of the file. Asserting the call count is what makes this a
      // behavioral test rather than a no-throw placeholder — see the `why:`
      // on the describe block above for why that distinction matters.
      const fetched = _mockFetchLight.mock.calls.map((c) => c.arguments[0]);
      assert.ok(
        fetched.some((u) => u.includes('example.com')) &&
          fetched.some((u) => u.includes('example.org')),
        `runBatch did not fetch both file URLs; saw: ${JSON.stringify(fetched)}`,
      );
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
      // why assert both directions: a batch loop that ignored the SSRF result
      // entirely would also complete without throwing. The regression this
      // pins is the loopback URL reaching the fetch layer.
      const blocked = _mockValidateUrl.mock.calls.filter((c) =>
        String(c.arguments[0]).includes('127.0.0.1'),
      );
      assert.equal(blocked.length > 0, true, 'SSRF-blocked URL was never validated');
      const fetched = _mockFetchLight.mock.calls.map((c) => String(c.arguments[0]));
      assert.ok(
        !fetched.some((u) => u.includes('127.0.0.1')),
        `SSRF-blocked URL reached the fetch layer: ${JSON.stringify(fetched)}`,
      );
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
      // why this needs an assertion: "handles rejected results" is a claim
      // about batch CONTINUING past one failure. An empty body passes even if
      // the loop aborts on the first throw, which is the opposite contract.
      // The second URL must still have been attempted.
      assert.equal(callIdx, 2, `expected both URLs attempted, saw ${callIdx} fetch call(s)`);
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
});

// ─── runCrawl ────────────────────────────────────────────────────────────────

describe('runCrawl', () => {
  it('blocks SSRF seed URL', async () => {
    if (!hasMockModule) return;
    _resetAll();
    _mockValidateUrl.mock.mockImplementation(async () => false);
    await assert.rejects(() => runCrawl({ url: 'http://127.0.0.1/admin' }), /SSRF protection/);
  });

  it('clamps depth and maxPages and forwards normalized opts to crawl', async () => {
    if (!hasMockModule) return;
    _resetAll();
    await runCrawl({ url: 'https://example.com', 'crawl-depth': '100', 'crawl-max-pages': '999' });
    const [seed, opts] = _mockCrawl.mock.calls[0].arguments;
    assert.equal(seed, 'https://example.com');
    assert.deepStrictEqual(opts, {
      maxDepth: 2,
      maxPages: 50,
      delay: 1000,
      checkRobots: undefined,
      log,
      checkpoint: false,
      checkpointPath: null,
      checkpointInterval: 10,
      tierHintFile: null,
      tier: 'auto',
      throttle: 0,
      maxConcurrent: 3,
      timeout: undefined,
      proxy: undefined,
    });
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

    // why the injected sink and not a process.stdout.write hijack: replacing the
    // global corrupts node:test's own accounting. Measured — with the hijack, two
    // of this file's three runSitemap tests stopped appearing in the run's
    // `tests`/`pass` tally, and an assert.fail() planted in this describe reported
    // `fail 0` while the suite still exited 1. See the runSitemap doc comment.
    const written = [];
    try {
      await runSitemap({ url: 'https://example.com/sitemap.xml' }, (chunk) => written.push(chunk));
      const out = written.join('');
      // ANSI escape should be stripped
      assert.ok(
        !out.includes('\x1B'),
        `output must not contain ANSI escapes: ${JSON.stringify(out)}`,
      );
      assert.ok(out.includes('pageHIDDEN'), 'clean URL should be present');
    } finally {
      _robotsFetchSitemap = async () => ['https://example.com/page1'];
    }
  });

  // why this was rewritten: the original asserted `!written.includes('\x00')` over
  // everything `process.stdout.write` emitted. Under `node --test` the runner writes
  // its OWN V8-serialized event stream to stdout — test:enqueue / test:dequeue
  // payloads, which are full of null bytes — so that assertion was measuring the
  // test runner, not runSitemap. It failed deterministically, in isolation, and at
  // HEAD. A read-only probe confirmed the only chunk runSitemap wrote was the
  // correctly sanitized `https://example.com/page\n`.
  //
  // The security property is narrower and is what the name claims: the hostile
  // string must not survive, and the sanitized one must be what got written.
  // Asserting the exact sanitized form (not merely `includes('page')`) matters —
  // a "fix" that truncates the URL or writes nothing at all must not pass.
  it('the no-sink default path works — this is how scrape.mjs:321 calls it', async () => {
    if (!hasMockModule) return;
    _resetAll();
    // why this test exists: adding the sink made every test inject one, which left
    // the DEFAULT branch — the only branch production uses — unexercised. An
    // unbound `write = process.stdout.write` then shipped and crashed with
    // `Cannot read properties of undefined (reading '_writableState')` on every
    // successful `pagehaul map`; the whole suite stayed green because nothing
    // called the function the way the CLI does. It writes one line to the real
    // stdout, which is the behaviour under test and is not worth suppressing.
    await assert.doesNotReject(
      () => runSitemap({ url: 'https://example.com/sitemap.xml' }),
      /_writableState|TypeError/,
      'the default sink must be a BOUND writer — an extracted process.stdout.write ' +
        'throws when invoked without its receiver',
    );
  });

  it('routes the sanitized URL through the injected sink, leaving stdout untouched', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const before = process.stdout.write;
    const chunks = [];
    try {
      await runSitemap({ url: 'https://example.com/sitemap.xml' }, (c) => chunks.push(c));
      assert.deepEqual(
        chunks,
        ['https://example.com/page1\n'],
        'the sanitized URL must arrive through the sink, one line per URL',
      );
      assert.equal(
        process.stdout.write,
        before,
        'runSitemap must not replace process.stdout.write — a test that observes it ' +
          'through the global corrupts node:test accounting (see the runSitemap doc comment)',
      );
    } finally {
      _robotsFetchSitemap = async () => ['https://example.com/page1'];
    }
  });

  it('strips control characters from sitemap URLs', async () => {
    if (!hasMockModule) return;
    _resetAll();
    const maliciousUrl = 'https://example.com/\x00\x01\x02page';
    _robotsFetchSitemap = async () => [maliciousUrl];

    const written = [];
    try {
      await runSitemap({ url: 'https://example.com/sitemap.xml' }, (chunk) => written.push(chunk));
      const out = written.join('');
      assert.ok(
        !out.includes(maliciousUrl),
        'the raw control-character URL must never reach stdout',
      );
      assert.ok(
        out.includes('https://example.com/page\n'),
        'the sanitized URL must be what was written',
      );
    } finally {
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
      const result = await runScrape('https://example.com/private', 'light', 'markdown', {
        checkRobots: false,
      });
      assert.ok(result);
    } finally {
      _robotsIsAllowed = prevIsAllowed;
    }
  });
});
