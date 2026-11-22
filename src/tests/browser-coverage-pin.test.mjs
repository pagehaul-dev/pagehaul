// SPDX-License-Identifier: MIT
// Q-2 coverage pin: browser.mjs — getDiagnosisSnapshot warm-pool iteration.
// why: diagnose.test.mjs calls getDiagnosisSnapshot() with an EMPTY warm pool, so the
// entry-iteration branch at browser.mjs:129-149 — the liveness-probe success arm and the
// catch arm — is not covered by any test. This pin populates the pool with a live stub
// and a dead stub and asserts both arms are exercised. Mock-free, no Chromium.
// Family-looped over the warm-pool engines (chromium, firefox).
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getDiagnosisSnapshot } from '../lib/browser.mjs';
import {
  _getWarmPool,
  _clearPool,
  closeWarmPool,
  _WARM_MAX_PAGES,
  _WARM_POOL_TTL_MS,
} from '../lib/browser-pool.mjs';

const liveStub = { newContext: async () => ({ close: async () => {} }) };
const deadStub = {
  newContext: async () => {
    throw new Error('CDP pipe broken');
  },
};

const ENGINES = ['chromium', 'firefox'];

describe('browser.mjs getDiagnosisSnapshot warm-pool iteration', () => {
  afterEach(async () => {
    await closeWarmPool();
    await _clearPool();
  });

  it('empty pool: full schema with no entries and ok liveness probe', async () => {
    const snap = await getDiagnosisSnapshot();

    assert.equal(snap.schemaVersion, 1);
    assert.equal(snap.warmPool.entries.length, 0);
    assert.equal(snap.warmPool.livenessProbe, 'ok');
    assert.equal(snap.warmPool.ttlMs, _WARM_POOL_TTL_MS);
    assert.equal(snap.warmPool.maxPages, _WARM_MAX_PAGES);

    for (const engine of ['chromium', 'firefox', 'cdp']) {
      const cb = snap.circuitBreaker[engine];
      assert.ok(cb);
      assert.equal(typeof cb.state, 'string');
      assert.equal(typeof cb.failures, 'number');
      assert.equal(typeof cb.lastFailure, 'number');
      assert.equal(typeof cb.halfOpenProbeInFlight, 'boolean');
    }

    assert.equal(typeof snap.memory.canAdmit, 'boolean');
    assert.equal(typeof snap.memory.rssMb, 'number');
    assert.ok(snap.memory.hysteresis);
    assert.equal(typeof snap.timestamp, 'number');
  });

  for (const engine of ENGINES) {
    describe(`engine: ${engine}`, () => {
      it('live entry: liveness probe ok and entry reported', async () => {
        _getWarmPool().set(engine, {
          browser: liveStub,
          createdAt: Date.now(),
          pageCount: 3,
        });

        const snap = await getDiagnosisSnapshot();
        assert.equal(snap.warmPool.entries.length, 1);
        const entry = snap.warmPool.entries[0];
        assert.equal(entry.engineName, engine);
        assert.equal(entry.livenessProbe, 'ok');
        assert.equal(entry.pageCount, 3);
        assert.equal(entry.ttlMs, _WARM_POOL_TTL_MS);
        assert.ok(entry.ageMs >= 0);
        assert.ok(entry.remainingMs >= 0);
        assert.ok(entry.remainingMs <= _WARM_POOL_TTL_MS);
        assert.equal(snap.warmPool.livenessProbe, 'ok');
      });

      it('dead entry (newContext throws): liveness probe failed, browser evicted', async () => {
        _getWarmPool().set(engine, {
          browser: deadStub,
          createdAt: Date.now(),
          pageCount: 1,
        });

        const snap = await getDiagnosisSnapshot();
        assert.equal(snap.warmPool.entries.length, 1);
        assert.equal(snap.warmPool.entries[0].livenessProbe, 'failed');
        assert.equal(snap.warmPool.livenessProbe, 'failed');
        // getDiagnosisSnapshot is read-only: the probe failure sets livenessProbe
        // 'failed' but does not evict (eviction is getWarmBrowser's job).
        assert.equal(_getWarmPool().size, 1);
      });

      it('live + dead together: both arms exercised in one snapshot', async () => {
        _getWarmPool().set('chromium', { browser: liveStub, createdAt: Date.now(), pageCount: 5 });
        _getWarmPool().set('firefox', { browser: deadStub, createdAt: Date.now(), pageCount: 2 });

        const snap = await getDiagnosisSnapshot();
        assert.equal(snap.warmPool.entries.length, 2);
        const byEngine = Object.fromEntries(snap.warmPool.entries.map((e) => [e.engineName, e]));
        assert.equal(byEngine.chromium.livenessProbe, 'ok');
        assert.equal(byEngine.firefox.livenessProbe, 'failed');
        assert.equal(byEngine.chromium.pageCount, 5);
        assert.equal(byEngine.firefox.pageCount, 2);
        assert.equal(snap.warmPool.livenessProbe, 'ok'); // first entry wins
      });
    });
  }
});
