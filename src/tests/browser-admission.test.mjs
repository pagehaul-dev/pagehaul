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

let withBrowserAdmission, _getPendingLaunches, _setPendingLaunches, canAdmitBrowser;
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
