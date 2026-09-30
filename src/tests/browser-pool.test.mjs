// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// why: mock module pattern — Node 22+ experimental-test-module-mocks
// Mock browser.mjs before importing browser-pool.mjs.
// Mocks are captured at module import time — do NOT recreate in beforeEach.
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
let _mockLaunchCount = 0;
const _mockBrowser = {
  close: mock.fn(() => Promise.resolve()),
  on: mock.fn(),
  // why: factory function — each call returns a fresh object, so each context's
  // close() is its own mock and the per-context close counts are separable.
  newContext: mock.fn(() => Promise.resolve({ close: mock.fn(() => Promise.resolve()) })),
};

let createBrowserPool, closeBrowserPool, POOL_CONTEXT_TIMEOUT_MS;
if (hasMockModule) {
  await mockLib('browser.mjs', {
    getAbortSignal: () => ({ aborted: false }),
    _getEffectiveBaseFlags: () => [],
    _buildBrowserEngines: () => ({
      engines: [
        {
          name: 'mock-chromium',
          launch: async () => {
            _mockLaunchCount++;
            return _mockBrowser;
          },
        },
      ],
      isFirefox: false,
    }),
    _trackBrowser: () => {},
    _untrackBrowser: () => {},
    CHROMIUM_COMMON_FLAGS: [],
  });

  {
    const mod = await import('../lib/browser-pool.mjs');
    createBrowserPool = mod.createBrowserPool;
    closeBrowserPool = mod.closeBrowserPool;
    POOL_CONTEXT_TIMEOUT_MS = mod.POOL_CONTEXT_TIMEOUT_MS;
  }
}

describe('browser-pool', () => {
  it('borrow returns a context, return closes it', async () => {
    if (!hasMockModule) return;
    const pool = await createBrowserPool();
    const ctx = await pool.borrow();
    assert.ok(ctx, 'borrow should return a truthy context');
    assert.ok(typeof ctx.close === 'function', 'context should have close()');
    await pool.return(ctx);
    await closeBrowserPool();
  });

  it('multiple borrows create distinct contexts', async () => {
    if (!hasMockModule) return;
    const pool = await createBrowserPool();
    const ctx1 = await pool.borrow();
    const ctx2 = await pool.borrow();
    assert.notEqual(ctx1, ctx2, 'contexts should be distinct objects');
    await pool.return(ctx1);
    await pool.return(ctx2);
    await closeBrowserPool();
  });

  it('TTL restart — relaunches after maxUrls borrows', async () => {
    if (!hasMockModule) return;
    const launchesBefore = _mockLaunchCount;
    const pool = await createBrowserPool({ maxUrls: 2 });
    await pool.borrow();
    await pool.borrow();
    // Third borrow triggers TTL restart (borrows 1+2 hit maxUrls=2)
    const ctx3 = await pool.borrow();
    assert.ok(_mockLaunchCount > launchesBefore, 'browser should have been relaunched');
    assert.ok(ctx3, 'should get a context after restart');
    await pool.return(ctx3);
    await closeBrowserPool();
  });

  it('close shuts down browser — subsequent borrow auto-restarts', async () => {
    if (!hasMockModule) return;
    const pool = await createBrowserPool();
    await pool.borrow();
    // why: pool.close() only nulls _poolBrowser, not _poolInterface.
    // closeBrowserPool() resets both — prevents stale singleton leaking to next test.
    await closeBrowserPool();
    // why: pool auto-recovers after close/crash — borrow triggers relaunch
    const pool2 = await createBrowserPool();
    const ctx = await pool2.borrow();
    assert.ok(ctx, 'borrow after close should auto-restart and return a context');
    await pool2.return(ctx);
    await closeBrowserPool();
  });

  it('return with null is idempotent', async () => {
    if (!hasMockModule) return;
    const pool = await createBrowserPool();
    await pool.return(null); // should not throw
    await closeBrowserPool();
  });

  it('close is idempotent — multiple calls safe', async () => {
    if (!hasMockModule) return;
    const pool = await createBrowserPool();
    await pool.close();
    await closeBrowserPool(); // resets _poolInterface + _poolBrowser
  });

  // SEC-AUDIT: context timeout cleanup (GAP-7)
  //
  // why these three were rewritten: the originals asserted the SHAPE of the
  // control (`ctx._pagehaul_timeout !== undefined`, two handles not being equal)
  // and not its effect. The "return clears timeout" pin says so in its own
  // comment — it only proved return() did not throw. A shape assertion on a
  // marker property passes whether or not anything is ever cleaned up, which is
  // the exact failure this control exists to prevent: 2fc5c8e dropped the timer
  // and the pins still described the intent while proving none of it.
  //
  // The behaviour, stated once: an UNRETURNED context is closed by the timer;
  // a RETURNED one is closed by return() and the timer is disarmed, so it is not
  // closed a second time. Both directions are load-bearing — an armed-but-never-
  // cleared timer double-closes, a cleared-but-never-armed one leaks.
  describe('browser pool — context cleanup', () => {
    // why: fake timers, not a real 120s wait. The contract IS the clock, so the
    // pin has to advance it; waiting 120s per run would make the suite unusable
    // and would only ever pass on the one machine nobody reviews CI on.
    it('an unreturned context is auto-closed by the timeout (GAP-7)', async (t) => {
      if (!hasMockModule) return;
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const pool = await createBrowserPool();
        const ctx = await pool.borrow();
        assert.equal(
          ctx.close.mock.callCount(),
          0,
          'borrow must not close the context it just handed out',
        );
        t.mock.timers.tick(POOL_CONTEXT_TIMEOUT_MS);
        await Promise.resolve();
        assert.equal(
          ctx.close.mock.callCount(),
          1,
          `a context nobody returned must be closed after ${POOL_CONTEXT_TIMEOUT_MS}ms`,
        );
        await pool.return(ctx);
        await closeBrowserPool();
      } finally {
        t.mock.timers.reset();
      }
    });

    it('return closes once and disarms the timer (GAP-7)', async (t) => {
      if (!hasMockModule) return;
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const pool = await createBrowserPool();
        const ctx = await pool.borrow();
        await pool.return(ctx);
        const afterReturn = ctx.close.mock.callCount();
        assert.equal(afterReturn, 1, 'return must close the context exactly once');
        t.mock.timers.tick(POOL_CONTEXT_TIMEOUT_MS * 2);
        await Promise.resolve();
        assert.equal(
          ctx.close.mock.callCount(),
          afterReturn,
          'a returned context must not be closed again by the timer',
        );
        await closeBrowserPool();
      } finally {
        t.mock.timers.reset();
      }
    });

    // why the ORDER matters here: this returns the FIRST borrow while a second is
    // still outstanding. An earlier draft returned the second, and a single shared
    // timer handle passed that version green — returning the last borrow is the one
    // ordering where a shared handle accidentally does the right thing. The hazard
    // a shared handle actually creates is the reverse: return() clears whatever is
    // current, disarming a context that is still in use and orphaning the one that
    // was just handed back. Only the first-borrow ordering can see that.
    it('returning one context does not disarm another’s timer', async (t) => {
      if (!hasMockModule) return;
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const pool = await createBrowserPool();
        const first = await pool.borrow();
        const second = await pool.borrow();
        await pool.return(first);
        t.mock.timers.tick(POOL_CONTEXT_TIMEOUT_MS);
        await Promise.resolve();
        assert.equal(
          first.close.mock.callCount(),
          1,
          'the returned context was closed by return(), and only by return()',
        );
        assert.equal(
          second.close.mock.callCount(),
          1,
          'returning the first context must not disarm the second context’s timer',
        );
        await pool.return(second);
        await closeBrowserPool();
      } finally {
        t.mock.timers.reset();
      }
    });
  });
});

// ─── closeBrowserPool ───────────────────────────────────────────────────────

describe('closeBrowserPool', () => {
  it('closes pooled browser and resets state', async () => {
    if (!hasMockModule) return;
    const pool = await createBrowserPool();
    await pool.borrow();
    await closeBrowserPool();
    // After closeBrowserPool, creating a new pool should work
    const pool2 = await createBrowserPool();
    const ctx = await pool2.borrow();
    assert.ok(ctx, 'should get context after closeBrowserPool + recreate');
    await pool2.return(ctx);
    await pool2.close();
  });

  it('is idempotent — safe to call when no pool exists', async () => {
    if (!hasMockModule) return;
    await closeBrowserPool(); // no pool created yet
    await closeBrowserPool(); // double call safe
  });
});

// ─── Error paths ────────────────────────────────────────────────────────────
// BROWSER_POOL_EXHAUSTED: mock.module can only be called once per process,
// so we cannot re-mock browser.mjs to return empty engines.
// Coverage of this path requires Node 24.17+ process-level test isolation.
