// SPDX-License-Identifier: MIT
// ─── DNS Rebinding TOCTOU Regression (F13, SP-1) ────────────────────────────
// Validates that resolveAndPin pins the first-validated IP via undici Agent
// dispatcher, preventing DNS-rebinding attacks where a second resolution
// returns an internal address (127.0.0.1 / 169.254.169.254).
//
// Council fix (non-vacuous rewrite): the old suite mocked resolveAndPin and
// then called resolveAndPin — re-testing the mock, never the pinning closure
// in fetch.mjs. This version mocks ONLY the DNS/SSRF layer and proves the pin
// is consumed end-to-end:
//   - Pinned test: fetchLight('http://rebind.test:PORT/') must succeed against
//     a local 127.0.0.1 server. 'rebind.test' is a reserved TLD that NEVER
//     resolves — the request only connects if the Agent's custom lookup
//     returns the pinned IP. Deleting the pin block → undici default DNS →
//     ENOTFOUND → test fails. This is the regression tripwire.
//   - Blocked test: a rebind (second resolution → internal IP) must throw
//     SSRF_BLOCKED from _buildDispatcher before any connection attempt.
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';

let _resolveCallCount = 0;

let fetchLight;
if (hasMockModule) {
  // Mock ONLY the DNS/SSRF layer — the unit under test is fetch.mjs's
  // pinning dispatcher construction, which must NOT be mocked.
  mock.module('../../lib/ssrf.mjs', {
    exports: {
      validateUrl: async () => true,
      validateFinalUrl: async () => true,
      validateRedirectUrl: async () => true,
      redactUrl: (u) => u,
      resolveAndPin: async (_url) => {
        _resolveCallCount++;
        if (_resolveCallCount === 1) return { ok: true, ip: '127.0.0.1', family: 4 };
        // Subsequent resolution: DNS rebinding — attacker serves internal IP
        return { ok: false, reason: 'blocked: 169.254.169.254' };
      },
    },
  });

  const fetchMod = await import('../../lib/fetch.mjs');
  fetchLight = fetchMod.fetchLight;

  describe('DNS rebinding TOCTOU — fetchLight dispatcher pins the IP', () => {
    // Local server stands in for the "pinned" IP target. The mock pins
    // rebind.test → 127.0.0.1, so the pinned Agent connects HERE. Without the
    // pin, 'rebind.test' (reserved TLD) fails DNS resolution.
    let server, port;
    const BODY = '<html><body>' + '<p>Real article content. '.repeat(30) + '</p></body></html>';

    describe('pinned connection succeeds against the pinned IP', () => {
      it('connects to the pinned IP, not DNS (rebind.test never resolves)', async () => {
        server = createServer((_req, res) => {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(BODY);
        });
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        port = server.address().port;

        try {
          _resolveCallCount = 0; // first call → pin to 127.0.0.1
          const html = await fetchLight(`http://rebind.test:${port}/`, {
            skipThrottle: true,
            _jar: new Map(),
          });
          // THE assertion the old suite never made: the request only succeeds
          // if the Agent's lookup consumed the pinned 127.0.0.1 — the hostname
          // has no DNS record, so the default resolver would have ENOTFOUND'd.
          assert.ok(
            html.includes('Real article content'),
            'body must come from the local server via the pinned IP',
          );
        } finally {
          server.close();
        }
      });
    });

    it('blocks rebind: second resolution → internal IP throws SSRF_BLOCKED before fetch', async () => {
      _resolveCallCount = 1; // force the second (blocked) resolution
      await assert.rejects(
        () =>
          fetchLight('https://rebind.test/secret', {
            skipThrottle: true,
            _jar: new Map(),
          }),
        (err) => {
          assert.equal(err.code, 'SSRF_BLOCKED', 'must throw SSRF_BLOCKED');
          return true;
        },
      );
    });
  });
}

// Suite for environments without mock.module — keeps file importable everywhere
describe('DNS rebinding TOCTOU (no mock.module support)', () => {
  it('suite skipped without --experimental-test-module-mocks', () => {
    if (hasMockModule) return;
    assert.ok(true, 'trivially passes; real assertions live in the mocked suite');
  });
});
