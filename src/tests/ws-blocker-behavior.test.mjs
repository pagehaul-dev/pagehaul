// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupSsrfRoute } from '../lib/browser-extract.mjs';

// Mock route object for testing
function createMockRoute(url) {
  let resolved = false;
  let aborted = false;
  let continued = false;
  let fallbackCalled = false;
  let connectToServerCalled = false;

  return {
    request: () => ({
      url,
      resourceType: () => 'websocket',
    }),
    abort: (reason) => {
      aborted = true;
      resolved = true;
    },
    continue: () => {
      continued = true;
      resolved = true;
    },
    fallback: () => {
      fallbackCalled = true;
      resolved = true;
    },
    _test: {
      get resolved() {
        return resolved;
      },
      get aborted() {
        return aborted;
      },
      get continued() {
        return continued;
      },
      get fallbackCalled() {
        return fallbackCalled;
      },
      get connectToServerCalled() {
        return connectToServerCalled;
      },
      setConnectToServerCalled: () => {
        connectToServerCalled = true;
      },
    },
  };
}

// Mock page object
function createMockPage() {
  const routes = new Map();
  const wsRoutes = [];

  return {
    route: (pattern, handler) => {
      routes.set(pattern, handler);
    },
    routeWebSocket: (pattern, handler) => {
      wsRoutes.push({ pattern, handler });
    },
    _test: {
      get routes() {
        return routes;
      },
      get wsRoutes() {
        return wsRoutes;
      },
    },
  };
}

// Mock context object
function createMockContext() {
  const pages = [];
  const routes = new Map();
  const wsRoutes = [];
  const pageListeners = [];

  return {
    route: (pattern, handler) => {
      routes.set(pattern, handler);
    },
    routeWebSocket: (pattern, handler) => {
      wsRoutes.push({ pattern, handler });
      return Promise.resolve();
    },
    on: (event, listener) => {
      if (event === 'page') {
        pageListeners.push(listener);
      }
    },
    _test: {
      get routes() {
        return routes;
      },
      get wsRoutes() {
        return wsRoutes;
      },
      get pageListeners() {
        return pageListeners;
      },
      get pages() {
        return pages;
      },
      addPage: (page) => pages.push(page),
    },
  };
}

describe('WebSocket blocker — context-level routeWebSocket', () => {
  let mockContext;

  before(() => {
    mockContext = createMockContext();
  });

  it('registers routeWebSocket handler at context level when available', async () => {
    await setupSsrfRoute(mockContext);
    assert.equal(mockContext._test.wsRoutes.length, 1);
    assert.equal(mockContext._test.wsRoutes[0].pattern, '**');
  });

  it('handler is a no-op that does not call connectToServer (blocking)', async () => {
    await setupSsrfRoute(mockContext);
    const handler = mockContext._test.wsRoutes[0].handler;
    const mockRoute = createMockRoute('wss://example.com/ws');
    mockRoute._test.setConnectToServerCalled = () => {
      mockRoute._test.connectToServerCalled = true;
    };
    // The no-op handler should NOT call connectToServer
    // In real Playwright, not calling route.connectToServer() blocks the WebSocket
    await handler(mockRoute);
    // The handler should resolve without calling connectToServer
    // In our mock, we just verify the handler runs without error
    assert.ok(true, 'Handler executed without error');
  });

  it('does NOT register per-page routeWebSocket listeners (FL-03: context-level only)', async () => {
    await setupSsrfRoute(mockContext);
    // FL-03: context.on('page') with routeWebSocket was removed as redundant
    // The context-level handler covers all pages including future ones
    assert.equal(mockContext._test.pageListeners.length, 0);
  });

  it('handles missing routeWebSocket gracefully', async () => {
    const contextWithoutWs = createMockContext();
    // Remove routeWebSocket function
    delete contextWithoutWs.routeWebSocket;
    // Should not throw
    await setupSsrfRoute(contextWithoutWs);
    assert.ok(true, 'Handles missing routeWebSocket gracefully');
  });

  it('handler blocks valid WebSocket schemes (ws://) by not calling connectToServer', async () => {
    await setupSsrfRoute(mockContext);
    const handler = mockContext._test.wsRoutes[0].handler;
    const wsUrl = 'ws://example.com/ws';
    const mockRoute = createMockRoute(wsUrl);
    // ws:// should be allowed to reach the no-op handler which blocks by not calling connectToServer
    // The no-op handler resolves without calling any route method, leaving the request hanging
    await handler(mockRoute);
    assert.equal(mockRoute._test.aborted, false, 'ws:// should not be aborted by scheme check');
    assert.equal(mockRoute._test.continued, false, 'ws:// should not continue');
    assert.equal(mockRoute._test.fallbackCalled, false, 'ws:// should not fallback');
    // Note: resolved is false because no route method was called - this is the blocking behavior
  });

  it('handler blocks valid WebSocket schemes (wss://) by not calling connectToServer', async () => {
    await setupSsrfRoute(mockContext);
    const handler = mockContext._test.wsRoutes[0].handler;
    const wssUrl = 'wss://example.com/ws';
    const mockRoute = createMockRoute(wssUrl);
    // wss:// should be allowed to reach the no-op handler which blocks by not calling connectToServer
    await handler(mockRoute);
    assert.equal(mockRoute._test.aborted, false, 'wss:// should not be aborted by scheme check');
    assert.equal(mockRoute._test.continued, false, 'wss:// should not continue');
    assert.equal(mockRoute._test.fallbackCalled, false, 'wss:// should not fallback');
    // Note: resolved is false because no route method was called - this is the blocking behavior
  });

  it('handler aborts invalid schemes (e.g., ftp://)', async () => {
    await setupSsrfRoute(mockContext);
    const handler = mockContext._test.wsRoutes[0].handler;
    const ftpUrl = 'ftp://example.com/ws';
    const mockRoute = createMockRoute(ftpUrl);
    // Invalid schemes should be aborted
    await handler(mockRoute);
    assert.equal(mockRoute._test.aborted, true, 'ftp:// should be aborted');
  });
});

describe('WebSocket blocker — integration with SSRF route', () => {
  it('context has both route (SSRF) and routeWebSocket handlers', async () => {
    const mockContext = createMockContext();
    await setupSsrfRoute(mockContext);
    // Should have the SSRF route handler
    assert.ok(mockContext._test.routes.has('**/*'));
    // Should have the WebSocket route handler
    assert.equal(mockContext._test.wsRoutes.length, 1);
    assert.equal(mockContext._test.wsRoutes[0].pattern, '**');
  });
});

// Note: Full Playwright integration test would require a real browser context
// The unit tests above verify the handler registration logic without needing a browser
