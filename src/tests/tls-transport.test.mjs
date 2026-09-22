// SPDX-License-Identifier: MIT
// Pin-test for the 3 TLS transports — family-parametrized over impit/undici.
// Regression it prevents: buildCoherentHeaders integration (UA echoed by mock
// server), per-hop SSRF redirect path, error taxonomy through followRedirects,
// coded FETCH_FAILED on proxy failures (never raw TypeError), and honest
// unavailability errors for optional transports (tls-client).
// Mock-free where possible; real http server on 127.0.0.1 (port 0).
// PAGEHAUL_SSRF_BYPASS is read at CALL time inside ssrf.mjs (not at import),
// so setting it at module top works — dev/test NODE_ENV unset allowed,
// blocked in production. Placement matches tests/robots-fetch-path.test.mjs.
// NODE_ENV must be set to allow the bypass in non-production environments.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { TRANSPORTS, getBestTransport } from '../lib/transport.mjs';
import { TLS_PROFILES } from '../lib/tls-fingerprint.mjs';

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

  for (const name of ['impit', 'undici']) {
    const transport = TRANSPORTS[name];

    it(`${name} transport fetches /ok with coherent chrome124 headers`, async () => {
      const result = await transport.fetch(`${base}/ok`, { tlsProfile: 'chrome124' });
      assert.equal(result.status, 200);
      assert.ok(result.body.includes('ok'), `body: ${result.body.slice(0, 100)}`);
      // Echoed UA pins buildCoherentHeaders integration — the profile's UA
      // actually reached the wire, not a default or bare fetch UA
      assert.ok(
        result.body.includes(TLS_PROFILES.chrome124.userAgent),
        `expected profile UA echoed, got: ${result.body.slice(0, 200)}`,
      );
    });

    it(`${name} transport follows redirects (per-hop SSRF path)`, async () => {
      const result = await transport.fetch(`${base}/redirect`, { tlsProfile: 'chrome124' });
      assert.equal(result.status, 200);
      assert.ok(result.body.includes('ok'), `body: ${result.body.slice(0, 100)}`);
      assert.equal(result.redirected, true);
    });

    it(`${name} transport surfaces NOT_FOUND taxonomy on 404`, async () => {
      await assert.rejects(
        transport.fetch(`${base}/not-found`, { tlsProfile: 'chrome124' }),
        (err) => err?.code === 'NOT_FOUND',
      );
    });

    it(`${name} transport routes proxy failures to coded FETCH_FAILED`, async () => {
      // Dead proxy: error must stay coded through the dispatcher/LRU path —
      // a raw TypeError from undici or raw impit error means the coded wrap is bypassed
      await assert.rejects(
        transport.fetch(`${base}/ok`, { tlsProfile: 'chrome124', proxy: 'http://127.0.0.1:9' }),
        (err) => err?.code === 'FETCH_FAILED' || err?.code === 'TIMEOUT_ERROR',
      );
    });
  }

  describe('optional transports — honest unavailability pin', () => {
    it('tls-client transport succeeds or fails loud with a tls-client error', async () => {
      const transport = TRANSPORTS['tls-client'];
      try {
        const result = await transport.fetch(`${base}/ok`, { tlsProfile: 'chrome124' });
        assert.equal(result.status, 200);
        assert.ok(result.body.includes('ok'), `body: ${result.body.slice(0, 100)}`);
      } catch (err) {
        assert.match(err?.message || '', /tls-client/i, `unexpected error: ${err?.message}`);
      }
    });

    it('getBestTransport prefers impit for impit-backed profiles', async () => {
      assert.equal((await getBestTransport('chrome124')).name, 'impit');
      assert.equal((await getBestTransport()).name, 'impit'); // default chrome131 → impit
    });
  });
});
