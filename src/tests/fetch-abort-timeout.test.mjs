// SPDX-License-Identifier: MIT
// Family pin: every HTTP fetch impl wraps abort/timeout as PagehaulError(TIMEOUT_ERROR).
// why sibling-parametrized: v3 campaign finding V1 — the light tier's wrap existed but
// the ultralight/impit sibling never got it, because the pin test only called fetchLight.
// A fix touching one fetch impl must pin ALL fetch impls or the family silently drifts.
// Mock-free: a route that never responds exercises the REAL timeout error shape each
// tier throws (undici DOMException for light, impit TimeoutError for ultralight) —
// mock.module is unavailable on Node <24.17, so impit can't be stubbed portably.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';

// SEC-AUDIT: bypass SSRF validation for 127.0.0.1 mock server URLs (same as fetch-edge).
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchLight, fetchUltraLight } = await import('../lib/fetch.mjs');

let mock;

before(async () => {
  mock = await createMockServer({
    routes: {
      // Never responds — the socket stays open until the tier's timeout fires.
      // why: a route that closes would race the timeout; a hang guarantees
      // the abort path is what throws.
      '/hang': () => {},
      // Headers sent, body never arrives — pins the mid-body read wrap (trickle).
      '/hang-body': (req, res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        // no res.end() — body reader awaits forever until timeout
      },
    },
  });
});

after(() => {
  mock?.close();
});

describe('family: every fetch impl wraps abort/timeout as TIMEOUT_ERROR', () => {
  // why loop over impls: this is the whole point — the light tier passing while
  // ultralight leaks raw "Request timeout (N ms) exceeded" is exactly the V1 residue.
  for (const impl of [
    ['fetchLight', fetchLight],
    ['fetchUltraLight', fetchUltraLight],
  ]) {
    const [name, fn] = impl;

    it(`${name}: hang during connect → PagehaulError TIMEOUT_ERROR`, async () => {
      await assert.rejects(
        () => fn(mock.url + '/hang', { timeout: 300 }),
        (err) => {
          assert.equal(err.code, 'TIMEOUT_ERROR', `got name=${err.name} msg=${err.message}`);
          assert.equal(err.name, 'PagehaulError');
          assert.match(err.message, /timed out/i);
          return true;
        },
      );
    });

    it(`${name}: hang during body read → PagehaulError TIMEOUT_ERROR`, async () => {
      await assert.rejects(
        () => fn(mock.url + '/hang-body', { timeout: 300 }),
        (err) => {
          assert.equal(err.code, 'TIMEOUT_ERROR', `got name=${err.name} msg=${err.message}`);
          assert.equal(err.name, 'PagehaulError');
          return true;
        },
      );
    });

    it(`${name}: non-timeout network error is NOT wrapped as TIMEOUT_ERROR`, async () => {
      // A server that accepts then instantly destroys the socket throws a
      // connection-reset error — that must NOT be misclassified as a timeout.
      const { createServer } = await import('node:net');
      const evil = createServer((sock) => sock.destroy());
      await new Promise((r) => evil.listen(0, '127.0.0.1', r));
      const evilPort = evil.address().port;
      try {
        await assert.rejects(
          () => fn(`http://127.0.0.1:${evilPort}/`, { timeout: 5000 }),
          (err) => {
            assert.notEqual(
              err.code,
              'TIMEOUT_ERROR',
              'reset must not be misclassified as timeout',
            );
            return true;
          },
        );
      } finally {
        await new Promise((r) => evil.close(() => r()));
      }
    });
  }
});
