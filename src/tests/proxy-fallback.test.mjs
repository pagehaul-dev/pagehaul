// SPDX-License-Identifier: MIT
import { describe, it, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// ─── Mock impit ───────────────────────────────────────────────────────────
// Mock impit before importing fetch.mjs so the import resolves to our fake.
// When proxyUrl is set, the fake Impit.fetch() throws to simulate proxy failure.
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockExternal } from './helpers/module-mock.mjs';
const fakeHTML = '<html><body><p>OK</p></body></html>';
const fakeFetch = mock.fn(async function (_url) {
  return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
});

let fetchUltraLight;
if (hasMockModule) {
  // why mockExternal, not a hand-written mock.module: `impit` is a bare npm
  // package, so mockLib cannot derive a surface for it — the SURFACE below must
  // stay hand-written. But the OPTION KEY must come from the runtime probe.
  // This file used `mock.module('impit', { exports: {...} })`, and on Node
  // 25.0.0 the `exports` key registers a mock that resolves to an EMPTY surface:
  // the mock is accepted, `import { Impit } from 'impit'` in lib/fetch.mjs:9
  // throws a module-load SyntaxError, and the whole file reports
  // `tests 1 / pass 0 / fail 1` with NONE of its proxy-fallback assertions run.
  // That is the exact "mock accepted but exports nothing" hazard mockLib already
  // rejects with MOCK_NOT_APPLIED — this hand-written mock had no such guard.
  // mockExternal runs the same exports/namedExports probe and cannot ship empty.
  await mockExternal('impit', {
    Impit: class FakeImpit {
      constructor(opts) {
        this.opts = opts;
      }
      fetch(url) {
        // Fail when proxy is configured (simulates unreachable proxy)
        if (this.opts.proxyUrl) {
          const err = new Error('ECONNREFUSED: proxy unreachable');
          err.code = 'ECONNREFUSED';
          throw err;
        }
        return fakeFetch(url);
      }
    },
  });

  {
    // the function, not the namespace — same defect as crawl-edge.test.mjs: this
    // binding was called as `fetchUltraLight(...)`, so 10 of 11 tests died with
    // "fetchUltraLight is not a function" instead of testing the proxy fallback.
    fetchUltraLight = (await import('../lib/fetch.mjs')).fetchUltraLight;
  }
}

describe('proxy fallback — fetchUltraLight', () => {
  // why an afterEach and not the inline restores each test used to carry: the
  // inline restore is skipped whenever an assertion throws, so a failing test
  // poisons `fakeFetch` for everything after it in the same describe. That is
  // how `succeeds on first try when no proxy is set` came to fail with a
  // transport error it never provoked — it inherited the leaked ENOTFOUND
  // implementation from its two predecessors. This describe now uses the same
  // `afterEach`-restore pattern the binary-content describe below already used,
  // so a failure here can no longer cascade.
  const defaultImpl = async function (_url) {
    return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
  };

  afterEach(() => {
    fakeFetch.mock.mockImplementation(defaultImpl);
  });

  it('does NOT retry without proxy when the proxy fails (fail closed)', async () => {
    if (!hasMockModule) return;
    // When proxy is set, Impit.fetch throws ECONNREFUSED. A proxy-less retry would
    // show the target the real IP, so the wrapper rethrows instead of falling back —
    // the retry is opt-in now (options.proxyFallback === true), never the default.
    const callsBefore = fakeFetch.mock.calls.length;
    await assert.rejects(
      () => fetchUltraLight('http://example.com', { proxy: 'http://bad-proxy:9999' }),
      (err) => {
        assert.equal(err.name, 'PagehaulError');
        assert.equal(err.code, 'FETCH_FAILED');
        return true;
      },
    );
    assert.equal(
      fakeFetch.mock.calls.length,
      callsBefore,
      'a proxy-less retry here would be a real-IP leak',
    );
  });

  it('throws original error when both proxy and direct fail', async () => {
    if (!hasMockModule) return;
    // Override fakeFetch to always fail (simulates network down)
    fakeFetch.mock.mockImplementation(async () => {
      const err = new Error('ENOTFOUND: no network');
      err.code = 'ENOTFOUND';
      throw err;
    });

    await assert.rejects(
      () => fetchUltraLight('http://example.com', { proxy: 'http://bad-proxy:9999' }),
      (err) => {
        // T46 class 5. This used to assert `err.message === 'ECONNREFUSED: proxy
        // unreachable'` — the pre-classifier contract, where a transport failure
        // propagated raw. The transport classifier (F8/T3) now codes EVERY
        // transport failure as PagehaulError/FETCH_FAILED; the pinned contract is
        // in fetch-abort-timeout.test.mjs:323-333 (`name`/`code`/`^CODE: `).
        // The message here is 'ECONNREFUSED: ECONNREFUSED: proxy unreachable'
        // because this test's SYNTHETIC impit error has message 'ECONNREFUSED:
        // proxy unreachable' (already code-prefixed) and NO cause, so the wrap's
        // `${code}: ${err.cause?.message ?? err.message}` puts the code in front
        // of a message that already carries it. A REAL proxy error has no such
        // shape (bare Node system errors read 'connect ECONNREFUSED host:port'),
        // so this doubling is a fixture artifact, not a product defect — asserted
        // here only to pin what the product does with this input, per the
        // no-assumptions rule.
        assert.equal(err.name, 'PagehaulError');
        assert.equal(err.code, 'FETCH_FAILED');
        assert.equal(err.message, 'ECONNREFUSED: ECONNREFUSED: proxy unreachable');
        return true;
      },
    );
  });

  it('throws directly when no proxy is set', async () => {
    if (!hasMockModule) return;
    fakeFetch.mock.mockImplementation(async () => {
      const err = new Error('ENOTFOUND: no network');
      err.code = 'ENOTFOUND';
      throw err;
    });

    await assert.rejects(
      () => fetchUltraLight('http://example.com'),
      (err) => {
        // Same T46 class 5 re-derivation: was `err.message === 'ENOTFOUND: no
        // network'` (raw, pre-classifier), now the coded FETCH_FAILED contract.
        assert.equal(err.name, 'PagehaulError');
        assert.equal(err.code, 'FETCH_FAILED');
        assert.equal(err.message, 'ENOTFOUND: ENOTFOUND: no network');
        return true;
      },
    );
  });

  it('succeeds on first try when no proxy is set', async () => {
    if (!hasMockModule) return;
    const result = await fetchUltraLight('http://example.com');
    assert.equal(result, fakeHTML);
  });

  // SEC-047: HTTP errors should NOT trigger proxy fallback (only connection errors)
  it('does NOT retry without proxy on non-connection error', async () => {
    if (!hasMockModule) return;
    const { _withProxyFallback } = await import('../lib/fetch-transport.mjs');
    const sslError = new Error('SSL handshake failed'); // no .code → not in allowlist
    const impl = mock.fn(async () => {
      throw sslError;
    });

    await assert.rejects(
      () => _withProxyFallback(impl, 'http://example.com', { proxy: 'http://bad-proxy:9999' }),
      (err) => {
        // Should throw the original error without retrying (impl called once)
        assert.equal(err.message, 'SSL handshake failed');
        assert.equal(impl.mock.calls.length, 1, 'should NOT retry without proxy');
        return true;
      },
    );
  });
});

// C1: Binary content detection — throws UNSUPPORTED_CONTENT_TYPE (FL-24) for non-HTML MIME types
describe('binary content detection (C1, FL-24)', () => {
  // Save default impl before overriding
  const defaultImpl = async function (_url) {
    return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
  };

  afterEach(() => {
    fakeFetch.mock.mockImplementation(defaultImpl);
  });

  it('throws UNSUPPORTED_CONTENT_TYPE on image/png content-type', async () => {
    if (!hasMockModule) return;
    fakeFetch.mock.mockImplementation(async function (_url) {
      return {
        ok: true,
        status: 200,
        text: async () => 'binary',
        url: _url,
        headers: new Map([['content-type', 'image/png']]),
      };
    });
    await assert.rejects(
      () => fetchUltraLight('http://example.com/image.png'),
      (err) => {
        assert.equal(err.code, 'UNSUPPORTED_CONTENT_TYPE');
        assert.match(err.message, /^Unsupported content-type: image\/png/);
        return true;
      },
    );
  });

  it('throws UNSUPPORTED_CONTENT_TYPE on application/pdf content-type', async () => {
    if (!hasMockModule) return;
    fakeFetch.mock.mockImplementation(async function (_url) {
      return {
        ok: true,
        status: 200,
        text: async () => '%PDF-1.4',
        url: _url,
        headers: new Map([['content-type', 'application/pdf']]),
      };
    });
    await assert.rejects(
      () => fetchUltraLight('http://example.com/doc.pdf'),
      (err) => {
        assert.equal(err.code, 'UNSUPPORTED_CONTENT_TYPE');
        assert.match(err.message, /^Unsupported content-type: application\/pdf/);
        return true;
      },
    );
  });

  it('throws UNSUPPORTED_CONTENT_TYPE on audio/mpeg content-type', async () => {
    if (!hasMockModule) return;
    fakeFetch.mock.mockImplementation(async function (_url) {
      return {
        ok: true,
        status: 200,
        text: async () => 'audio',
        url: _url,
        headers: new Map([['content-type', 'audio/mpeg']]),
      };
    });
    await assert.rejects(
      () => fetchUltraLight('http://example.com/song.mp3'),
      (err) => {
        assert.equal(err.code, 'UNSUPPORTED_CONTENT_TYPE');
        assert.match(err.message, /^Unsupported content-type: audio\/mpeg/);
        return true;
      },
    );
  });

  it('does NOT throw on text/html content-type', async () => {
    if (!hasMockModule) return;
    fakeFetch.mock.mockImplementation(async function (_url) {
      return {
        ok: true,
        status: 200,
        text: async () => '<html><body><p>OK</p></body></html>',
        url: _url,
        headers: new Map([['content-type', 'text/html; charset=utf-8']]),
      };
    });
    const result = await fetchUltraLight('http://example.com');
    assert.ok(result.includes('OK'), 'text/html should pass through');
  });

  it('does NOT throw on application/json content-type', async () => {
    if (!hasMockModule) return;
    fakeFetch.mock.mockImplementation(async function (_url) {
      return {
        ok: true,
        status: 200,
        text: async () => '{"key":"value"}',
        url: _url,
        headers: new Map([['content-type', 'application/json']]),
      };
    });
    const result = await fetchUltraLight('http://example.com/api');
    assert.ok(result.includes('key'), 'application/json should pass through');
  });

  it('throws UNSUPPORTED_CONTENT_TYPE on application/zip content-type', async () => {
    if (!hasMockModule) return;
    fakeFetch.mock.mockImplementation(async function (_url) {
      return {
        ok: true,
        status: 200,
        text: async () => 'PK zip',
        url: _url,
        headers: new Map([['content-type', 'application/zip']]),
      };
    });
    await assert.rejects(
      () => fetchUltraLight('http://example.com/archive.zip'),
      (err) => {
        assert.equal(err.code, 'UNSUPPORTED_CONTENT_TYPE');
        assert.match(err.message, /^Unsupported content-type: application\/zip/);
        return true;
      },
    );
  });
});
