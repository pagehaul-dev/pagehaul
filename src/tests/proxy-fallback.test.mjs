// SPDX-License-Identifier: MIT
import { describe, it, mock, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// ─── Mock impit ───────────────────────────────────────────────────────────
// Mock impit before importing fetch.mjs so the import resolves to our fake.
// When proxyUrl is set, the fake Impit.fetch() throws to simulate proxy failure.
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
const fakeHTML = '<html><body><p>OK</p></body></html>';
const fakeFetch = mock.fn(async function (_url) {
  return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
});

let fetchUltraLight;
if (hasMockModule) {
  mock.module('impit', {
    exports: {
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
  it('retries without proxy when proxy fails', async () => {
    if (!hasMockModule) return;
    // When proxy is set, Impit.fetch throws. The fallback wrapper should
    // catch the error, retry without proxy, and succeed.
    const result = await fetchUltraLight('http://example.com', {
      proxy: 'http://bad-proxy:9999',
    });
    assert.equal(result, fakeHTML);
    // fakeFetch was called (via the fallback path — no proxy)
    assert.ok(fakeFetch.mock.calls.length >= 1, 'fallback fetch should have been called');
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
        assert.equal(err.message, 'ECONNREFUSED: proxy unreachable');
        return true;
      },
    );

    // Restore for other tests
    fakeFetch.mock.mockImplementation(async function (_url) {
      return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
    });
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
        assert.equal(err.message, 'ENOTFOUND: no network');
        return true;
      },
    );

    // Restore for other tests
    fakeFetch.mock.mockImplementation(async function (_url) {
      return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
    });
  });

  it('succeeds on first try when no proxy is set', async () => {
    if (!hasMockModule) return;
    const result = await fetchUltraLight('http://example.com');
    assert.equal(result, fakeHTML);
  });

  // SEC-047: HTTP errors should NOT trigger proxy fallback (only connection errors)
  it('does NOT retry without proxy on non-connection error', async () => {
    if (!hasMockModule) return;
    const { _withProxyFallback } = await import('../lib/fetch.mjs');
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

// C1: Binary content detection — throws before response.text() for non-HTML MIME types
describe('binary content detection (C1)', () => {
  // Save default impl before overriding
  const defaultImpl = async function (_url) {
    return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
  };

  afterEach(() => {
    fakeFetch.mock.mockImplementation(defaultImpl);
  });

  it('throws on image/png content-type', async () => {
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
      /Binary content detected/,
    );
  });

  it('throws on application/pdf content-type', async () => {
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
      /Binary content detected.*application\/pdf/,
    );
  });

  it('throws on audio/mpeg content-type', async () => {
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
      /Binary content detected/,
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

  it('throws on application/zip content-type', async () => {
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
      /Binary content detected/,
    );
  });
});
