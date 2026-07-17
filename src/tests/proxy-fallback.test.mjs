// SPDX-License-Identifier: MIT
import { describe, it, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';

// ─── Mock impit ───────────────────────────────────────────────────────────
// Mock impit before importing fetch.mjs so the import resolves to our fake.
// When proxyUrl is set, the fake Impit.fetch() throws to simulate proxy failure.
const fakeHTML = '<html><body><p>OK</p></body></html>';
const fakeFetch = mock.fn(async function (_url) {
  return { ok: true, status: 200, text: async () => fakeHTML, url: _url, headers: new Map() };
});

mock.module('impit', {
  exports: {
    Impit: class FakeImpit {
      constructor(opts) {
        this.opts = opts;
      }
      fetch(url) {
        // Fail when proxy is configured (simulates unreachable proxy)
        if (this.opts.proxyUrl) {
          throw new Error('ECONNREFUSED: proxy unreachable');
        }
        return fakeFetch(url);
      }
    },
  },
});

// Now import the real fetchUltraLight — it will use our mocked Impit
const { fetchUltraLight } = await import('../lib/fetch.mjs');

describe('proxy fallback — fetchUltraLight', () => {
  it('retries without proxy when proxy fails', async () => {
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
    // Override fakeFetch to always fail (simulates network down)
    fakeFetch.mock.mockImplementation(async () => {
      throw new Error('ENOTFOUND: no network');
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
    fakeFetch.mock.mockImplementation(async () => {
      throw new Error('ENOTFOUND: no network');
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
    const result = await fetchUltraLight('http://example.com');
    assert.equal(result, fakeHTML);
  });
});
