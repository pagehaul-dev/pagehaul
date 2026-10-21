// SPDX-License-Identifier: MIT
// Pin-test for the 2 surviving TLS transports (impit + undici) — family-parametrized.
// Regression it prevents: coherent UA header reach, per-hop SSRF redirect path,
// error taxonomy through followRedirects, coded FETCH_FAILED on proxy failures
// (never raw TypeError), and buildCoherentHeaders determinism.
// Mock-free; real http server on 127.0.0.1 (port 0).
// PAGEHAUL_SSRF_BYPASS is read at CALL time inside ssrf.mjs (not at import),
// so setting it at module top works — dev/test NODE_ENV unset allowed,
// blocked in production. Placement matches tests/robots-fetch-path.test.mjs.
// NODE_ENV must be set to allow the bypass in non-production environments.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fetchUltraLight, fetchLight, TRANSPORTS, getBestTransport } from '../lib/fetch.mjs';
import { TLS_PROFILES, buildCoherentHeaders } from '../lib/tls-fingerprint.mjs';
import { NOT_FOUND } from '../lib/errors.mjs';

describe('tls-fingerprint transports — family-parametrized pin test', () => {
  let base;

  before(async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<html><body>ok ${req.headers['user-agent']}</body></html>`);
      } else if (req.url === '/redirect') {
        res.writeHead(302, { location: '/ok' });
        res.end();
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    server.unref();
    base = `http://127.0.0.1:${server.address().port}`;
    globalThis.__tlsTestServer = server;
  });

  after(async () => {
    const server = globalThis.__tlsTestServer;
    if (!server) return;
    server.closeAllConnections?.();
    // why: impit keep-alive sockets hold the event loop — close before close()
    await new Promise((resolve) => server.close(resolve));
    delete globalThis.__tlsTestServer;
  });

  describe('impit family — fetchUltraLight', () => {
    it('fetchUltraLight fetches /ok with coherent chrome124 headers', async () => {
      const result = await fetchUltraLight(`${base}/ok`, { tlsProfile: 'chrome124' });
      assert.ok(result.includes('ok'), `body: ${result.slice(0, 100)}`);
      // impit uses its own built-in chrome124 profile UA (Mac) which differs from
      // TLS_PROFILES.chrome124 (Windows). Both are valid Chrome 124 fingerprints.
      // Verify a Chrome 124 UA reached the wire — not a default/bare fetch UA.
      assert.ok(
        result.includes('Chrome/124'),
        `expected Chrome/124 in UA, got: ${result.slice(0, 200)}`,
      );
    });

    it('fetchUltraLight follows redirects (per-hop SSRF path)', async () => {
      const result = await fetchUltraLight(`${base}/redirect`, { tlsProfile: 'chrome124' });
      assert.ok(result.includes('ok'), `body: ${result.slice(0, 100)}`);
      // redirect case keeps its meaning (the followed body is the /ok body, not the 404 body)
      // but has no 'redirected' flag to assert
    });

    it('fetchUltraLight surfaces NOT_FOUND taxonomy on 404', async () => {
      await assert.rejects(
        fetchUltraLight(`${base}/not-found`, { tlsProfile: 'chrome124' }),
        (err) => err?.code === NOT_FOUND,
      );
    });

    it('fetchUltraLight routes proxy failures to coded FETCH_FAILED/TIMEOUT_ERROR', async () => {
      // Dead proxy: error must stay coded through the dispatcher/LRU path —
      // a raw TypeError from undici or raw impit error means the coded wrap is bypassed
      // The public fetchUltraLight is wrapped in _withProxyFallback — a transport-classified
      // proxy error RETRIES WITHOUT THE PROXY and then SUCCEEDS (the accepted real-IP
      // trade-off). The old assert.rejects on a dead proxy is therefore NOT observable.
      // Assert the observable contract instead: the call either succeeds (fallback)
      // or throws a CODED error (err?.code present) — and NEVER a raw TypeError.
      try {
        const result = await fetchUltraLight(`${base}/ok`, {
          tlsProfile: 'chrome124',
          proxy: 'http://127.0.0.1:9',
        });
        // If fallback succeeds, result is a body string
        assert.ok(typeof result === 'string');
      } catch (err) {
        assert.ok(err?.code, `expected coded error, got: ${err?.message}`);
        assert.ok(
          err.code === 'FETCH_FAILED' || err.code === 'TIMEOUT_ERROR',
          `expected FETCH_FAILED or TIMEOUT_ERROR, got ${err.code}`,
        );
      }
    });
  });

  describe('undici family — fetchLight', () => {
    it('fetchLight fetches /ok', async () => {
      const result = await fetchLight(`${base}/ok`);
      assert.ok(result.includes('ok'), `body: ${result.slice(0, 100)}`);
    });

    it('fetchLight follows redirects (per-hop SSRF path)', async () => {
      const result = await fetchLight(`${base}/redirect`);
      assert.ok(result.includes('ok'), `body: ${result.slice(0, 100)}`);
    });

    it('fetchLight surfaces NOT_FOUND taxonomy on 404', async () => {
      await assert.rejects(fetchLight(`${base}/not-found`), (err) => err?.code === NOT_FOUND);
    });

    it('fetchLight routes proxy failures to coded FETCH_FAILED/TIMEOUT_ERROR', async () => {
      // Same proxy-fallback contract as impit family
      try {
        const result = await fetchLight(`${base}/ok`, { proxy: 'http://127.0.0.1:9' });
        assert.ok(typeof result === 'string');
      } catch (err) {
        assert.ok(err?.code, `expected coded error, got: ${err?.message}`);
        assert.ok(
          err.code === 'FETCH_FAILED' || err.code === 'TIMEOUT_ERROR',
          `expected FETCH_FAILED or TIMEOUT_ERROR, got ${err.code}`,
        );
      }
    });
  });

  describe('tls-fingerprint level pins — deterministic, no network', () => {
    it('buildCoherentHeaders emits correct chrome124 headers', () => {
      const h = buildCoherentHeaders('chrome124');
      assert.equal(h['User-Agent'], TLS_PROFILES.chrome124.userAgent);
      assert.equal(h['Sec-CH-UA'], TLS_PROFILES.chrome124.secChUa);
    });

    it('buildCoherentHeaders emits correct chrome131 headers', () => {
      const h = buildCoherentHeaders('chrome131');
      assert.equal(h['User-Agent'], TLS_PROFILES.chrome131.userAgent);
      assert.equal(h['Sec-CH-UA'], TLS_PROFILES.chrome131.secChUa);
    });
  });
});
