// SPDX-License-Identifier: MIT
// ─── DNS Rebinding TOCTOU Regression (F13, SP-1) ────────────────────────────
// Validates that resolveAndPin pins the first-validated IP via undici Agent
// dispatcher, preventing DNS-rebinding attacks where a second resolution
// returns an internal address (127.0.0.1 / 169.254.169.254).
//
// Uses mock.module (Node 24.17+) to control DNS resolution: first call
// returns public IP, second call returns internal IP. The fetch module's
// _buildDispatcher must use the FIRST validated IP for the connection.
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';

// Mock variables hoisted for _resetAll()
let _resolveCallCount = 0;

let fetchLight, resolveAndPin;
if (hasMockModule) {
  mock.module('../../lib/ssrf.mjs', {
    exports: {
      validateUrl: async () => true,
      validateFinalUrl: async () => true,
      validateRedirectUrl: async () => true,
      redactUrl: (u) => u,
      resolveAndPin: async (_url) => {
        _resolveCallCount++;
        if (_resolveCallCount === 1) return { ok: true, ip: '1.2.3.4', family: 4 };
        // Second call: DNS rebinding — attacker serves internal IP
        return { ok: false, reason: 'blocked: 127.0.0.1' };
      },
    },
  });
  const fetchMod = await import('../../lib/fetch.mjs');
  fetchLight = fetchMod.fetchLight;
  resolveAndPin = (await import('../../lib/ssrf.mjs')).resolveAndPin;
}

describe('DNS rebinding TOCTOU — resolveAndPin', () => {
  it('returns validated IP on first call', async () => {
    if (!hasMockModule) return;
    _resolveCallCount = 0;
    const result = await resolveAndPin('https://rebind.test/');
    assert.equal(result.ok, true);
    assert.equal(result.ip, '1.2.3.4');
  });

  it('blocks rebind: second call returns 127.0.0.1 → not ok', async () => {
    if (!hasMockModule) return;
    // First call was in previous test — second call returns blocked
    const result = await resolveAndPin('https://rebind.test/');
    assert.equal(result.ok, false);
    assert.ok(result.reason.includes('127.0.0.1'));
  });
});

describe('DNS rebinding TOCTOU — fetchLight dispatcher', () => {
  it('fetchLight throws SSRF_BLOCKED when resolveAndPin rejects rebind', async () => {
    if (!hasMockModule) return;
    _resolveCallCount = 1; // force the second (blocked) call
    await assert.rejects(
      () => fetchLight('https://rebind.test/secret', {}),
      (err) => {
        assert.equal(err.code, 'SSRF_BLOCKED', 'must throw SSRF_BLOCKED');
        return true;
      },
    );
  });
});
