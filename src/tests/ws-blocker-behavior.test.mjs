// SPDX-License-Identifier: MIT
// why: FL-03 — context-level WebSocket blocking pin test.
// The old implementation used context.on('page') + page.routeWebSocket() per page.
// The new implementation uses context.routeWebSocket() directly at context level.
// This test pins the behavior to prevent regression to per-page registration.

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let setupSsrfRoute;
const redactUrlsInText = (msg) => msg;

if (hasMockModule) {
  // Mock dependencies BEFORE importing the module under test
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl: mock.fn(async () => true),
    validateFinalUrl: mock.fn(async () => true),
    redactUrl: (url) => url,
    stripUrlCredentials: (url) => url,
    validatePath: (p) => p,
  });
  await mockLib('ad-blocklist.mjs', {
    isTrackerDomain: mock.fn(async () => false),
  });
  await mockLib('ua.mjs', {
    randomUA: () => 'test-ua',
    DEFAULT_USER_AGENT: 'test-ua',
    matchUAVersion: () => null,
  });

  const mod = await import('../lib/browser-extract.mjs');
  setupSsrfRoute = mod.setupSsrfRoute;
}

/** Build a mock browser context that captures route and routeWebSocket calls */
function createMockContext() {
  const routes = [];
  const wsHandlers = [];
  return {
    _routes: routes,
    _wsHandlers: wsHandlers,
    route: mock.fn(async (pattern, handler) => {
      routes.push({ pattern, handler });
    }),
    routeWebSocket: mock.fn(async (pattern, handler) => {
      wsHandlers.push({ pattern, handler });
    }),
    on: mock.fn(async (event, handler) => {
      // Old implementation registered page handler here — should NOT be called
      if (event === 'page') {
        handler({ routeWebSocket: mock.fn(async () => {}) });
      }
    }),
  };
}

describe('FL-03: context-level WebSocket blocker (replaces per-page)', () => {
  it('registers routeWebSocket on the context, not per-page', async () => {
    if (!hasMockModule) return;
    const ctx = createMockContext();

    await setupSsrfRoute(ctx);

    // context.routeWebSocket must be called with ** pattern
    assert.equal(
      ctx.routeWebSocket.mock.callCount(),
      1,
      'context.routeWebSocket must be called exactly once',
    );
    const [pattern, _handler] = ctx.routeWebSocket.mock.calls[0].arguments;
    assert.equal(pattern, '**', 'routeWebSocket pattern must be **');

    // context.on('page') must NOT be used for WebSocket blocking
    // (the old implementation did this; new implementation doesn't)
    const onPageCalls = ctx.on.mock.calls.filter((c) => c.arguments[0] === 'page');
    assert.equal(
      onPageCalls.length,
      0,
      'context.on(page) must not be used for WebSocket blocking — use context.routeWebSocket instead',
    );
  });

  it('blocks all WebSocket connections via context handler', async () => {
    if (!hasMockModule) return;
    const ctx = createMockContext();

    await setupSsrfRoute(ctx);

    const wsHandler = ctx._wsHandlers.find((h) => h.pattern === '**');
    assert.ok(wsHandler, 'routeWebSocket handler must be registered');

    // Test various WebSocket URLs — all must be blocked (pagehaul is HTTP-only)
    const testUrls = [
      'ws://example.com/ws',
      'wss://chat.example.com/socket',
      'ws://169.254.169.254/metadata',
      'wss://internal.example.com/ws',
    ];

    for (const url of testUrls) {
      const mockWs = {
        url: () => url,
        abort: mock.fn(async () => {}),
      };
      wsHandler.handler(mockWs);
      await new Promise((r) => setTimeout(r, 10));

      assert.equal(mockWs.abort.mock.callCount(), 1, `must abort WebSocket: ${url}`);
    }
  });

  it('handler covers all pages including popups (context-level)', async () => {
    if (!hasMockModule) return;
    const ctx = createMockContext();

    await setupSsrfRoute(ctx);

    // The context-level routeWebSocket applies to ALL pages in the context,
    // including popups created via window.open() or target=_blank.
    // Verify the handler is registered at context level (not per-page).
    const wsHandlers = ctx._wsHandlers.filter((h) => h.pattern === '**');
    assert.equal(wsHandlers.length, 1, 'exactly one context-level routeWebSocket handler');

    // Verify no per-page routeWebSocket registration occurred
    // (the mock context's on('page') handler would have been called if old impl was used)
    const pageHandlerCalls = ctx.on.mock.calls.filter((c) => c.arguments[0] === 'page');
    assert.equal(
      pageHandlerCalls.length,
      0,
      'no per-page WebSocket registration — context-level covers all pages',
    );
  });

  it('SSRF route (**/*) and WebSocket route (**) both registered at context level', async () => {
    if (!hasMockModule) return;
    const ctx = createMockContext();

    await setupSsrfRoute(ctx);

    // Both routes should be registered on the context
    const ssrfRoute = ctx._routes.find((r) => r.pattern === '**/*');
    const wsRoute = ctx._wsHandlers.find((r) => r.pattern === '**');

    assert.ok(ssrfRoute, 'SSRF route **/* must be registered on context');
    assert.ok(wsRoute, 'WebSocket route ** must be registered on context');

    // Both are context-level — this is the key security property
    // (previously SSRF was context-level, WebSocket was per-page)
  });
});

describe('FL-03: regression guard — old per-page pattern not present', () => {
  it('source does not contain context.on(page) for WebSocket blocking', async () => {
    // why: source-text assertion is the mock-free surrogate — catches the pattern
    // regardless of mock availability. The old code had:
    //   context.on('page', (newPage) => { newPage.routeWebSocket(...) })
    // This test ensures that pattern never returns.
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(__dirname, '..', 'lib', 'browser-extract.mjs'), 'utf8');

    // The old pattern: context.on('page', ...) followed by routeWebSocket
    const hasOldPattern =
      /context\.on\(\s*['"]page['"]\s*,/.test(src) && /routeWebSocket/.test(src);

    // The new pattern: context.routeWebSocket directly
    const hasNewPattern = /context\.routeWebSocket\(/.test(src);

    assert.ok(
      !hasOldPattern,
      'old per-page WebSocket blocking pattern must not exist in browser-extract.mjs',
    );
    assert.ok(hasNewPattern, 'new context-level routeWebSocket must exist in browser-extract.mjs');
  });
});
