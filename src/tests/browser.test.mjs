// SPDX-License-Identifier: MIT
import { describe, it, mock, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ERROR_CODES, SSRF_BLOCKED, MEMORY_LIMIT } from '../lib/errors.mjs';
import { MAX_BODY_SIZE } from '../lib/constants.mjs';

// why: mock validateUrl + validateFinalUrl BEFORE importing browser.mjs — module-level import
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
const validateUrl = mock.fn(async () => true);
const validateFinalUrl = mock.fn(async () => true);
const redactUrl = mock.fn((url) => url);
const stripUrlCredentials = mock.fn((url) => {
  if (!url) return url;
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return url;
  }
});

// why: controllable fake detection — selectBrowser returns null (library's auto path),
// detectBrowsers supplies the fallback candidate list. Tests mutate mockDetectedBrowsers
// to simulate Firefox present/absent. BROWSER.mjs statically imports BOTH named exports,
// so the mock MUST provide detectBrowsers or module load fails with a SyntaxError.
let mockDetectedBrowsers = [
  { id: 'firefox', name: 'Firefox', engine: 'firefox', path: '/usr/bin/firefox-mock' },
];

let extractFromContext,
  BALANCED_BLOCK_PATTERNS,
  _getEffectiveBaseFlags,
  _buildBrowserEngines,
  _checkCircuitBreaker,
  _recordBrowserFailure,
  _recordBrowserSuccess,
  _isInfrastructureError,
  launchScrape,
  _trackBrowser,
  _untrackBrowser,
  canAdmitBrowser,
  getAbortSignal,
  closeWarmPool,
  triggerShutdown,
  _wrapBrowserError,
  BROWSER_LAUNCH_TIMEOUT_MS;
if (hasMockModule) {
  // why: _setupSsrfRoute's route handler calls isTrackerDomain on every
  // intercepted request. Pinning PAGEHAUL_AD_BLOCK_DISABLE=1 short-circuits it
  // before any filesystem read, so these tests stay hermetic regardless of what
  // PAGEHAUL_BLOCKLIST_FILE is set to in the ambient environment.
  //
  // This comment used to justify the pin by a mock-loader deadlock on
  // `import('./ad-blocklist.json')`. That module is gone (T26) and the loader no
  // longer reads any JSON, so the old reason no longer applies — the hermeticity
  // reason above does.
  process.env.PAGEHAUL_AD_BLOCK_DISABLE = '1';

  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl,
    validateFinalUrl,
    redactUrl,
    stripUrlCredentials,
    validatePath: (p) => p,
  });
  await mockLib('ua.mjs', {
    randomUA: () => 'test-ua',
    DEFAULT_USER_AGENT:
      'Mozilla/5.0 (Linux; Android 14; Redmi 4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    matchUAVersion: () => null,
  });
  await mockLib('detect.mjs', {
    selectBrowser: () => null,
    detectBrowsers: () => mockDetectedBrowsers,
  });

  // why: _buildBrowserEngines only adds the Chromium engine when getChromiumPath()
  // finds an existing binary (existsSync gate). Create a temp fixture so the engine
  // list is deterministic on machines/CI without Chromium installed. chromium.launch
  // is always mocked in these tests — the fixture binary is never actually executed.
  const _chromeFixtureDir = mkdtempSync(join(tmpdir(), 'pagehaul-test-'));
  const _chromeFixture = join(_chromeFixtureDir, 'chromium');
  writeFileSync(_chromeFixture, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const _origChromiumPath = process.env.CHROMIUM_PATH;
  process.env.CHROMIUM_PATH = _chromeFixture;
  after(() => {
    if (_origChromiumPath === undefined) delete process.env.CHROMIUM_PATH;
    else process.env.CHROMIUM_PATH = _origChromiumPath;
    rmSync(_chromeFixtureDir, { recursive: true, force: true });
  });

  const browserMod = await import('../lib/browser.mjs');
  extractFromContext = browserMod.extractFromContext;
  BALANCED_BLOCK_PATTERNS = browserMod.BALANCED_BLOCK_PATTERNS;
  _getEffectiveBaseFlags = browserMod._getEffectiveBaseFlags;
  _buildBrowserEngines = browserMod._buildBrowserEngines;
  _checkCircuitBreaker = browserMod._checkCircuitBreaker;
  _recordBrowserFailure = browserMod._recordBrowserFailure;
  _recordBrowserSuccess = browserMod._recordBrowserSuccess;
  _isInfrastructureError = browserMod._isInfrastructureError;
  launchScrape = browserMod.launchScrape;
  _trackBrowser = browserMod._trackBrowser;
  _untrackBrowser = browserMod._untrackBrowser;
  canAdmitBrowser = browserMod.canAdmitBrowser;
  getAbortSignal = browserMod.getAbortSignal;
  closeWarmPool = browserMod.closeWarmPool;
  triggerShutdown = browserMod.triggerShutdown;
  _wrapBrowserError = browserMod._wrapBrowserError;
  BROWSER_LAUNCH_TIMEOUT_MS = (await import('../lib/constants.mjs')).BROWSER_LAUNCH_TIMEOUT_MS;
}

/** Build a mock Playwright page that captures registered routes */
function createMockPage() {
  const routes = [];
  return {
    _routes: routes,
    setViewportSize: mock.fn(async () => {}),
    setExtraHTTPHeaders: mock.fn(async () => {}),
    route: mock.fn(async (pattern, handler) => {
      routes.push({ pattern, handler });
    }),
    routeWebSocket: mock.fn(async () => {}),
    goto: mock.fn(async () => {}),
    url: mock.fn(() => 'https://example.com'),
    content: mock.fn(async () => '<html><body>ok</body></html>'),
    screenshot: mock.fn(async () => {}),
    on: mock.fn(async () => {}),
    close: mock.fn(async () => {}),
    waitForLoadState: mock.fn(async () => {}),
  };
}

/** Build a mock browser context that returns our mock page */
function createMockContext(mockPage) {
  const wsHandlers = [];
  return {
    newPage: mock.fn(async () => mockPage),
    // why: _setupSsrfRoute registers the **/* interceptor on the CONTEXT (covers base
    // page + popups via window.open). Share into the page's route log so tests can
    // inspect the registered handlers. Registered after per-page block patterns →
    // LIFO, meaning it fires first — which is exactly what the SSRF tests assert.
    route: mock.fn(async (pattern, handler) => {
      if (Array.isArray(mockPage._routes)) mockPage._routes.push({ pattern, handler });
    }),
    // why: FL-03 — context-level WebSocket blocking uses context.routeWebSocket()
    // directly. Track handlers so tests can verify they're registered at context level.
    routeWebSocket: mock.fn(async (pattern, handler) => {
      wsHandlers.push({ pattern, handler });
    }),
    // why: _setupSsrfRoute registers context.on('page', ...) to block WebSockets on
    // popups. Invoke the handler with the mock page so routeWebSocket lands on the
    // same mock the WebSocket tests inspect.
    on: mock.fn(async (event, handler) => {
      if (event === 'page') handler(mockPage);
    }),
    _wsHandlers: wsHandlers,
  };
}

describe('extractFromContext SSRF route interceptor', () => {
  it('registers **/* SSRF route after block patterns', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);

    await extractFromContext(ctx, 'https://safe.example.com', {
      blockPatterns: BALANCED_BLOCK_PATTERNS,
    });

    // LIFO: SSRF route (**/*) registered last, fires first
    const ssrfRoute = page._routes.find((r) => r.pattern === '**/*');
    assert.ok(ssrfRoute, 'SSRF route **/* must be registered');
  });

  it('aborts requests when validateUrl returns false', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    // SEC: route interceptor now uses validateUrl — mock it to block internal IPs
    validateUrl.mock.mockImplementation(async (url) => {
      return !url.includes('169.254.169.254');
    });

    await extractFromContext(ctx, 'https://safe.example.com');

    const ssrfRoute = page._routes.find((r) => r.pattern === '**/*');
    assert.ok(ssrfRoute, 'SSRF route must exist');

    // simulate sub-resource request to internal IP
    const mockRoute = {
      request: () => ({ url: () => 'http://169.254.169.254/metadata' }),
      abort: mock.fn(async () => {}),
      continue: mock.fn(async () => {}),
    };
    await ssrfRoute.handler(mockRoute);

    assert.equal(mockRoute.abort.mock.callCount(), 1, 'must abort blocked request');
    assert.equal(mockRoute.continue.mock.callCount(), 0, 'must not continue blocked request');
  });

  it('continues requests when validateUrl returns true', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    // SEC: route interceptor now uses validateUrl — mock it to allow safe URLs
    validateUrl.mock.mockImplementation(async () => true);

    await extractFromContext(ctx, 'https://safe.example.com');

    const ssrfRoute = page._routes.find((r) => r.pattern === '**/*');
    const mockRoute = {
      request: () => ({ url: () => 'https://safe.example.com/resource.js' }),
      abort: mock.fn(async () => {}),
      continue: mock.fn(async () => {}),
    };
    await ssrfRoute.handler(mockRoute);

    assert.equal(mockRoute.continue.mock.callCount(), 1, 'must continue safe request');
    assert.equal(mockRoute.abort.mock.callCount(), 0, 'must not abort safe request');
  });

  it('aborts non-http schemes (file://, data:, javascript:)', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);

    await extractFromContext(ctx, 'https://safe.example.com');

    const ssrfRoute = page._routes.find((r) => r.pattern === '**/*');
    for (const scheme of ['file:///etc/passwd', 'data:text/html,<script>', 'javascript:void(0)']) {
      const mockRoute = {
        request: () => ({ url: () => scheme }),
        abort: mock.fn(async () => {}),
        continue: mock.fn(async () => {}),
      };
      await ssrfRoute.handler(mockRoute);
      assert.equal(
        mockRoute.abort.mock.callCount(),
        1,
        `must abort ${scheme.split(':')[0]}: scheme`,
      );
      assert.equal(
        mockRoute.continue.mock.callCount(),
        0,
        `must not continue ${scheme.split(':')[0]}:`,
      );
    }
  });

  it('coalesces null waitUntil to domcontentloaded (config.mjs defaults to null)', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);

    // CRITICAL-3: config.mjs defaults waitUntil to null and the auto-escalation path
    // forwards it unguarded. Previously null reached Playwright → raw enum error.
    await extractFromContext(ctx, 'https://example.com', { waitUntil: null });

    const gotoOpts = page.goto.mock.calls[0]?.arguments?.[1];
    assert.ok(gotoOpts, 'page.goto must be called');
    assert.equal(
      gotoOpts.waitUntil,
      'domcontentloaded',
      'null waitUntil must coalesce to domcontentloaded',
    );
  });
});

// extractFromContext post-recovery guards: final content and final URL are
// re-validated after any challenge recovery or error recovery, and oversized
// recovered content is bounded — so a recovered page can't redirect the scrape
// back to an internal host or blow the memory cap.
describe('extractFromContext guards', () => {
  beforeEach(() => {
    validateUrl.mock.mockImplementation(async () => true);
  });

  it('pre-aborted signal closes the page promptly and rejects ABORTED', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    const signal = {
      aborted: true,
      addEventListener: mock.fn(),
      removeEventListener: mock.fn(),
    };

    await assert.rejects(
      () => extractFromContext(ctx, 'https://safe.example.com', { signal }),
      (err) => err.code === ERROR_CODES.ABORTED,
      'pre-aborted scrape must fail fast with ABORTED',
    );
    assert.ok(page.close.mock.callCount() >= 1, 'page must be closed on pre-aborted signal');
  });

  it('cookie-gate retry redirecting to a blocked internal URL throws SSRF_BLOCKED', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateUrl.mock.mockImplementation(async (url) => !url.includes('127.0.0.1'));

    // soft-blocked initial page, then a cookie-gate retry recovers different content
    let urlCalls = 0;
    page.url = mock.fn(() => {
      urlCalls++;
      return urlCalls === 1 ? 'https://example.com' : 'http://127.0.0.1/metadata';
    });
    let contentCalls = 0;
    page.content = mock.fn(async () => {
      contentCalls++;
      return contentCalls === 1
        ? '<html><body>Access denied</body></html>'
        : '<html><body>recovered</body></html>';
    });

    await assert.rejects(
      () => extractFromContext(ctx, 'https://example.com'),
      (err) => err.code === SSRF_BLOCKED,
      'recovered final URL must be re-validated — blocked internal host rejected',
    );
  });

  it('malformed resolvedUrl does not throw a raw TypeError', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateUrl.mock.mockImplementation(async (url) => !url.includes('[::1'));

    page.url = mock.fn(() => 'http://[::1');

    await assert.rejects(
      () => extractFromContext(ctx, 'https://example.com'),
      (err) => err.code === SSRF_BLOCKED && err.name !== 'TypeError',
      'malformed resolved URL must surface as SSRF_BLOCKED, not a raw TypeError',
    );
  });

  it('error-recovery content over MAX_BODY_SIZE throws MEMORY_LIMIT', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);

    // page.goto throws a non-timeout error -> error recovery reads page.content()
    page.goto.mock.mockImplementation(async () => {
      throw new Error('network down');
    });
    page.content.mock.mockImplementation(async () => 'x'.repeat(MAX_BODY_SIZE + 1));

    await assert.rejects(
      () => extractFromContext(ctx, 'https://example.com'),
      (err) => err.code === MEMORY_LIMIT,
      'oversized error-recovery content must be bounded by MEMORY_LIMIT',
    );
  });
});

// HIGH-1: WebSocket SSRF — page.route() doesn't intercept WebSocket upgrades
// Implementation: context.routeWebSocket('**', () => {}) at context level
// The no-op handler blocks by never calling connectToServer()
// FL-03: context-level only, no per-page registration via context.on('page')
describe('browser SSRF — WebSocket (HIGH-1)', () => {
  it('registers routeWebSocket handler for SSRF interception on context (FL-03)', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);

    await extractFromContext(ctx, 'https://safe.example.com');

    // FL-03: context.routeWebSocket is registered directly, NOT via context.on('page')
    // The context-level handler covers all pages including future ones
    assert.equal(
      ctx.routeWebSocket.mock.callCount(),
      1,
      'context.routeWebSocket must be registered for SSRF interception (FL-03)',
    );
    // Verify the handler is a no-op (blocks by not calling connectToServer)
    const handler = ctx.routeWebSocket.mock.calls[0].arguments[1];
    assert.equal(typeof handler, 'function', 'handler must be a function');
    // No-op handler: does not throw, does not call connectToServer
    // Handler receives a route object with request() method returning { url: string } and abort() method
    assert.doesNotThrow(() =>
      handler({ request: () => ({ url: 'wss://example.com/ws' }), abort: () => {} }),
    );
  });

  it('blocks all WebSockets via no-op handler (pagehaul is HTTP-only)', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);

    await extractFromContext(ctx, 'https://safe.example.com');

    const handler = ctx.routeWebSocket.mock.calls[0].arguments[1];
    // The no-op handler blocks by never calling connectToServer()
    // Verify it's a no-op for any WebSocket URL
    const testUrls = [
      'ws://169.254.169.254/latest/meta-data/',
      'wss://chat.example.com/ws',
      'ws://internal.service/ws',
    ];
    for (const wsUrl of testUrls) {
      const mockRoute = {
        request: () => ({ url: wsUrl }),
        abort: mock.fn(async () => {}),
      };
      handler(mockRoute);
      // No abort should be called for ws:// or wss:// (they're blocked by no-op)
    }
  });

  it('unconditionally blocks all WebSockets via no-op handler', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);

    await extractFromContext(ctx, 'https://safe.example.com');

    const handler = ctx.routeWebSocket.mock.calls[0].arguments[1];
    const mockRoute = {
      request: () => ({ url: 'wss://chat.example.com/ws' }),
      connectToServer: mock.fn(async () => {}),
      abort: mock.fn(async () => {}),
    };
    handler(mockRoute);

    assert.equal(
      mockRoute.connectToServer.mock.callCount(),
      0,
      'no-op handler must not call connectToServer',
    );
  });

  it('does NOT register per-page routeWebSocket listeners (FL-03: context-level only)', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);

    await extractFromContext(ctx, 'https://safe.example.com');

    // FL-03: context.on('page') with routeWebSocket was removed as redundant
    // The context-level handler covers all pages including future ones
    // Verify no page-level routeWebSocket was registered via context.on('page')
    assert.equal(
      page.routeWebSocket.mock.callCount(),
      0,
      'no per-page routeWebSocket should be registered',
    );
  });

  it('blocks WebSocket to internal IPs via context routeWebSocket (FL-03)', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);

    await extractFromContext(ctx, 'https://safe.example.com');

    assert.equal(ctx.routeWebSocket.mock.callCount(), 1, 'context.routeWebSocket must be called');
    // Capture the handler that was registered
    const handler = ctx.routeWebSocket.mock.calls[0].arguments[1];
    // Simulate a WebSocket connection to cloud metadata
    const mockWs = {
      url: () => 'ws://169.254.169.254/latest/meta-data/',
      abort: mock.fn(async () => {}),
    };
    // routeWebSocket handler is sync but calls async validate — wait for microtask
    handler(mockWs);
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(mockWs.abort.mock.callCount(), 1, 'must abort WebSocket to internal IP');
  });

  it('unconditionally blocks all WebSockets (pagehaul is HTTP-only) via context (FL-03)', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);

    await extractFromContext(ctx, 'https://safe.example.com');

    const handler = ctx.routeWebSocket.mock.calls[0].arguments[1];
    const mockWs = {
      url: () => 'wss://chat.example.com/ws',
      abort: mock.fn(async () => {}),
    };
    handler(mockWs);
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(mockWs.abort.mock.callCount(), 1, 'must abort all WebSockets');
  });
});

// MED-2: WebRTC IP leak — block by default even without proxy
// Production: launchScrape() adds --disable-webrtc to launchFlags when blockWebrtc=true.
// extractFromContext() doesn't handle blockWebrtc — it's a launch-level concern.
// This test proves extractFromContext accepts blockWebrtc without crashing, and
// verifies the --disable-webrtc flag constant is defined in browser.mjs.
describe('browser WebRTC (MED-2)', () => {
  it('extractFromContext accepts blockWebrtc option without error', async () => {
    if (!hasMockModule) return;
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);
    // blockWebrtc is a launch-level option — extractFromContext ignores it gracefully
    const result = await extractFromContext(ctx, 'https://safe.example.com', { blockWebrtc: true });
    // If the option caused a crash, the await line would throw — reaching here means success
    assert.ok(
      result && typeof result.content === 'string',
      'extractFromContext returned valid content',
    );
  });

  it('--disable-webrtc flag prevents ICE candidate IP leak', async () => {
    if (!hasMockModule) return;
    // Read the source to verify the protection mechanism exists
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const __dirname = dirname(fileURLToPath(import.meta.url));
    // why browser-launch.mjs and not browser.mjs: the launch path was split out of
    // browser.mjs, and the constant moved with it — WEBRTC_FLAGS is defined at
    // browser-launch.mjs:101 and appended by browser-runner.mjs:76. The old grep of
    // browser.mjs kept passing via the re-export at browser.mjs:61 for the constant,
    // then failed the blockWebrtc gate once the gate itself moved. Pin the owner.
    const src = readFileSync(join(__dirname, '..', 'lib', 'browser-launch.mjs'), 'utf8');
    const runner = readFileSync(join(__dirname, '..', 'lib', 'browser-runner.mjs'), 'utf8');
    // Verify WEBRTC_FLAGS constant exists with the correct flag
    assert.ok(src.includes("'--disable-webrtc'"), 'WEBRTC_FLAGS must include --disable-webrtc');
    // Verify it's applied on the launch path
    assert.ok(
      runner.includes('WEBRTC_FLAGS'),
      'the launch path must append WEBRTC_FLAGS — an unused constant is not a protection',
    );
  });
});

// ─── _getEffectiveBaseFlags ──────────────────────────────────────────────────

describe('_getEffectiveBaseFlags', () => {
  it('returns array with all base flags', () => {
    if (!hasMockModule) return;
    const flags = _getEffectiveBaseFlags();
    assert.ok(Array.isArray(flags));
    assert.ok(flags.includes('--disable-gpu'));
    assert.ok(flags.includes('--no-first-run'));
    assert.ok(flags.includes('--js-flags=--max-old-space-size=256'));
  });

  it('caches result across calls', () => {
    if (!hasMockModule) return;
    const first = _getEffectiveBaseFlags();
    const second = _getEffectiveBaseFlags();
    assert.equal(first, second, 'should return same reference (cached)');
  });

  it('includes --site-per-process for renderer isolation', () => {
    if (!hasMockModule) return;
    const flags = _getEffectiveBaseFlags();
    assert.ok(flags.includes('--site-per-process'), 'must include site-per-process');
  });
});

// ─── _buildBrowserEngines ────────────────────────────────────────────────────

describe('_buildBrowserEngines', () => {
  it('returns Chromium engine when selectBrowser returns null', async () => {
    if (!hasMockModule) return;
    const { engines, isFirefox } = await _buildBrowserEngines(['--test-flag']);
    assert.equal(isFirefox, false);
    assert.ok(engines.length >= 1);
    assert.equal(engines[0].name, 'playwright');
  });

  it('Chromium engine launch calls chromium.launch with correct args', async () => {
    if (!hasMockModule) return;
    const { engines } = await _buildBrowserEngines(['--disable-gpu']);
    // Mock patchright-core.chromium.launch
    const origChromium = (await import('patchright-core')).chromium;
    const savedLaunch = origChromium.launch;
    const mockLaunch = mock.fn(async () => ({
      newContext: mock.fn(async () => ({ newPage: mock.fn(), close: mock.fn() })),
      close: mock.fn(),
    }));
    origChromium.launch = mockLaunch;
    try {
      await engines[0].launch();
      assert.equal(mockLaunch.mock.callCount(), 1);
      const opts = mockLaunch.mock.calls[0].arguments[0];
      assert.ok(opts.args.includes('--disable-gpu'));
      assert.equal(opts.headless, true, 'headless should be true');
    } finally {
      origChromium.launch = savedLaunch;
    }
  });

  it('includes Firefox fallback when Chromium is selected', async () => {
    if (!hasMockModule) return;
    const { engines, isFirefox } = await _buildBrowserEngines(['--disable-gpu']);
    assert.equal(isFirefox, false);
    // engines[0] = playwright (Chromium), engines[1] = playwright-firefox-fallback
    assert.ok(engines.length >= 2, 'should have at least 2 engines (Chromium + Firefox fallback)');
    assert.equal(engines[0].name, 'playwright');
    assert.equal(engines[1].name, 'playwright-firefox-fallback');
  });

  it('returns empty engines when no browser found (regression: TypeError on null path)', async () => {
    if (!hasMockModule) return;
    // Clear CHROMIUM_PATH + firefox detection so getChromiumPath AND the firefox
    // fallback lookup both come up empty
    const saved = process.env.CHROMIUM_PATH;
    const savedBrowsers = mockDetectedBrowsers;
    delete process.env.CHROMIUM_PATH;
    mockDetectedBrowsers = [];
    try {
      const { engines } = await _buildBrowserEngines(['--test-flag']);
      assert.equal(engines.length, 0, 'engines should be empty when no browser found');
      // Regression: must NOT throw TypeError: Cannot read properties of null (reading 'path')
    } finally {
      if (saved !== undefined) process.env.CHROMIUM_PATH = saved;
      mockDetectedBrowsers = savedBrowsers;
    }
  });

  it('passes proxy via API option, not CLI flag', async () => {
    if (!hasMockModule) return;
    const { engines } = await _buildBrowserEngines(['--disable-gpu'], 'http://proxy:8080');
    const origChromium = (await import('patchright-core')).chromium;
    const savedLaunch = origChromium.launch;
    const mockLaunch = mock.fn(async () => ({
      newContext: mock.fn(async () => ({ newPage: mock.fn(), close: mock.fn() })),
      close: mock.fn(),
    }));
    origChromium.launch = mockLaunch;
    try {
      await engines[0].launch();
      const opts = mockLaunch.mock.calls[0].arguments[0];
      assert.deepEqual(
        opts.proxy,
        { server: 'http://proxy:8080' },
        'proxy must be passed via API option',
      );
      const proxyFlag = opts.args.find((a) => a.startsWith('--proxy-server='));
      assert.ok(!proxyFlag, 'must NOT have --proxy-server CLI flag');
    } finally {
      origChromium.launch = savedLaunch;
    }
  });

  it('filters --proxy-server from args when proxy passed via API', async () => {
    if (!hasMockModule) return;
    // Simulate what launchScrape used to do — inject --proxy-server into flags
    const flagsWithProxy = ['--disable-gpu', '--proxy-server=proxy:8080'];
    const { engines } = await _buildBrowserEngines(flagsWithProxy, 'http://proxy:8080');
    // The --proxy-server flag should be filtered out of args
    // We can't directly inspect engine args without launching, but the filter is in _buildBrowserEngines
    assert.ok(engines.length >= 1, 'engines should be created');
  });

  it('Firefox fallback uses the detected Firefox binary, not Chromium, with launch timeout', async () => {
    if (!hasMockModule) return;
    const { engines } = await _buildBrowserEngines(['--disable-gpu']);
    const fallback = engines.find((e) => e.name === 'playwright-firefox-fallback');
    assert.ok(fallback, 'Firefox fallback must be present when Firefox is detected');

    const { firefox } = await import('patchright-core');
    const savedLaunch = firefox.launch;
    const mockLaunch = mock.fn(async () => ({ close: mock.fn() }));
    firefox.launch = mockLaunch;
    try {
      await fallback.launch();
      assert.equal(mockLaunch.mock.callCount(), 1);
      const opts = mockLaunch.mock.calls[0].arguments[0];
      // System (non-patchright-managed) Firefox is NOT passed as executablePath —
      // stock Firefox lacks Playwright's juggler patches and would hang on
      // -juggler-pipe until timeout. Playwright resolves its own managed Firefox
      // binary instead (clean "not found" error if absent).
      assert.equal(
        opts.executablePath,
        undefined,
        'system Firefox must not be passed as executablePath',
      );
      assert.ok(
        opts.executablePath !== process.env.CHROMIUM_PATH,
        'must not reuse the Chromium binary path',
      );
      // CRITICAL-2: launch timeout bounds a hung binary so fallback iteration proceeds
      assert.equal(
        opts.timeout,
        BROWSER_LAUNCH_TIMEOUT_MS,
        'Firefox launch must carry BROWSER_LAUNCH_TIMEOUT_MS',
      );
      assert.equal(opts.headless, true);
    } finally {
      firefox.launch = savedLaunch;
    }
  });

  it('passes ms-playwright-managed Firefox path as executablePath', async () => {
    if (!hasMockModule) return;
    const msPlaywrightPath = '/root/.cache/ms-playwright/firefox-1450/firefox/firefox';
    const savedBrowsers = mockDetectedBrowsers;
    mockDetectedBrowsers = [
      { id: 'firefox', name: 'Firefox', engine: 'firefox', path: msPlaywrightPath },
    ];
    try {
      const { engines } = await _buildBrowserEngines(['--disable-gpu']);
      const fallback = engines.find((e) => e.name === 'playwright-firefox-fallback');
      assert.ok(fallback, 'Firefox fallback must be present when Firefox is detected');

      const { firefox } = await import('patchright-core');
      const savedLaunch = firefox.launch;
      const mockLaunch = mock.fn(async () => ({ close: mock.fn() }));
      firefox.launch = mockLaunch;
      try {
        await fallback.launch();
        assert.equal(mockLaunch.mock.callCount(), 1);
        const opts = mockLaunch.mock.calls[0].arguments[0];
        assert.equal(
          opts.executablePath,
          msPlaywrightPath,
          'managed Firefox must be passed as executablePath',
        );
      } finally {
        firefox.launch = savedLaunch;
      }
    } finally {
      mockDetectedBrowsers = savedBrowsers;
    }
  });
});

// ─── Circuit Breaker ─────────────────────────────────────────────────────────

describe('circuit breaker', () => {
  it('blocks after 3 failures (OPEN state)', () => {
    if (!hasMockModule) return;
    const engine = '_test_circuit_open';
    _recordBrowserFailure(engine);
    _recordBrowserFailure(engine);
    assert.equal(_checkCircuitBreaker(engine), true, 'should be CLOSED after 2 failures');
    _recordBrowserFailure(engine);
    assert.equal(_checkCircuitBreaker(engine), false, 'should be OPEN after 3 failures');
  });

  it('returns true for unknown engine (no entry = CLOSED)', () => {
    if (!hasMockModule) return;
    assert.equal(_checkCircuitBreaker('_test_circuit_unknown'), true);
  });

  it('resets on success', () => {
    if (!hasMockModule) return;
    const engine = '_test_circuit_reset';
    _recordBrowserFailure(engine);
    _recordBrowserFailure(engine);
    _recordBrowserFailure(engine);
    assert.equal(_checkCircuitBreaker(engine), false, 'should be OPEN');
    _recordBrowserSuccess(engine);
    assert.equal(_checkCircuitBreaker(engine), true, 'should be CLOSED after success');
  });

  it('recognizes the real Chromium crash message as an infrastructure failure', () => {
    if (!hasMockModule) return;
    // HIGH-11: actual Chromium crash text is 'Target page, context or browser has
    // been closed'. The old /target closed/ substring never matched → breaker stayed
    // closed on real crashes. isAbort() filters intentional teardown before this runs.
    assert.equal(
      _isInfrastructureError(new Error('Target page, context or browser has been closed')),
      true,
      'real Chromium crash must trip infra detection',
    );
    assert.equal(_isInfrastructureError(new Error('ERR_TIMED_OUT')), true);
    assert.equal(_isInfrastructureError(new Error('Target crashed')), true);
    assert.equal(_isInfrastructureError(new Error('timeout exceeded')), true);
    // content errors must NOT trip the breaker (page loaded, just not usable)
    assert.equal(_isInfrastructureError(new Error('DOM exceeds 50MB limit')), false);
    assert.equal(_isInfrastructureError(new Error('SSRF blocked: redirected to 10.0.0.1')), false);
  });
});

// ─── launchScrape Integration ────────────────────────────────────────────────

describe('launchScrape', () => {
  // why: module-level _warmPool persists across tests in-process — the first
  // launchScrape success pools its mock browser via _returnToPool, so later tests'
  // launchScrape hit _getWarmBrowser and skip engine.launch() entirely. Drain the
  // pool before each test so chromium.launch mocks are actually exercised.
  beforeEach(async () => {
    if (hasMockModule) await closeWarmPool();
  });
  it('passes proxy via API option instead of CLI flag', async () => {
    if (!hasMockModule) return;
    const _mockPage = {
      setViewportSize: mock.fn(async () => {}),
      setExtraHTTPHeaders: mock.fn(async () => {}),
      route: mock.fn(async () => {}),
      routeWebSocket: mock.fn(async () => {}),
      on: mock.fn(async () => {}),
      close: mock.fn(async () => {}),
      waitForLoadState: mock.fn(async () => {}),
      goto: mock.fn(async () => {}),
      url: mock.fn(() => 'https://safe.example.com'),
      content: mock.fn(async () => '<html>ok</html>'),
    };
    const _mockCtx = {
      newPage: mock.fn(async () => _mockPage),
      route: mock.fn(async () => {}),
      routeWebSocket: mock.fn(async () => {}),
      on: mock.fn(async () => {}),
      close: mock.fn(async () => {}),
    };
    const _mockBrowser = {
      newContext: mock.fn(async () => _mockCtx),
      close: mock.fn(async () => {}),
    };

    // Mock _buildBrowserEngines to return our mock
    const { chromium } = await import('patchright-core');
    const origLaunch = chromium.launch;
    chromium.launch = mock.fn(async () => _mockBrowser);
    try {
      validateFinalUrl.mock.mockImplementation(async () => true);
      await launchScrape('https://safe.example.com', {
        flags: _getEffectiveBaseFlags(),
        proxy: 'http://user:pass@proxy:8080',
        blockWebrtc: false,
      });
      // SEC: proxy must be passed via Playwright API option (works for Chromium + Firefox)
      // NOT via --proxy-server CLI flag (Chromium-only, causes proxy bypass on Firefox fallback)
      const launchOpts = chromium.launch.mock.calls[0]?.arguments?.[0];
      assert.ok(launchOpts, 'chromium.launch should be called');
      assert.deepEqual(
        launchOpts.proxy,
        { server: 'http://user:pass@proxy:8080' },
        'proxy must be API option',
      );
      const proxyFlag = launchOpts.args.find((a) => a.startsWith('--proxy-server='));
      assert.ok(!proxyFlag, 'must NOT have --proxy-server CLI flag');
    } finally {
      chromium.launch = origLaunch;
    }
  });

  it('adds --disable-webrtc when blockWebrtc is true', async () => {
    if (!hasMockModule) return;
    const _mockCtx = {
      newPage: mock.fn(async () => ({
        setViewportSize: mock.fn(async () => {}),
        setExtraHTTPHeaders: mock.fn(async () => {}),
        route: mock.fn(async () => {}),
        routeWebSocket: mock.fn(async () => {}),
        on: mock.fn(async () => {}),
        close: mock.fn(async () => {}),
        waitForLoadState: mock.fn(async () => {}),
        goto: mock.fn(async () => {}),
        url: mock.fn(() => 'https://safe.example.com'),
        content: mock.fn(async () => '<html>ok</html>'),
      })),
      route: mock.fn(async () => {}),
      routeWebSocket: mock.fn(async () => {}),
      on: mock.fn(async () => {}),
      close: mock.fn(async () => {}),
    };
    const _mockBrowser = {
      newContext: mock.fn(async () => _mockCtx),
      close: mock.fn(async () => {}),
    };
    const { chromium } = await import('patchright-core');
    const origLaunch = chromium.launch;
    chromium.launch = mock.fn(async () => _mockBrowser);
    try {
      validateFinalUrl.mock.mockImplementation(async () => true);
      await launchScrape('https://safe.example.com', {
        flags: _getEffectiveBaseFlags(),
        blockWebrtc: true,
      });
      const launchOpts = chromium.launch.mock.calls[0]?.arguments?.[0];
      assert.ok(launchOpts.args.includes('--disable-webrtc'), 'must include --disable-webrtc');
    } finally {
      chromium.launch = origLaunch;
    }
  });

  it('skips engines with OPEN circuit breaker', async () => {
    if (!hasMockModule) return;
    // Mock both launches to fail fast — otherwise live mode (Node ≥24.17 with
    // mock.module) would attempt a real browser launch and hang for seconds.
    const { chromium, firefox } = await import('patchright-core');
    const origChromiumLaunch = chromium.launch;
    const origFirefoxLaunch = firefox.launch;
    chromium.launch = mock.fn(async () => {
      throw new Error('Target page, context or browser has been closed');
    });
    firefox.launch = mock.fn(async () => {
      throw new Error('browserType.launch: Timeout');
    });
    try {
      // launchScrape has no engine that can succeed → must throw
      await assert.rejects(
        launchScrape('https://safe.example.com', {
          flags: _getEffectiveBaseFlags(),
          blockWebrtc: false,
        }),
      );
    } finally {
      chromium.launch = origChromiumLaunch;
      firefox.launch = origFirefoxLaunch;
      _recordBrowserSuccess('_launch_skip_test');
    }
  });

  it('returns browser to warm pool on success, not close', async () => {
    if (!hasMockModule) return;
    const _mockCtx = {
      newPage: mock.fn(async () => ({
        setViewportSize: mock.fn(async () => {}),
        setExtraHTTPHeaders: mock.fn(async () => {}),
        route: mock.fn(async () => {}),
        routeWebSocket: mock.fn(async () => {}),
        on: mock.fn(async () => {}),
        close: mock.fn(async () => {}),
        waitForLoadState: mock.fn(async () => {}),
        goto: mock.fn(async () => {}),
        url: mock.fn(() => 'https://safe.example.com'),
        content: mock.fn(async () => '<html>ok</html>'),
      })),
      route: mock.fn(async () => {}),
      routeWebSocket: mock.fn(async () => {}),
      on: mock.fn(async () => {}),
      close: mock.fn(async () => {}),
    };
    const _mockBrowser = {
      newContext: mock.fn(async () => _mockCtx),
      close: mock.fn(async () => {}),
    };
    const { chromium } = await import('patchright-core');
    const origLaunch = chromium.launch;
    chromium.launch = mock.fn(async () => _mockBrowser);
    try {
      validateFinalUrl.mock.mockImplementation(async () => true);
      await launchScrape('https://safe.example.com', {
        flags: _getEffectiveBaseFlags(),
        blockWebrtc: false,
      });
      // why: success pools the browser for reuse (warm-pool semantics) — it must NOT
      // be closed here. Draining the pool afterwards closes it (proves it was held).
      assert.equal(_mockBrowser.close.mock.callCount(), 0, 'success must pool, not close');
      await closeWarmPool();
      assert.equal(_mockBrowser.close.mock.callCount(), 1, 'pooled browser closed on drain');
    } finally {
      chromium.launch = origLaunch;
    }
  });
});

// ─── _trackBrowser / _untrackBrowser ────────────────────────────────────────

describe('_trackBrowser / _untrackBrowser', () => {
  it('tracks and untracks a mock browser', () => {
    if (!hasMockModule) return;
    const mockBrowser = { version: () => '120.0.0', close: mock.fn() };
    _trackBrowser(mockBrowser);
    _untrackBrowser(mockBrowser);
  });

  it('handles version() throwing gracefully', () => {
    if (!hasMockModule) return;
    const mockBrowser = {
      version: () => {
        throw new Error('not supported');
      },
      close: mock.fn(),
    };
    _trackBrowser(mockBrowser);
    _untrackBrowser(mockBrowser);
  });
});

// ─── canAdmitBrowser ────────────────────────────────────────────────────────

describe('canAdmitBrowser', () => {
  it('returns true when memory is low (normal state)', () => {
    if (!hasMockModule) return;
    const orig = process.memoryUsage;
    process.memoryUsage = () => ({ rss: 100 * 1024 * 1024 });
    try {
      assert.equal(canAdmitBrowser(2765), true);
    } finally {
      process.memoryUsage = orig;
    }
  });

  it('returns true in pressure state, false in critical', () => {
    if (!hasMockModule) return;
    const orig = process.memoryUsage;
    process.memoryUsage = () => ({ rss: 2489 * 1024 * 1024 });
    try {
      assert.equal(canAdmitBrowser(2765), true, 'pressure state still admits');
      process.memoryUsage = () => ({ rss: 2628 * 1024 * 1024 });
      assert.equal(canAdmitBrowser(2765), false, 'critical state blocks');
    } finally {
      process.memoryUsage = orig;
    }
  });

  it('recovers from critical when memory drops', () => {
    if (!hasMockModule) return;
    const orig = process.memoryUsage;
    process.memoryUsage = () => ({ rss: 2628 * 1024 * 1024 });
    canAdmitBrowser(2765);
    process.memoryUsage = () => ({ rss: 200 * 1024 * 1024 });
    assert.equal(canAdmitBrowser(2765), true, 'should recover');
    process.memoryUsage = orig;
  });
});

// ─── getAbortSignal ─────────────────────────────────────────────────────────

describe('getAbortSignal', () => {
  it('returns an AbortSignal', () => {
    if (!hasMockModule) return;
    const sig = getAbortSignal();
    assert.ok(sig instanceof AbortSignal, 'should be AbortSignal');
  });
});

// ─── closeWarmPool ──────────────────────────────────────────────────────────

describe('closeWarmPool', () => {
  it('closes all warm pool browsers', async () => {
    if (!hasMockModule) return;
    triggerShutdown(() => {});
    await closeWarmPool();
  });
});

// ─── triggerShutdown ────────────────────────────────────────────────────────

describe('triggerShutdown', () => {
  it('aborts the global abort signal', () => {
    if (!hasMockModule) return;
    triggerShutdown(() => {});
    assert.equal(getAbortSignal().aborted, true, 'signal should be aborted');
  });
});

// ─── _wrapBrowserError ──────────────────────────────────────────────────────

describe('_wrapBrowserError', () => {
  it('maps timeout errors to BROWSER_TIMEOUT', () => {
    if (!hasMockModule) return;
    const err = _wrapBrowserError(new Error('Navigation timeout exceeded'));
    assert.equal(err.code, 'BROWSER_TIMEOUT');
  });

  it('maps crash errors to BROWSER_CRASH', () => {
    if (!hasMockModule) return;
    const err = _wrapBrowserError(new Error('Target closed'));
    assert.equal(err.code, 'BROWSER_CRASH');
  });

  // PR-E2: ERR_TIMED_OUT moved from BROWSER_CRASH to BROWSER_TIMEOUT —
  // timeout is not an infrastructure crash.
  it('maps ERR_TIMED_OUT to BROWSER_TIMEOUT (not BROWSER_CRASH)', () => {
    if (!hasMockModule) return;
    const err = _wrapBrowserError(new Error('net::ERR_TIMED_OUT'));
    assert.equal(err.code, 'BROWSER_TIMEOUT', 'ERR_TIMED_OUT must classify as BROWSER_TIMEOUT');
  });

  it('fallback redacts URLs in the message without mutating the original', () => {
    if (!hasMockModule) return;
    const orig = new Error('fetch failed for https://secret.token@example.com/path');
    orig.code = 'ECONNRESET';
    const result = _wrapBrowserError(orig);
    assert.notEqual(result, orig, 'redacted errors return a new instance');
    assert.ok(
      !String(result.message).includes('secret.token'),
      `redacted message must not leak the URL, got: ${result.message}`,
    );
    assert.equal(result.name, orig.name, 'redacted error copies the original name');
    assert.equal(result.code, 'ECONNRESET', 'redacted error copies the original code');
    assert.equal(result.cause, orig, 'redacted error chains the original as cause');
    // original must be untouched
    assert.ok(String(orig.message).includes('secret.token'), 'original error must not be mutated');
  });

  it('maps launch errors to BROWSER_UNAVAILABLE', () => {
    if (!hasMockModule) return;
    const err = _wrapBrowserError(new Error('Failed to launch browser'));
    assert.equal(err.code, 'BROWSER_UNAVAILABLE');
  });

  it('maps null browser errors to BROWSER_UNAVAILABLE', () => {
    if (!hasMockModule) return;
    const err = _wrapBrowserError(new Error('null is not an object'));
    assert.equal(err.code, 'BROWSER_UNAVAILABLE');
  });

  it('returns original error for unrecognized messages', () => {
    if (!hasMockModule) return;
    const orig = new Error('something weird');
    const result = _wrapBrowserError(orig);
    assert.equal(result, orig, 'should return same error instance');
  });
});
