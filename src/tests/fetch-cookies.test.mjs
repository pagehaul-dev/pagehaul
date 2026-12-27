// SPDX-License-Identifier: MIT
// ─── Cookie jar security pins (host keying) ──────────────────────
// Pins setCookies/getCookies host keying and injection guards:
//   * cookies are keyed by the request host and never leak across origins
//   * a `Domain` attribute that doesn't exactly match the request host
//     (mismatched or superdomain) is dropped, never keyed elsewhere
//   * CR/LF in a Set-Cookie header is blocked (header injection)
// Secure-over-HTTP gating is intentionally NOT pinned here: setCookies has no
// transport-scheme input (callers pass only domain + headers + jar), so
// rejecting Secure cookies over HTTP requires threading the scheme through
// fetch-light.mjs/fetch-ultralight.mjs — out of scope for this file alone.
import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setCookies, getCookies, clearCookieJar } from '../lib/fetch-cookies.mjs';
import { fetchLight, fetchUltraLight } from '../lib/fetch.mjs';
import { createMockServer } from './helpers/mock-server.mjs';

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

describe('fetch-cookies host keying + injection guards', () => {
  it('keys cookies by request host, no cross-origin leak', () => {
    const jar = new Map();
    setCookies('a.example.com', ['session=aaa'], jar);
    setCookies('b.example.com', ['session=bbb'], jar);
    assert.equal(getCookies('a.example.com', jar), 'session=aaa');
    assert.equal(getCookies('b.example.com', jar), 'session=bbb');
    assert.equal(getCookies('other.com', jar), null);
  });

  it('blocks CR/LF header injection in a Set-Cookie value', () => {
    const jar = new Map();
    setCookies('example.com', ['ok=1', 'bad=x\r\nInjected: y', 'also\r\n=bad'], jar);
    const out = getCookies('example.com', jar);
    assert.equal(out, 'ok=1');
    assert.ok(!/[\r\n]/.test(out));
    assert.ok(!/Injected/.test(out));
  });

  it('rejects a mismatched Domain attribute', () => {
    const jar = new Map();
    setCookies('example.com', ['sess=abc; Domain=evil.com', 'ok=1'], jar);
    const out = getCookies('example.com', jar);
    assert.equal(out, 'ok=1');
    assert.ok(!/sess/.test(out));
  });

  it('rejects a superdomain Domain attribute', () => {
    const jar = new Map();
    setCookies('sub.example.com', ['sess=abc; Domain=example.com', 'ok=1'], jar);
    const out = getCookies('sub.example.com', jar);
    assert.equal(out, 'ok=1');
    assert.ok(!/sess/.test(out));
  });

  it('accepts a Domain attribute that exactly matches the request host', () => {
    const jar = new Map();
    setCookies('example.com', ['sess=abc; Domain=example.com', 'ok=1'], jar);
    assert.equal(getCookies('example.com', jar), 'sess=abc; ok=1');
  });
});

describe('fetch-cookies edge cases', () => {
  it('rejects a whitespace-only cookie name', () => {
    const jar = new Map();
    setCookies('example.com', ['   =foo'], jar);
    assert.equal(getCookies('example.com', jar), null);
  });

  it('trims cookie name and value', () => {
    const jar = new Map();
    setCookies('example.com', [' b = 2 '], jar);
    assert.equal(getCookies('example.com', jar), 'b=2');
  });

  it('rejects NUL / control chars in header, name, or value', () => {
    const jar = new Map();
    setCookies('example.com', ['a=\u0000b'], jar);
    setCookies('example.com', ['a\u0001=b'], jar);
    setCookies('example.com', ['a=b\u007f'], jar);
    setCookies('example.com', ['\u001fc=d'], jar);
    assert.equal(getCookies('example.com', jar), null);
  });

  it('fails closed when requestDomain is missing or empty', () => {
    const jar = new Map();
    setCookies('', ['a=1'], jar);
    setCookies('   ', ['a=1'], jar);
    setCookies(null, ['a=1'], jar);
    assert.equal(getCookies('', jar), null);
    assert.equal(getCookies('   ', jar), null);
  });

  it('is case-insensitive in the jar key', () => {
    const jar = new Map();
    setCookies('EXAMPLE.COM', ['session=aaa'], jar);
    assert.equal(getCookies('example.com', jar), 'session=aaa');
    assert.equal(getCookies('Example.Com', jar), 'session=aaa');
  });

  it('accepts Domain=.example.com when it exactly matches the request host', () => {
    const jar = new Map();
    setCookies('example.com', ['sess=abc; Domain=.example.com'], jar);
    assert.equal(getCookies('example.com', jar), 'sess=abc');
  });

  it('rejects Domain mismatch, superdomain, dot-prefixed, and empty Domain', () => {
    const jar = new Map();
    setCookies('example.com', ['sess=abc; Domain=evil.com'], jar);
    setCookies('sub.example.com', ['sess=abc; Domain=example.com'], jar);
    setCookies('example.com', ['sess=abc; Domain=..example.com'], jar);
    setCookies('example.com', ['ok=1; Domain= .'], jar);
    assert.equal(getCookies('example.com', jar), null);
    assert.equal(getCookies('sub.example.com', jar), null);
  });
});

describe('cross-origin redirect cookie keying (fetchLight / fetchUltraLight)', () => {
  let mock;
  let port;
  before(async () => {
    mock = await createMockServer({
      routes: {
        '/redirect-to-b': (req, res) => {
          const url = new URL(req.url, `http://localhost`);
          const domain = url.searchParams.get('domain') || '';
          res.writeHead(302, {
            location: `http://127.0.0.1:${port}/receive-cookie?domain=${encodeURIComponent(domain)}`,
          });
          res.end();
        },
        '/receive-cookie': (req, res) => {
          const url = new URL(req.url, `http://localhost`);
          const domain = url.searchParams.get('domain') || '';
          const headers = { 'content-type': 'text/html' };
          if (domain) headers['set-cookie'] = `session=from-b; Domain=${domain}`;
          else headers['set-cookie'] = 'session=from-b';
          res.writeHead(200, headers);
          res.end('<html>cookied</html>');
        },
      },
    });
    port = Number(new URL(mock.url).port);
  });

  after(() => mock?.close());
  afterEach(() => clearCookieJar());

  async function redirectScenario(fetchFn) {
    const jar = new Map();
    await fetchFn(`http://localhost:${port}/redirect-to-b`, {
      skipThrottle: true,
      _jar: jar,
      timeout: 10_000,
    });
    return jar;
  }

  it('fetchLight: Set-Cookie keys under the final post-redirect host, not the pre-redirect host', async () => {
    const jar = await redirectScenario(fetchLight);
    assert.equal(getCookies('127.0.0.1', jar), 'session=from-b');
    assert.equal(getCookies('localhost', jar), null);
  });

  it('fetchUltraLight: Set-Cookie keys under the final post-redirect host, not the pre-redirect host', async () => {
    const jar = await redirectScenario(fetchUltraLight);
    assert.equal(getCookies('127.0.0.1', jar), 'session=from-b');
    assert.equal(getCookies('localhost', jar), null);
  });

  it('fetchLight: Domain matching the final host is accepted, the pre-redirect host is rejected', async () => {
    const jar = new Map();
    await fetchLight(`http://localhost:${port}/redirect-to-b?domain=127.0.0.1`, {
      skipThrottle: true,
      _jar: jar,
      timeout: 10_000,
    });
    assert.equal(getCookies('127.0.0.1', jar), 'session=from-b');
  });

  it('fetchLight: Domain set to the pre-redirect host is rejected after a redirect', async () => {
    const jar = new Map();
    await fetchLight(`http://localhost:${port}/redirect-to-b?domain=localhost`, {
      skipThrottle: true,
      _jar: jar,
      timeout: 10_000,
    });
    assert.equal(getCookies('127.0.0.1', jar), null);
  });

  it('fetchLight skips setCookies when response.url is truthy but unparseable (fail closed)', async () => {
    const jar = new Map();
    jar.set('127.0.0.1', { cookies: 'old=y', expires: Date.now() + 1000000 });
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      status: 200,
      ok: true,
      url: 'not:://parseable',
      text: async () => '',
      headers: { get: () => undefined, getSetCookie: () => ['session=x'] },
    });
    try {
      await fetchLight('http://127.0.0.1:1/x', {
        skipThrottle: true,
        _jar: jar,
        timeout: 5000,
      });
    } finally {
      globalThis.fetch = origFetch;
    }
    // setCookies was skipped entirely: the pre-existing entry is untouched and no new cookie was stored
    assert.equal(getCookies('127.0.0.1', jar), 'old=y');
  });
});
