// SPDX-License-Identifier: MIT
// Family pin: the advisor's learned TLS profile reaches the impit transport.
// why: tier-decision.mjs sets options.tlsProfile from the advisor's per-domain pick, but tier 0
// (_fetchUltraLightImpl) read only options.impersonate — the learned fingerprint was
// computed, selected, then silently discarded on every ultralight scrape. Mock-free: impit
// can't be stubbed on Node <24.17 (no mock.module), so the observable is the impit client
// cache, which key caching is the same code path the profile drives.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchUltraLight, _impitClients } = await import('../lib/fetch.mjs');
const { TLS_PROFILES, TLS_PROFILE_KEYS, getTlsProfile } =
  await import('../lib/tls-fingerprint.mjs');

let mock;

before(async () => {
  mock = await createMockServer({
    routes: {
      '/page': (req, res) => {
        res.setHeader('content-type', 'text/html');
        res.end('<html><body><h1>profile wiring</h1></body></html>');
      },
    },
  });
});

after(() => {
  mock?.close();
});

describe('family: learned tlsProfile reaches the ultralight impit transport', () => {
  it('every TLS_PROFILES key carries an impitProfile (map is total)', () => {
    // why: tier-decision.mjs hands tier 0 the advisor's WHOLE key space, so the alias map must be
    // total or a learned profile is silently dropped. Asserted against the RAW TABLE, not
    // through getTlsProfile: an unknown key logs a warning and returns the default profile,
    // which is truthy for EVERY input — asserting through the function cannot detect the very
    // drift this loop exists to catch, including keys the CASES below never exercise.
    for (const k of TLS_PROFILE_KEYS) {
      assert.ok(TLS_PROFILES[k], `TLS_PROFILES is missing key ${k} — table and key list drifted`);
      assert.ok(
        TLS_PROFILES[k].impitProfile,
        `key ${k} has no impitProfile — the advisor can hand tier 0 this key and the wiring would silently drop it`,
      );
    }
    // pin the key-space size itself, so a new profile added without an impitProfile is caught
    assert.equal(TLS_PROFILE_KEYS.length, 21);
  });

  // CASES: an alias-to-alias (firefox120→firefox128), two cross-family aliases
  // (safari18→ios18, edge130→chrome131 — edge must NOT keep an "edge" impit profile),
  // plus a direct key. Expected values come from the table, never hand-written, so the
  // cases cannot encode a typo like edge130→chrome116.
  const CASES = ['firefox120', 'safari18', 'edge130', 'chrome124'];

  for (const k of CASES) {
    it(`tlsProfile=${k} selects impit browser ${getTlsProfile(k).impitProfile}`, async () => {
      // Cache key is `${browser}:${proxyUrl||''}:${timeout}:${followRedirects}` — no proxy
      // ⇒ empty middle segment, timeout and followRedirects always present (fetch-ultralight sets both).
      // Cleared first so the exact-match assertion pins THIS call, not some earlier one.
      _impitClients.clear();
      const expected = `${getTlsProfile(k).impitProfile}::10000:false`;
      await fetchUltraLight(mock.url + '/page', {
        tlsProfile: k,
        impersonate: undefined,
        timeout: 10000,
        skipThrottle: true,
        _jar: new Map(),
      });
      // deepEqual, not keys.some(): `some()` tolerates extra keys, so it cannot distinguish
      // "the learned profile drove this call" from "it drove some earlier call and something
      // else drove this one". The exact form also pins exactly one client per case.
      assert.deepEqual([..._impitClients.keys()], [expected]);
    });
  }
});
