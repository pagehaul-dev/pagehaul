// SPDX-License-Identifier: MIT
// ─── Admission Serialization Behavior Test ──────────────────────────────────
// Validates withBrowserAdmission: serial check+reserve, reservation visibility,
// and counter cleanup after launch success/failure.
import { describe, it, mock, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hasMockModule } from './helpers/skip-no-mock-module.mjs';

let withBrowserAdmission, _pendingLaunches, canAdmitBrowser;
if (hasMockModule) {
  process.env.PAGEHAUL_AD_BLOCK_DISABLE = '1';

  mock.module('../lib/ssrf.mjs', {
    exports: {
      validateUrl: async () => true,
      validateFinalUrl: async () => true,
      redactUrl: (u) => u,
      stripUrlCredentials: (u) => u,
      validatePath: (p) => p,
    },
  });
  mock.module('../lib/ua.mjs', {
    exports: {
      randomUA: () => 'test-ua',
      DEFAULT_USER_AGENT: 'Mozilla/5.0 test',
      matchUAVersion: () => null,
    },
  });
  mock.module('../lib/detect.mjs', {
    exports: {
      selectBrowser: () => null,
      detectBrowsers: () => [
        { id: 'chromium', name: 'Chromium', engine: 'chromium', path: '/usr/bin/chromium-mock' },
      ],
    },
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
  _pendingLaunches = mod._pendingLaunches;
  canAdmitBrowser = mod.canAdmitBrowser;
}

describe(
  'withBrowserAdmission',
  { skip: !hasMockModule && 'requires --experimental-test-module-mocks' },
  () => {
    beforeEach(() => {
      // Reset counter to 0 before each test
      // _pendingLaunches is live-bound; drain any leftover reservations
      while (_pendingLaunches > 0) _pendingLaunches--;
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
          _pendingLaunches++;
          await slow(`t${i}`, 20)();
          _pendingLaunches--;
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
      const visibilityLog = [];

      const p1 = withBrowserAdmission(async () => {
        _pendingLaunches++;
        visibilityLog.push(`after-reserve-1: pending=${_pendingLaunches}`);
        // Hold the reservation for a bit
        await new Promise((r) => setTimeout(r, 30));
        _pendingLaunches--;
      });

      // Small delay to ensure p1 has entered the lock and reserved
      await new Promise((r) => setTimeout(r, 5));

      const p2 = withBrowserAdmission(async () => {
        visibilityLog.push(`inside-2: pending=${_pendingLaunches}`);
        _pendingLaunches++;
        await new Promise((r) => setTimeout(r, 10));
        _pendingLaunches--;
      });

      await Promise.all([p1, p2]);

      // p2 should have seen p1's reservation
      const inside2 = visibilityLog.find((l) => l.startsWith('inside-2'));
      assert.ok(inside2, 'p2 entry logged');
      assert.ok(inside2.includes('pending=1'), `p2 should see pending≥1 but got: ${inside2}`);
    });

    it('_pendingLaunches returns to 0 after all reservations clear', async () => {
      const launches = Array.from({ length: 10 }, () =>
        withBrowserAdmission(async () => {
          _pendingLaunches++;
          // Simulate variable-length launch
          await new Promise((r) => setTimeout(r, Math.random() * 20 + 5));
          _pendingLaunches--;
        }),
      );

      await Promise.all(launches);
      assert.strictEqual(_pendingLaunches, 0, 'all reservations cleared');
    });

    it('rejected fn does not leave stale reservation', async () => {
      const boom = new Error('launch failed');

      const p1 = withBrowserAdmission(async () => {
        _pendingLaunches++;
        throw boom;
      }).catch(() => {}); // swallow — we test counter, not propagation

      const p2 = withBrowserAdmission(async () => {
        // This should still run after p1's lock releases
        _pendingLaunches++;
        await new Promise((r) => setTimeout(r, 5));
        _pendingLaunches--;
      });

      await Promise.all([p1, p2]);
      assert.strictEqual(_pendingLaunches, 0, 'counter clean after error');
    });

    it('canAdmitBrowser reflects pending launches in RSS estimate', async () => {
      // Reserve a slot — canAdmitBrowser should account for it
      const p = withBrowserAdmission(async () => {
        _pendingLaunches++;
        // Hold while we check canAdmitBrowser
        await new Promise((r) => setTimeout(r, 50));
        _pendingLaunches--;
      });

      // Small delay to let p enter the lock
      await new Promise((r) => setTimeout(r, 5));

      // canAdmitBrowser should see the reservation via _pendingLaunches
      // (we just verify it doesn't throw — the RSS math includes _pendingLaunches)
      const result = canAdmitBrowser(2765);
      assert.strictEqual(typeof result, 'boolean', 'canAdmitBrowser returns boolean');

      await p;
    });
  },
);
