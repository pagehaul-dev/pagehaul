// SPDX-License-Identifier: MIT
// V7 pin: tier 0 (fetchUltraLight / impit) must mirror tier 1's cookie jar +
// throttle behaviour, plus fail loud on malformed URLs.
// why sibling-parametrized: tier 0 and tier 1 both serve static HTML; a fix that
// touches only tier 1 leaves tier 0 leaking cookies (cross-user in server mode)
// and hammering targets without throttle. PIN BOTH.
// Mock-free: impit native bindings can't be stubbed on Node <24.17; exercise the
// real impit path against a local mock server instead.
import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';
import { fetchUltraLight, fetchLight } from '../lib/fetch.mjs';
import { clearCookieJar } from '../lib/fetch-cookies.mjs';

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

let mock;
before(async () => {
  mock = await createMockServer({
    routes: {
      '/set-cookie': (req, res) => {
        res.writeHead(200, {
          'content-type': 'text/html',
          'set-cookie': 'session=abc123; Path=/',
        });
        res.end('<html><body>cookied</body></html>');
      },
      '/echo-headers': (req, res) => {
        const headers = {};
        for (const [key, value] of Object.entries(req.headers)) {
          if (key === 'cookie' || key === 'user-agent') headers[key] = value;
        }
        res.setHeader('content-type', 'text/html');
        res.end(JSON.stringify({ headers }));
      },
    },
  });
});

after(() => mock?.close());
afterEach(() => clearCookieJar());

describe('tier 0 cookie jar parity with tier 1', () => {
  it('fetchUltraLight persists Set-Cookie and sends Cookie on next same-domain fetch', async () => {
    await fetchUltraLight(mock.url + '/set-cookie', { timeout: 10_000, skipThrottle: true });
    const result = await fetchUltraLight(mock.url + '/echo-headers', {
      timeout: 10_000,
      skipThrottle: true,
    });
    const parsed = JSON.parse(result);
    assert.match(
      parsed.headers.cookie || '',
      /session=abc123/,
      'tier 0 did not send the stored Cookie header',
    );
  });

  it('fetchLight persists Set-Cookie and sends Cookie on next same-domain fetch (tier 1 control)', async () => {
    await fetchLight(mock.url + '/set-cookie', { timeout: 10_000, skipThrottle: true });
    const result = await fetchLight(mock.url + '/echo-headers', {
      timeout: 10_000,
      skipThrottle: true,
    });
    const parsed = JSON.parse(result);
    assert.match(
      parsed.headers.cookie || '',
      /session=abc123/,
      'tier 1 did not send the stored Cookie header',
    );
  });

  it('per-request _jar isolation: a private jar does not pollute the global jar', async () => {
    const privateJar = new Map();
    // cookie set into the private jar
    await fetchUltraLight(mock.url + '/set-cookie', {
      timeout: 10_000,
      skipThrottle: true,
      _jar: privateJar,
    });
    // global jar must be empty
    assert.equal(privateJar.size, 1, 'private jar did not store the cookie');
    // a global-jar fetch must NOT send the private jar's cookie
    const result = await fetchUltraLight(mock.url + '/echo-headers', {
      timeout: 10_000,
      skipThrottle: true,
    });
    const parsed = JSON.parse(result);
    assert.equal(
      parsed.headers.cookie,
      undefined,
      'private jar cookie leaked into global-jar fetch',
    );
  });

  it('per-request _jar isolation: global jar cookie does not leak into a private-jar fetch', async () => {
    // set cookie via global jar
    await fetchUltraLight(mock.url + '/set-cookie', { timeout: 10_000, skipThrottle: true });
    // private-jar fetch must NOT send the global jar's cookie
    const result = await fetchUltraLight(mock.url + '/echo-headers', {
      timeout: 10_000,
      skipThrottle: true,
      _jar: new Map(),
    });
    const parsed = JSON.parse(result);
    assert.equal(
      parsed.headers.cookie,
      undefined,
      'global jar cookie leaked into private-jar fetch',
    );
  });
});

describe('tier 0 malformed URL handling', () => {
  it('fetchUltraLight throws INVALID_URL for a malformed URL', async () => {
    let threw = false;
    try {
      await fetchUltraLight('not a url at all :::', { timeout: 5_000, skipThrottle: true });
    } catch (err) {
      threw = true;
      assert.equal(err.code, 'INVALID_URL');
    }
    assert.equal(threw, true, 'fetchUltraLight did not throw INVALID_URL for a malformed URL');
  });
});
