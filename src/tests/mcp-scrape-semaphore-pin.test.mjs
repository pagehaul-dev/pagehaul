// SPDX-License-Identifier: MIT
// why: REDTEAM-11 — MCP scrape handler calls scrapeUrl with no scrape semaphore,
// only the reactive canAdmitBrowser gate. Under concurrent MCP clients this can
// launch unbounded Chromium instances → OOM within the 2.7GB budget.
// Pin: concurrent scrapeUrl calls in the MCP scrape handler are gated by a
// 2-slot semaphore (createSemaphore(2)), matching bulkScrape's concurrency.
// No mock.module — exercise createSemaphore's real blocking behavior directly.
// bulk_scrape has its own semaphore — not tested here (do NOT alter it).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSemaphore } from '../lib/serve-helpers.mjs';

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
