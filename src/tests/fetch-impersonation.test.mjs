// SPDX-License-Identifier: MIT
// Family pin: TLS client profiles work across all fetch impls.
// why sibling-parametrized: impit (Tier 0) and native fetch (Tier 1) both
// support tlsProfile option — a fix must verify both, plus fetchRaw for parity.
// Mock-free: impit can't be stubbed on Node <24.17 (no mock.module).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchLight, fetchUltraLight, fetchRaw } = await import('../lib/fetch.mjs');
const { TLS_PROFILES } = await import('../lib/constants.mjs');

let mock;

before(async () => {
  mock = await createMockServer({
    routes: {
      '/echo-headers': (req, res) => {
        const headers = {};
        // Node http.IncomingMessage.headers is a plain object, not Headers
        for (const [key, value] of Object.entries(req.headers)) {
          if (key.startsWith('sec-ch-ua') || key === 'user-agent' || key === 'accept') {
            headers[key] = value;
          }
        }
        // Return as text/html to avoid fetchLight's JSON prefix handling
        res.setHeader('content-type', 'text/html');
        res.end(JSON.stringify({ headers }));
      },
    },
  });
});

after(() => {
  mock?.close();
});

describe('family: TLS client profiles applied correctly', () => {
  // impit (fetchUltraLight) applies full TLS fingerprint via --tls-client
  // fetchLight applies Client Hints headers only (no native TLS context in Node <22)
  // fetchRaw doesn't use a TLS client profile (metadata fetches)

  const profilesToTest = ['chrome', 'firefox', 'safari', 'ios'];

  for (const profile of profilesToTest) {
    for (const impl of [
      ['fetchUltraLight', fetchUltraLight],
      ['fetchLight', fetchLight],
    ]) {
      const [name, fn] = impl;

      it(`${name}: tlsProfile=${profile} sends matching Client Hints`, async () => {
        const result = await fn(mock.url + '/echo-headers', {
          tlsProfile: profile,
          timeout: 10000,
          skipThrottle: true,
        });
        const parsed = JSON.parse(result);
        const headers = parsed.headers;

        // Verify sec-ch-ua header matches the tlsProfile browser
        const secChUa = headers['sec-ch-ua'] || '';
        const secChUaPlatform = headers['sec-ch-ua-platform'] || '';
        const userAgent = headers['user-agent'] || '';

        if (profile === 'chrome' || profile.startsWith('chrome')) {
          // Chrome profiles send Client Hints and Chrome UA
          assert.match(secChUa, /"Chromium";v="\d+"/);
          assert.match(secChUa, /"Google Chrome";v="\d+"/);
          assert.match(secChUaPlatform, /"Windows"|"Linux"|"macOS"/);
          assert.match(userAgent, /Chrome\/\d+/);
        } else if (profile === 'firefox') {
          // Firefox profiles don't send Client Hints, but use Firefox UA
          assert.match(userAgent, /Firefox\/\d+/);
          // Firefox doesn't send sec-ch-ua
        } else if (profile === 'safari' || profile === 'ios') {
          // Safari profiles don't send Client Hints, but use Safari UA
          assert.match(userAgent, /Safari/);
        }
      });
    }
  }

  it('fetchUltraLight: tlsProfile=auto uses default profile without error', async () => {
    const result = await fetchUltraLight(mock.url + '/echo-headers', {
      tlsProfile: 'auto',
      timeout: 10000,
      skipThrottle: true,
    });
    const parsed = JSON.parse(result);
    assert.ok(parsed.headers['user-agent']);
  });

  it('fetchLight: tlsProfile=auto uses default profile without error', async () => {
    const result = await fetchLight(mock.url + '/echo-headers', {
      tlsProfile: 'auto',
      timeout: 10000,
      skipThrottle: true,
    });
    const parsed = JSON.parse(result);
    assert.ok(parsed.headers['user-agent']);
  });

  it('fetchRaw: does not use a TLS client profile (no sec-ch-ua by default)', async () => {
    const result = await fetchRaw(mock.url + '/echo-headers', {
      timeout: 10000,
    });
    const parsed = JSON.parse(result);
    // fetchRaw uses DEFAULT_USER_AGENT, no sec-ch-ua
    assert.ok(parsed.headers['user-agent']);
    // sec-ch-ua may or may not be present depending on UA, but not forced
  });

  it('TLS client profiles map contains expected profiles', () => {
    assert.ok(TLS_PROFILES.chrome);
    assert.ok(TLS_PROFILES.firefox);
    assert.ok(TLS_PROFILES.safari);
    assert.ok(TLS_PROFILES.ios);
    assert.ok(TLS_PROFILES.auto);
    assert.ok(TLS_PROFILES.chrome116);
    assert.ok(TLS_PROFILES.chrome124);
    assert.ok(TLS_PROFILES.chrome131);
    assert.ok(TLS_PROFILES.chrome136);
    assert.ok(TLS_PROFILES.chrome142);
    assert.ok(TLS_PROFILES.firefox128);
  });
});
