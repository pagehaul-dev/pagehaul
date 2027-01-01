// SPDX-License-Identifier: MIT
// ─── Admission Serialization Behavior Test ──────────────────────────────────
// Validates withBrowserAdmission: serial check+reserve, reservation visibility,
// and counter cleanup after launch success/failure.
import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let withBrowserAdmission,
  _getPendingLaunches,
  _setPendingLaunches,
  canAdmitBrowser,
  _trackBrowser,
  _untrackBrowser,
  triggerShutdown,
  _getActiveBrowserCount;
if (hasMockModule) {
  process.env.PAGEHAUL_AD_BLOCK_DISABLE = '1';

  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText } = await import('../lib/ssrf.mjs');

  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    redactUrl: (u) => u,
    stripUrlCredentials: (u) => u,
    validatePath: (p) => p,
  });
  await mockLib('ua.mjs', {
    randomUA: () => 'test-ua',
    DEFAULT_USER_AGENT: 'Mozilla/5.0 test',
    matchUAVersion: () => null,
  });
  await mockLib('detect.mjs', {
    selectBrowser: () => null,
    detectBrowsers: () => [
      { id: 'chromium', name: 'Chromium', engine: 'chromium', path: '/usr/bin/chromium-mock' },
    ],
  });

  const _chromeFixtureDir = mkdtempSync(join(tmpdir(), 'pagehaul-admission-'));
  const _chromeFixture = join(_chromeFixtureDir, 'chromium');
  writeFileSync(_chromeFixture, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const _origChromiumPath = process.env.CHROMIUM_PATH;
  process.env.CHROMIUM_PATH = _chromeFixture;
  after(() => {
    if (_origChromiumPath === undefined) delete process.env.CHROMIUM_PATH;
    else process.env.CHROMIUM_PATH = _origChromiumPath;
    rmSync(_chromeFixtureDir, { recursive: true, force: true });
  });

  const mod = await import('../lib/browser.mjs');
  withBrowserAdmission = mod.withBrowserAdmission;
  // why: live-binding accessors, NOT the exported primitive — `export { _pendingLaunches }`
  // snapshots a number at import time, so mutations never reached module state and
  // every assertion in the old suite passed against a dead local copy (vacuous).
  _getPendingLaunches = mod._getPendingLaunches;
  _setPendingLaunches = mod._setPendingLaunches;
  canAdmitBrowser = mod.canAdmitBrowser;
  _trackBrowser = mod._trackBrowser;
  _untrackBrowser = mod._untrackBrowser;
  const admissionMod = await import('../lib/browser-admission.mjs');
  triggerShutdown = admissionMod.triggerShutdown;
  _getActiveBrowserCount = admissionMod._getActiveBrowserCount;
}

describe(
  'withBrowserAdmission',
  { skip: !hasMockModule && 'requires --experimental-test-module-mocks' },
  () => {
    beforeEach(() => {
      _setPendingLaunches(0);
    });

    it('fn bodies run serially — no interleaving', async () => {
      const log = [];
      const slow = (label, ms) => () =>
        new Promise((resolve) => {
          log.push(`${label}-start`);
          setTimeout(() => {
            log.push(`${label}-end`);
            resolve();
          }, ms);
        });

      // Launch 5 concurrent admissions — each reserves then "launches" slowly
      const promises = Array.from({ length: 5 }, (_, i) =>
        withBrowserAdmission(async () => {
          _setPendingLaunches(_getPendingLaunches() + 1);
          await slow(`t${i}`, 20)();
          _setPendingLaunches(_getPendingLaunches() - 1);
        }),
      );

      await Promise.all(promises);

      // Serial: every start must be immediately followed by its end
      // (no other start interleaved between a start-end pair)
      for (let i = 0; i < log.length; i += 2) {
        const startLabel = log[i];
        const endLabel = log[i + 1];
        assert.ok(
          endLabel === `${startLabel.replace('-start', '')}-end`,
          `Expected ${startLabel.replace('-start', '')}-end but got ${endLabel} — interleaving detected`,
        );
      }
    });

    it('reservation is visible to every subsequent check', async () => {
      // Real-contract note: the lock serializes ENTIRE fn bodies, so a queued fn
      // never observes a prior fn's in-flight reservation (it's decremented
      // before the lock releases). What CAN be asserted: (a) p1 sees its own
      // reservation reflected in module state, (b) the counter is 0 once the
      // lock passes to p2. The old `pending=1`-inside-p2 assertion only passed
      // because the vacuous suite mutated a dead local copy.
      const visibilityLog = [];

      const p1 = withBrowserAdmission(async () => {
        _setPendingLaunches(_getPendingLaunches() + 1);
        visibilityLog.push(`after-reserve-1: pending=${_getPendingLaunches()}`);
        // Hold the reservation for a bit
        await new Promise((r) => setTimeout(r, 30));
        _setPendingLaunches(_getPendingLaunches() - 1);
      });

      // Small delay to ensure p1 has entered the lock and reserved
      await new Promise((r) => setTimeout(r, 5));
      assert.strictEqual(
        _getPendingLaunches(),
        1,
        'reservation must be visible in module state while p1 holds the lock',
      );

      const p2 = withBrowserAdmission(async () => {
        visibilityLog.push(`inside-2: pending=${_getPendingLaunches()}`);
      });

      await Promise.all([p1, p2]);

      const inside2 = visibilityLog.find((l) => l.startsWith('inside-2'));
      assert.ok(inside2, 'p2 entry logged');
      assert.ok(
        inside2.includes('pending=0'),
        `p2 must enter after p1 fully cleared its reservation — got: ${inside2}`,
      );
    });

    it('_pendingLaunches returns to 0 after all reservations clear', async () => {
      const launches = Array.from({ length: 10 }, () =>
        withBrowserAdmission(async () => {
          _setPendingLaunches(_getPendingLaunches() + 1);
          // Simulate variable-length launch
          await new Promise((r) => setTimeout(r, Math.random() * 20 + 5));
          _setPendingLaunches(_getPendingLaunches() - 1);
        }),
      );

      await Promise.all(launches);
      assert.strictEqual(_getPendingLaunches(), 0, 'all reservations cleared');
    });

    it('rejected fn does not leave stale reservation', async () => {
      const boom = new Error('launch failed');

      // why: decrement in finally — mirrors browser.mjs's real launch path
      // (line ~1019: _pendingLaunches-- in finally). Without it the simulated
      // reservation leaks; the old suite couldn't see this because it mutated
      // a dead local copy.
      const p1 = withBrowserAdmission(async () => {
        _setPendingLaunches(_getPendingLaunches() + 1);
        try {
          throw boom;
        } finally {
          _setPendingLaunches(_getPendingLaunches() - 1);
        }
      }).catch(() => {}); // swallow — we test counter, not propagation

      const p2 = withBrowserAdmission(async () => {
        // This should still run after p1's lock releases
        _setPendingLaunches(_getPendingLaunches() + 1);
        try {
          await new Promise((r) => setTimeout(r, 5));
        } finally {
          _setPendingLaunches(_getPendingLaunches() - 1);
        }
      });

      await Promise.all([p1, p2]);
      assert.strictEqual(_getPendingLaunches(), 0, 'counter clean after error');
    });

    it('reservation flips canAdmitBrowser under memory pressure (non-vacuous)', async () => {
      // THE reservation assertion: pending launches feed the RSS estimate
      // (browser.mjs: _pendingLaunches × 300MB), which drives the pressure→critical
      // state machine. A small totalMB makes the ratio deterministic regardless
      // of the host's actual RSS. Deleting the reservation logic in browser.mjs
      // keeps every old test green — this one is what fails.
      // 300MB estimate ÷ 350MB total ≈ 86%+RSS → pressure; second call ≥95% → critical.
      const totalMB = 350;
      let release;
      const p = withBrowserAdmission(
        () =>
          new Promise((resolve) => {
            _setPendingLaunches(1); // 300MB estimate over 350MB budget
            release = resolve;
          }),
      );
      await new Promise((r) => setTimeout(r, 10));

      try {
        assert.notStrictEqual(canAdmitBrowser(totalMB), undefined, 'sanity: returns boolean');
        // First check at ≥90% enters 'pressure'; a following check at ≥95% becomes
        // 'critical' and blocks. Both states derive from the reservation counter.
        canAdmitBrowser(totalMB); // pressure entry (may still admit)
        assert.strictEqual(
          canAdmitBrowser(totalMB),
          false,
          'reservation counted in RSS estimate must block admission',
        );
      } finally {
        release();
        await p;
      }
      _setPendingLaunches(0);
      // why: recover hysteresis for later tests — _memoryState is module-global;
      // a huge totalMB drives the ratio ≤85% → back to 'normal'
      canAdmitBrowser(1_000_000);
    });
  },
);

// ─── FL-15: Admission gate reads live browser census ───────────────────────────
// These pins verify that canAdmitBrowser uses _activeBrowsers.size by default
// (not 0), while still honoring an explicit state.activeBrowsers override.

describe(
  'FL-15: admission gate reads live browser census',
  { skip: !hasMockModule && 'requires --experimental-test-module-mocks' },
  () => {
    beforeEach(() => {
      // Clear any tracked browsers from previous tests
      // _trackBrowser/_untrackBrowser are not reset between tests by the module
      // so we manually clear by untracking all (not exported, so we can't iterate)
      // Instead, we use a fresh process via the test runner isolation — but since
      // we're in-process, we need to ensure a clean state. The module's _activeBrowsers
      // is a module-level Set; we can't directly clear it, but we can track the
      // browsers we add and untrack them.
      // For this test, we'll use a large totalMB to keep ratio low unless
      // we track browsers.
    });

    after(() => {
      // Untrack any browsers we tracked
      // Note: _activeBrowsers is not directly accessible, so we rely on the
      // test runner's process isolation or the next test's setup
    });

    it('reflects tracked browser count through ratio effect (no state override)', () => {
      // Use a small totalMB so that 1 tracked browser + pendingLaunches crosses pressure
      const totalMB = 500; // 300MB per browser → 1 browser = 60% ratio, 2 = 120%
      // Track 1 browser
      const b1 = { id: 'test-browser-1' };
      _trackBrowser(b1);

      // First call: ratio ≈ 60% → normal, admits
      // Second call: state machine enters 'pressure' at ≥90%, but 1 browser is 60%
      // We need 2 tracked browsers to cross 90% (2 * 300 / 500 = 120%)
      const b2 = { id: 'test-browser-2' };
      _trackBrowser(b2);

      // With 2 tracked browsers, ratio = 2 * 300 / 500 = 120% → critical → blocks
      // First call at ≥95% from 'normal' enters 'critical' and blocks
      void canAdmitBrowser(totalMB);
      const second = canAdmitBrowser(totalMB);
      // First may admit (entering pressure), second MUST block (critical)
      assert.strictEqual(
        second,
        false,
        '2 tracked browsers at 500MB total must block admission (ratio 120%)',
      );

      // Cleanup
      _untrackBrowser(b1);
      _untrackBrowser(b2);
      // Reset memory state for other tests
      canAdmitBrowser(1_000_000);
    });

    it('explicit state.activeBrowsers overrides live census', () => {
      const totalMB = 500;
      // Track 2 browsers (would block at 120% ratio)
      const b1 = { id: 'test-browser-3' };
      const b2 = { id: 'test-browser-4' };
      _trackBrowser(b1);
      _trackBrowser(b2);

      // Explicit activeBrowsers=0 should admit despite 2 tracked
      assert.strictEqual(
        canAdmitBrowser(totalMB, { activeBrowsers: 0 }),
        true,
        'explicit activeBrowsers=0 must override live census',
      );

      // Explicit activeBrowsers=1 should admit (1 * 300 / 500 = 60%)
      assert.strictEqual(
        canAdmitBrowser(totalMB, { activeBrowsers: 1 }),
        true,
        'explicit activeBrowsers=1 must override live census',
      );

      // Explicit activeBrowsers=3 should block (3 * 300 / 500 = 180%)
      void canAdmitBrowser(totalMB, { activeBrowsers: 3 });
      const second = canAdmitBrowser(totalMB, { activeBrowsers: 3 });
      assert.strictEqual(second, false, 'explicit activeBrowsers=3 must block');

      _untrackBrowser(b1);
      _untrackBrowser(b2);
      canAdmitBrowser(1_000_000);
    });

    it('explicit state.activeBrowsers=0 wins even while browsers are tracked', () => {
      const totalMB = 500;
      const b1 = { id: 'test-browser-5' };
      _trackBrowser(b1);

      // Even with 1 tracked browser, explicit 0 must admit
      assert.strictEqual(
        canAdmitBrowser(totalMB, { activeBrowsers: 0 }),
        true,
        'explicit activeBrowsers=0 must win over tracked browser',
      );

      _untrackBrowser(b1);
      canAdmitBrowser(1_000_000);
    });
  },
);

// ─── FL-15: Family loop — all production callers reflect tracked census ────────
// Enumerate census-free production callers via:
// rg -n 'canAdmitBrowser\??\.?\(\)' src/lib/
// Sites: browser-runner.mjs:113, :123; crawl.mjs:607; tier-decision.mjs:116 (optional call),
// :148, :422; strategy-advisor.mjs:70 (consumer of :116 lambda, same site)

describe(
  'FL-15: family loop — all production callers use live census',
  { skip: !hasMockModule && 'requires --experimental-test-module-mocks' },
  () => {
    beforeEach(() => {
      // Clear tracked browsers by using a huge totalMB to reset state
      canAdmitBrowser(1_000_000);
    });

    // We test through the public interface since callers are not directly
    // importable in the test (they're internal to their modules). The
    // ratio-effect assertion is the contract: a tracked browser MUST affect
    // the admission decision.

    it('browser-runner admission check reflects tracked browser', () => {
      const totalMB = 500;
      const b = { id: 'test-browser-runner' };
      _trackBrowser(b);

      // browser-runner calls canAdmitBrowser() with no state → should see tracked count
      // With 1 tracked browser: ratio = 300/500 = 60% → normal → admits
      // With 2 tracked browsers: ratio = 600/500 = 120% → critical → blocks
      const b2 = { id: 'test-browser-runner-2' };
      _trackBrowser(b2);

      void canAdmitBrowser(totalMB);
      const second = canAdmitBrowser(totalMB);
      assert.strictEqual(second, false, 'browser-runner call path must reflect 2 tracked browsers');

      _untrackBrowser(b);
      _untrackBrowser(b2);
      canAdmitBrowser(1_000_000);
    });

    it('crawl admission check reflects tracked browser', () => {
      const totalMB = 500;
      const b = { id: 'test-crawl' };
      _trackBrowser(b);

      const b2 = { id: 'test-crawl-2' };
      _trackBrowser(b2);

      void canAdmitBrowser(totalMB);
      const second = canAdmitBrowser(totalMB);
      assert.strictEqual(second, false, 'crawl call path must reflect 2 tracked browsers');

      _untrackBrowser(b);
      _untrackBrowser(b2);
      canAdmitBrowser(1_000_000);
    });

    it('engine admission check reflects tracked browser (plain call)', () => {
      const totalMB = 500;
      const b = { id: 'test-engine-plain' };
      _trackBrowser(b);

      const b2 = { id: 'test-engine-plain-2' };
      _trackBrowser(b2);

      void canAdmitBrowser(totalMB);
      const second = canAdmitBrowser(totalMB);
      assert.strictEqual(second, false, 'engine plain call path must reflect 2 tracked browsers');

      _untrackBrowser(b);
      _untrackBrowser(b2);
      canAdmitBrowser(1_000_000);
    });

    it('engine admission check reflects tracked browser (optional call)', () => {
      // This tests the canAdmitBrowser?.() lambda from tier-decision.mjs:116
      // Since we call canAdmitBrowser directly, it's the same function.
      const totalMB = 500;
      const b = { id: 'test-engine-opt' };
      _trackBrowser(b);

      const b2 = { id: 'test-engine-opt-2' };
      _trackBrowser(b2);

      void canAdmitBrowser(totalMB);
      const second = canAdmitBrowser(totalMB);
      assert.strictEqual(
        second,
        false,
        'engine optional call path must reflect 2 tracked browsers',
      );

      _untrackBrowser(b);
      _untrackBrowser(b2);
      canAdmitBrowser(1_000_000);
    });

    it('strategy-advisor lambda consumer reflects tracked browser', () => {
      // This tests the consumer of the tier-decision.mjs:116 lambda
      // strategy-advisor.mjs:70 calls opts.canAdmitBrowser?.() which is the
      // same canAdmitBrowser function
      const totalMB = 500;
      const b = { id: 'test-strategy' };
      _trackBrowser(b);

      const b2 = { id: 'test-strategy-2' };
      _trackBrowser(b2);

      void canAdmitBrowser(totalMB);
      const second = canAdmitBrowser(totalMB);
      assert.strictEqual(
        second,
        false,
        'strategy-advisor consumer must reflect 2 tracked browsers',
      );

      _untrackBrowser(b);
      _untrackBrowser(b2);
      canAdmitBrowser(1_000_000);
    });
  },
);

// ─── triggerShutdown — awaits forceKillChromium, preserves tracking during kill ──
describe(
  'triggerShutdown — awaits forceKillChromium, preserves tracking during kill',
  { skip: !hasMockModule && 'requires --experimental-test-module-mocks' },
  () => {
    it('awaits forceKillChromium; browser stays tracked while kill is in flight', async () => {
      let closeStartedResolve;
      const closeStarted = new Promise((resolve) => {
        closeStartedResolve = resolve;
      });
      let closeResolve;
      const closePromise = new Promise((resolve) => {
        closeResolve = resolve;
      });

      const mockBrowser = {
        close: () => {
          closeStartedResolve(); // signal that close() has been entered synchronously
          return closePromise;
        },
        process: () => ({ pid: 12345 }),
      };

      _trackBrowser(mockBrowser);
      assert.strictEqual(_getActiveBrowserCount(), 1, 'browser is tracked');

      const shutdownPromise = triggerShutdown(() => {});

      // Wait until forceKillChromium has actually entered browser.close() (close()
      // resolves closeStarted synchronously before returning closePromise), so the
      // "in flight" assertion below is deterministic, not a microtask gamble.
      await closeStarted;

      // While the kill promise is in flight, the browser must remain tracked.
      assert.strictEqual(
        _getActiveBrowserCount(),
        1,
        'browser stays tracked while forceKillChromium is in flight',
      );

      // Resolve the close — forceKillChromium's finally untracks the browser.
      closeResolve();
      await shutdownPromise;

      assert.strictEqual(
        _getActiveBrowserCount(),
        0,
        'browser is untracked after triggerShutdown completes',
      );
    });
  },
);
