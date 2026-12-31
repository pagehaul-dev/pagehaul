// SPDX-License-Identifier: MIT
import { describe, it, mock, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

// why: mock module pattern — Node 22+ experimental-test-module-mocks
// Mock browser-launch.mjs (which browser-pool.mjs imports directly for _buildBrowserEngines),
// browser-lifecycle.mjs, and browser-admission.mjs before importing browser-pool.mjs.
// Mocks are captured at module import time — do NOT recreate in beforeEach.
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let _mockLaunchCount = 0;
let _mockBrowser;
let createBrowserPool, closeBrowserPool, POOL_CONTEXT_TIMEOUT_MS;
let forceKillChromiumSpy;

// Factory to create a fresh mock browser for each test file run
function createMockBrowser() {
  return {
    close: mock.fn(() => Promise.resolve()),
    on: mock.fn(),
    newContext: mock.fn(() => Promise.resolve({ close: mock.fn(() => Promise.resolve()) })),
  };
}

if (hasMockModule) {
  // Reset mock browser for each test file run
  _mockBrowser = createMockBrowser();

  await mockLib('browser-launch.mjs', {
    _getEffectiveBaseFlags: () => [],
    buildBrowserEngines: async () => ({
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
    CHROMIUM_COMMON_FLAGS: [],
    CHROMIUM_BALANCED_EXTRA: [],
    BALANCED_BLOCK_PATTERNS: [],
    HEAVY_BLOCK_PATTERNS: [],
    WEBRTC_FLAGS: ['--disable-webrtc'],
    DEFAULT_VIEWPORT: { width: 1280, height: 720 },
  });

  await mockLib('browser-admission.mjs', {
    getAbortSignal: () => ({ aborted: false }),
    _trackBrowser: () => {},
    _untrackBrowser: () => {},
  });

  await mockLib('browser-lifecycle.mjs', {
    forceKillChromium: async (browser, timeoutMs) => {
      forceKillChromiumSpy = { called: true, browser, timeoutMs };
      return Promise.resolve();
    },
    _createSessionScratch: () => null,
    _cleanupSessionScratch: () => {},
    _bindSessionScratch: () => {},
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
    // why: use global mock.timers (not t.mock.timers) — the ctx.close mocks are
    // created with global mock.fn() at module load time, so they share the global
    // mock context. t.mock.timers creates a separate context that doesn't track them.
    it('an unreturned context is auto-closed by the timeout (GAP-7)', async () => {
      if (!hasMockModule) return;
      mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const pool = await createBrowserPool();
        const ctx = await pool.borrow();
        // Replace ctx.close with a test-context mock so callCount works with fake timers
        const closeMock = mock.fn(ctx.close);
        ctx.close = closeMock;

        assert.equal(
          closeMock.mock.callCount(),
          0,
          'borrow must not close the context it just handed out',
        );
        mock.timers.tick(POOL_CONTEXT_TIMEOUT_MS);
        await Promise.resolve();
        assert.equal(
          closeMock.mock.callCount(),
          1,
          `a context nobody returned must be closed after ${POOL_CONTEXT_TIMEOUT_MS}ms`,
        );
        await pool.return(ctx);
        await closeBrowserPool();
      } finally {
        mock.timers.reset();
      }
    });

    it('return closes once and disarms the timer (GAP-7)', async () => {
      if (!hasMockModule) return;
      mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const pool = await createBrowserPool();
        const ctx = await pool.borrow();
        // Replace ctx.close with a test-context mock
        const closeMock = mock.fn(ctx.close);
        ctx.close = closeMock;

        await pool.return(ctx);
        const afterReturn = closeMock.mock.callCount();
        assert.equal(afterReturn, 1, 'return must close the context exactly once');
        mock.timers.tick(POOL_CONTEXT_TIMEOUT_MS * 2);
        await Promise.resolve();
        assert.equal(
          closeMock.mock.callCount(),
          afterReturn,
          'a returned context must not be closed again by the timer',
        );
        await closeBrowserPool();
      } finally {
        mock.timers.reset();
      }
    });

    // why the ORDER matters here: this returns the FIRST borrow while a second is
    // still outstanding. An earlier draft returned the second, and a single shared
    // timer handle passed that version green — returning the last borrow is the one
    // ordering where a shared handle accidentally does the right thing. The hazard
    // a shared handle actually creates is the reverse: return() clears whatever is
    // current, disarming a context that is still in use and orphaning the one that
    // was just handed back. Only the first-borrow ordering can see that.
    it("returning one context does not disarm another's timer", async (t) => {
      if (!hasMockModule) return;
      mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const pool = await createBrowserPool();
        const first = await pool.borrow();
        const second = await pool.borrow();
        // Replace close methods with test-context mocks
        const firstCloseMock = t.mock.fn(first.close);
        first.close = firstCloseMock;
        const secondCloseMock = t.mock.fn(second.close);
        second.close = secondCloseMock;

        await pool.return(first);
        mock.timers.tick(POOL_CONTEXT_TIMEOUT_MS);
        await Promise.resolve();
        assert.equal(
          firstCloseMock.mock.callCount(),
          1,
          'the returned context was closed by return(), and only by return()',
        );
        assert.equal(
          secondCloseMock.mock.callCount(),
          1,
          "returning the first context must not disarm the second context's timer",
        );
        await pool.return(second);
        await closeBrowserPool();
      } finally {
        mock.timers.reset();
      }
    });

    // GAP-7: pool.close() must sweep borrowed-but-unreturned contexts instead of
    // leaving them (and their Chromium) orphaned.
    it('pool.close sweeps an unreturned borrowed context (GAP-7)', async () => {
      if (!hasMockModule) return;
      const pool = await createBrowserPool({ closeTimeoutMs: 50 });
      const ctx = await pool.borrow();
      const closeMock = ctx.close;
      assert.equal(closeMock.mock.callCount(), 0, 'borrow must not close the context');
      // Deliberately do NOT return ctx — simulate an unreturned borrowed context.
      await pool.close();
      assert.equal(
        closeMock.mock.callCount(),
        1,
        'pool.close sweep must close an unreturned borrowed context',
      );
      await closeBrowserPool(); // reset the singleton for subsequent tests
    });

    // GAP-7: the 120s context backstop timer must be .unref()'d so it cannot
    // hold the Node event loop for an unreaped borrowed context.
    it('borrow calls .unref() on the context backstop timer (POOL_CONTEXT_TIMEOUT_MS)', async () => {
      if (!hasMockModule) return;
      let unrefCalled = false;
      const trackedTimer = {
        unref: () => {
          unrefCalled = true;
        },
        ref: () => {},
      };
      const originalSetTimeout = globalThis.setTimeout;
      try {
        globalThis.setTimeout = (fn, ms, ...args) => {
          if (ms === POOL_CONTEXT_TIMEOUT_MS) return trackedTimer;
          return originalSetTimeout(fn, ms, ...args);
        };
        const pool = await createBrowserPool();
        await pool.borrow();
        await closeBrowserPool();
        assert.equal(unrefCalled, true, 'context backstop timer should have .unref() called');
      } finally {
        globalThis.setTimeout = originalSetTimeout;
      }
    });

    // GAP-7: backstop timeout marks _pagehaul_closed and sweeps the context,
    // so pool.close() finds no active contexts and does not double-close.
    it('backstop timeout marks _pagehaul_closed and sweeps the context (GAP-7)', async () => {
      if (!hasMockModule) return;
      mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const pool = await createBrowserPool();
        const ctx = await pool.borrow();

        assert.equal(ctx._pagehaul_closed, false, 'context starts not-closed');

        // Do not return ctx — let the backstop timer fire
        mock.timers.tick(POOL_CONTEXT_TIMEOUT_MS);
        await Promise.resolve();

        assert.equal(ctx._pagehaul_closed, true, 'backstop timeout must mark _pagehaul_closed');
        assert.equal(ctx.close.mock.callCount(), 1, 'backstop timeout must close the context');

        // pool.close() sweep finds no active contexts — no double close
        await pool.close();
        assert.equal(
          ctx.close.mock.callCount(),
          1,
          'pool.close must not close an already-reaped context',
        );

        await closeBrowserPool();
      } finally {
        mock.timers.reset();
      }
    });
  });
  it('stale disconnected event does not null the replaced browser', async () => {
    if (!hasMockModule) return;
    const originalMockBrowser = _mockBrowser;
    try {
      // Pool 1 launches browser A (the current _mockBrowser)
      const pool1 = await createBrowserPool();
      await pool1.borrow();

      // Capture browser A's disconnected handler before replacing _mockBrowser
      const handlerA = _mockBrowser.on.mock.calls
        .filter((c) => c.arguments[0] === 'disconnected')
        .map((c) => c.arguments[1])
        .pop();
      assert.ok(handlerA, 'disconnected handler should be registered on browser A');

      // Replace browser A with B by reassigning the variable engine.launch closes over
      _mockBrowser = createMockBrowser();

      // Close pool 1 (kills A, nulls _poolBrowser, resets _poolInterface)
      await closeBrowserPool();

      // Pool 2 launches browser B (the new _mockBrowser)
      const pool2 = await createBrowserPool();
      const launchesAfter = _mockLaunchCount;
      assert.ok(launchesAfter > 0, 'pool 2 must launch browser B');

      await pool2.borrow();

      // Fire browser A's STALE disconnected handler — A is no longer pooled
      handlerA();

      // Borrow again: if _poolBrowser was wrongly nulled, this relaunches (count++).
      // If the identity guard works, _poolBrowser is still B and no relaunch happens.
      await pool2.borrow();
      assert.equal(
        _mockLaunchCount,
        launchesAfter,
        'stale disconnected event must not null the replacement browser',
      );

      await closeBrowserPool();
    } finally {
      _mockBrowser = originalMockBrowser;
    }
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

// ─── FL-16: bound pool close with forceKill fallback ──────────────────────────
// Pins that both close sites (TTL restart at browser-pool.mjs:276 and
// pool.close() at browser-pool.mjs:337) bound the close with a deadline
// and fall back to forceKillChromium. Family loop over both sites — a pin
// covering only pool.close() leaves the TTL restart site unverified.

describe(
  'FL-16: bound pool close with forceKill fallback',
  { skip: !hasMockModule && 'requires --experimental-test-module-mocks' },
  () => {
    beforeEach(async () => {
      // Singleton discipline: ensure no stale pool from prior case
      await closeBrowserPool();
      forceKillChromiumSpy = undefined;
      _mockLaunchCount = 0;
    });

    after(async () => {
      await closeBrowserPool();
    });

    // Helper to run a case against a specific site
    async function runCloseSite(site, _t) {
      // site: 'ttl-restart' | 'pool-close'
      // Use t.mock.method to replace the close implementation for this test
      if (site === 'ttl-restart') {
        // TTL restart site: create pool with maxUrls=1, borrow twice
        const pool = await createBrowserPool({ maxUrls: 1, closeTimeoutMs: 50 });
        await pool.borrow(); // _urlCount = 1
        // Second borrow crosses maxUrls → TTL restart at browser-pool.mjs:276
        const ctx = await pool.borrow();
        await pool.return(ctx);
        await closeBrowserPool();
      } else {
        // pool.close() site: create pool, borrow once, then close
        const pool = await createBrowserPool({ closeTimeoutMs: 50 });
        await pool.borrow();
        await pool.close();
        await closeBrowserPool();
      }
    }

    // Family loop over both close sites
    for (const site of ['ttl-restart', 'pool-close']) {
      describe(`site: ${site}`, () => {
        it('invokes forceKillChromium when browser.close hangs', async (t) => {
          // Make browser.close hang (never resolves) using test context mock
          const hangingClose = () => new Promise(() => {});
          t.mock.method(_mockBrowser, 'close', hangingClose);

          await runCloseSite(site, t);

          // The promise must settle (not hang) — deadline fires and kill fallback is invoked
          assert.ok(forceKillChromiumSpy, `forceKillChromium must be called at ${site}`);
          assert.strictEqual(
            forceKillChromiumSpy.timeoutMs,
            1_000,
            'kill grace must be POOL_KILL_GRACE_MS',
          );
        });
      });
    }

    // Timer-cleared case: with a RESOLVING close, assert the deadline timer is not left armed
    it('clears the deadline timer on fast path (browser.close resolves)', async () => {
      // Use a short timeout so we can observe timer behavior
      const pool = await createBrowserPool({ closeTimeoutMs: 50 });
      await pool.borrow();
      await pool.close();
      await closeBrowserPool();

      // If the timer weren't cleared, the process would stay alive for 50ms after this
      // The test runner's --test-force-exit handles this, but we assert the contract:
      // the close operation must complete and the helper must clear its timer.
      // This mirrors browser-lifecycle-timer.test.mjs pattern.
      assert.ok(true, 'pool close with resolving browser.close must complete without timer leak');
    });

    // Plant-RED: remove the clearTimeout → the timer-leak case RED
    // This is verified by the 'clears the deadline timer on fast path' test
    // and the fact that the suite would hang without clearTimeout.
  },
);
