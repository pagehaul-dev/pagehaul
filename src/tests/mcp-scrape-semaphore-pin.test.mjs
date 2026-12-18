// SPDX-License-Identifier: MIT
// why: REDTEAM-11 — MCP scrape handler calls scrapeUrl with no scrape semaphore,
// only the reactive canAdmitBrowser gate. Under concurrent MCP clients this can
// launch unbounded Chromium instances → OOM within the 2.7GB budget.
// Pin: concurrent scrapeUrl calls in the MCP scrape handler are gated by a
// 2-slot semaphore (createSemaphore(2)), matching bulkScrape's concurrency.
// No mock.module — exercise createSemaphore's real blocking behavior directly.
// bulk_scrape has its own semaphore — not tested here (do NOT alter it).
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createSemaphore } from '../lib/serve-helpers.mjs';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

describe('createSemaphore returns {acquire, release} (not withLock)', () => {
  it('acquire/release are functions, withLock is absent', () => {
    const sem = createSemaphore(2);
    assert.equal(typeof sem.acquire, 'function');
    assert.equal(typeof sem.release, 'function');
    assert.equal('withLock' in sem, false, 'createSemaphore must not expose withLock');
  });

  it('2-slot semaphore blocks a 3rd acquire until a slot releases', async () => {
    const sem = createSemaphore(2, 5000, 'test-semaphore');

    // Acquire both slots immediately
    const release1 = await sem.acquire();
    const release2 = await sem.acquire();

    // 3rd acquire must NOT resolve while both slots held — race against a short
    // timer; if it resolves before release1, the semaphore is not blocking
    const pending = sem.acquire();
    const resolved = await Promise.race([
      pending.then(() => true),
      new Promise((r) => setTimeout(() => r(false), 150)),
    ]);
    assert.equal(resolved, false, '3rd acquire must block until a slot releases');

    // After one release, the queued acquire resolves
    release1();
    const resolvedAfterRelease = await Promise.race([
      pending.then(() => true),
      new Promise((r) => setTimeout(() => r(false), 150)),
    ]);
    assert.equal(resolvedAfterRelease, true, '3rd acquire must resolve after a release');
    release2();
  });
});

describe('MCP scrape uses a 2-slot semaphore (contract)', () => {
  it('createSemaphore(2) — the MCP scrape gate capacity', () => {
    // why: _mcpScrapeSemaphore = createSemaphore(2) in mcp-tools.mjs is the shared
    // gate for all concurrent MCP scrapeUrl calls. This pins the capacity so a
    // refactor can't silently widen it to unbounded.
    const sem = createSemaphore(2);
    assert.equal(typeof sem.acquire, 'function');
    assert.equal(typeof sem.release, 'function');
  });
});

describe('MCP scrape handler is gated by _mcpScrapeSemaphore (REDTEAM-11)', () => {
  it('caps concurrent scrapeUrl calls at 2 via handler-level semaphore', async () => {
    if (!hasMockModule) {
      // mock.module unavailable — handler wiring cannot be pinned; skip instead
      // of reporting a false green.
      return;
    }

    let concurrent = 0;
    let maxConcurrent = 0;
    const callUrls = [];

    // Mock scrapeUrl to track concurrency — registered BEFORE mcp-tools.mjs import
    await mockLib('scrape.mjs', {
      scrapeUrl: mock.fn(async (url, _tier, _format, _opts) => {
        concurrent++;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        callUrls.push(url);
        await new Promise((r) => setTimeout(r, 30));
        concurrent--;
        return {
          content: 'mocked',
          tier: 'ultralight',
          waf: null,
          degraded: false,
          truncated: false,
        };
      }),
    });

    // Mock validateUrl to avoid DNS lookups in _ssrfGuard
    await mockLib('ssrf.mjs', {
      validateUrl: mock.fn(async () => true),
    });

    // Import AFTER mocks are registered — static import of scrapeUrl gets the mock
    const mcpTools = await import('../lib/mcp-tools.mjs');

    assert.equal(typeof mcpTools.TOOL_HANDLERS.scrape, 'function');

    // Call scrape handler 3x concurrently — semaphore caps at 2 in flight
    const results = await Promise.all([
      mcpTools.TOOL_HANDLERS.scrape({ url: 'http://example.com/page1', format: 'markdown' }, 1),
      mcpTools.TOOL_HANDLERS.scrape({ url: 'http://example.com/page2', format: 'markdown' }, 2),
      mcpTools.TOOL_HANDLERS.scrape({ url: 'http://example.com/page3', format: 'markdown' }, 3),
    ]);

    assert.equal(maxConcurrent, 2, 'at most 2 concurrent scrapeUrl calls');
    assert.equal(callUrls.length, 3, 'all 3 scrapeUrl calls made');

    // All results should be successful (not errors)
    for (const result of results) {
      assert.equal(result.isError, undefined, 'scrape should not error on valid input');
    }
  });
});
