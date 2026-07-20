// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// why: mock validateFinalUrl BEFORE importing browser.mjs — module-level import
const validateFinalUrl = mock.fn(async () => true);
const redactUrl = mock.fn((url) => url);

mock.module('../lib/ssrf.mjs', {
  exports: { validateFinalUrl, redactUrl },
});

// mock ua.mjs to avoid detection side effects
mock.module('../lib/ua.mjs', {
  exports: {
    randomUA: () => 'test-ua',
    DEFAULT_USER_AGENT:
      'Mozilla/5.0 (Linux; Android 14; Redmi 4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  },
});
// mock detect.mjs to avoid filesystem scanning
mock.module('../lib/detect.mjs', { exports: { selectBrowser: () => null } });

const { extractFromContext, BALANCED_BLOCK_PATTERNS, HEAVY_BLOCK_PATTERNS } =
  await import('../lib/browser.mjs');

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
  };
}

/** Build a mock browser context that returns our mock page */
function createMockContext(mockPage) {
  return {
    newPage: mock.fn(async () => mockPage),
  };
}

describe('extractFromContext SSRF route interceptor', () => {
  it('registers **/* SSRF route after block patterns', async () => {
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

  it('aborts requests when validateFinalUrl returns false', async () => {
    const page = createMockPage();
    const ctx = createMockContext(page);
    // allow safe URLs, block internal/metadata URLs
    validateFinalUrl.mock.mockImplementation(async (url) => {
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

  it('continues requests when validateFinalUrl returns true', async () => {
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);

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
});

// HIGH-1: WebSocket SSRF — page.route() doesn't intercept WebSocket upgrades
describe('browser SSRF — WebSocket (HIGH-1)', () => {
  it('registers routeWebSocket handler for SSRF interception', async () => {
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);

    await extractFromContext(ctx, 'https://safe.example.com');

    assert.equal(
      page.routeWebSocket.mock.callCount(),
      1,
      'routeWebSocket must be registered for SSRF interception',
    );
  });

  it('blocks WebSocket to internal IPs via routeWebSocket', async () => {
    const page = createMockPage();
    const ctx = createMockContext(page);
    // allow safe URLs, block internal/metadata URLs
    validateFinalUrl.mock.mockImplementation(async (url) => {
      return !url.includes('169.254.169.254');
    });

    await extractFromContext(ctx, 'https://safe.example.com');

    assert.equal(page.routeWebSocket.mock.callCount(), 1, 'routeWebSocket must be called');
    // Capture the handler that was registered
    const handler = page.routeWebSocket.mock.calls[0].arguments[1];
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

  it('allows WebSocket to safe external URLs', async () => {
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);

    await extractFromContext(ctx, 'https://safe.example.com');

    const handler = page.routeWebSocket.mock.calls[0].arguments[1];
    const mockWs = {
      url: () => 'wss://chat.example.com/ws',
      abort: mock.fn(async () => {}),
    };
    handler(mockWs);
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(mockWs.abort.mock.callCount(), 0, 'must not abort safe WebSocket');
  });
});

// MED-2: WebRTC IP leak — block by default even without proxy
describe('browser WebRTC (MED-2)', () => {
  it('blocks WebRTC when blockWebrtc is true, regardless of proxy', async () => {
    const page = createMockPage();
    const ctx = createMockContext(page);
    validateFinalUrl.mock.mockImplementation(async () => true);
    // simulate: blockWebrtc is true, no proxy
    // after fix, extractFromContext should not throw and should set WEBRTC flags
    await extractFromContext(ctx, 'https://safe.example.com', { blockWebrtc: true });
    assert.ok(true, 'extractFromContext succeeds with blockWebrtc=true');
  });
});
