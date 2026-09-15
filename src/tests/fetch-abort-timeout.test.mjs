// SPDX-License-Identifier: MIT
// Family pin: every HTTP fetch impl wraps abort/timeout as PagehaulError(TIMEOUT_ERROR).
// why sibling-parametrized: v3 campaign finding V1 — the light tier's wrap existed but
// the ultralight/impit sibling never got it, because the pin test only called fetchLight.
// A fix touching one fetch impl must pin ALL fetch impls or the family silently drifts.
// V4+V5 follow-through: fetchRaw (robots/sitemap transport) joined the family — and
// the extended loop immediately caught its streaming body-read escaping the timeout
// wrap (mid-body stall → raw TimeoutError). Sibling loops pay for themselves.
// Mock-free: a route that never responds exercises the REAL timeout error shape each
// tier throws (undici DOMException for light, impit TimeoutError for ultralight) —
// mock.module is unavailable on Node <24.17, so impit can't be stubbed portably.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';

// SEC-AUDIT: bypass SSRF validation for 127.0.0.1 mock server URLs (same as fetch-edge).
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchLight, fetchUltraLight, fetchRaw, _normalizeTransportError, _withProxyFallback } =
  await import('../lib/fetch.mjs');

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
      // TRUE mid-body stall: headers + one chunk FLUSHED, then nothing. Why a
      // separate route from /hang-body: Node buffers writeHead until first write,
      // so /hang-body can pass through the connect phase and hide the body-read
      // gap (found live — fetchRaw's streaming loop sat outside its wrap).
      '/hang-body-flushed': (req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('partial-chunk'); // forces flush; reader now stalls mid-stream
        // no res.end()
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
    ['fetchRaw', fetchRaw],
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
        () => fn(mock.url + '/hang-body-flushed', { timeout: 300 }),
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

  // ─── Taxonomy: fetch-time DNS failure is coded, not a bare TypeError ──────
  // why fetchRaw only: the HTTP tiers' DNS is coded upstream by validateUrl in
  // scrapeUrl (SSRF_BLOCKED). fetchRaw is the robots/sitemap transport — its
  // callers (robots.mjs catch-alls) would swallow a bare TypeError into a
  // silent empty-rules default with zero diagnostic signal.
  it('fetchRaw: DNS failure → PagehaulError DNS_LOOKUP_FAILED with full contract', async () => {
    // .invalid TLD is RFC-guaranteed unresolvable — no real network dependence
    await assert.rejects(
      () => fetchRaw('http://taxonomy-dns-pin.invalid/robots.txt', { timeout: 2000 }),
      (err) => {
        assert.equal(err.name, 'PagehaulError', `got name=${err.name}`);
        assert.equal(err.code, 'DNS_LOOKUP_FAILED');
        // fullMessage must honor the [CODE] message. Suggestion: contract agents parse
        assert.match(err.fullMessage, /^\[DNS_LOOKUP_FAILED\] DNS lookup failed — \S+/);
        assert.ok(err.fullMessage.includes('Suggestion:'), 'suggestion line required');
        return true;
      },
    );
  });
});

// ─── F22: transport classifier — every shape the proxy gate can meet ─────────
// why family-CASES loop: the old err.code-only gate matched NONE of the real
// dead-proxy shapes (impit dumps uncoded Rust text; undici puts the errno at
// .cause.code), so the documented "retry without proxy" fallback never fired on
// either HTTP tier — v4 campaign F22, recorded texts below are verbatim from
// tests/live-results/phase2-v4-batteries.jsonl. This loops every shape the gate
// can meet, plus the gate's own behavior (fallback / SEC-047 no-retry).
describe('family: _normalizeTransportError classifies every transport shape (F22)', () => {
  const CASES = [
    {
      name: 'coded errno (the only shape the old gate saw)',
      make: () =>
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9'), { code: 'ECONNREFUSED' }),
      want: 'ECONNREFUSED',
    },
    {
      name: 'undici cause-coded TypeError (recorded light-tier dump)',
      make: () => {
        const err = new TypeError('fetch failed');
        err.cause = { code: 'ENOTFOUND' };
        return err;
      },
      want: 'ENOTFOUND',
    },
    {
      name: 'undici UND_ERR_CONNECT_TIMEOUT at cause (missed by old Set too)',
      make: () => {
        const err = new TypeError('fetch failed');
        err.cause = { code: 'UND_ERR_CONNECT_TIMEOUT' };
        return err;
      },
      want: 'UND_ERR_CONNECT_TIMEOUT',
    },
    {
      name: 'impit uncoded Rust dump (recorded ultralight dead-proxy text)',
      make: () =>
        new Error(
          'Fatal: Error: Failed to connect to the server. Reason: hyper_util::client::legacy::Error( Connect, ConnectError( "tcp connect error", 127.0.0.1:9, Os { code: 111, kind: ConnectionRefused, message: "Connection refused", } ), )',
        ),
      want: 'ECONNREFUSED',
    },
    {
      name: 'impit reqwest body timeout (V1 precedent)',
      make: () => new Error('reqwest::Error { kind: Body, source: TimedOut }'),
      want: 'ETIMEDOUT',
    },
    {
      name: 'impit plain transport text (plan sketch shape)',
      make: () => new Error('error sending request for url (http://example.com/)'),
      want: 'TRANSPORT',
    },
    {
      name: 'errno embedded in message, not .code',
      make: () => new Error('socket hang up: read ECONNRESET'),
      want: 'ECONNRESET',
    },
    {
      // why null-pins: §10 non-masking — our-code bugs and non-connection
      // errors must NEVER classify as transport, or the proxy gate would
      // double-fetch + expose the real IP on an HTTP/SSL error (SEC-047).
      name: 'non-transport: our-code RangeError',
      make: () => new RangeError('bad length'),
      want: null,
    },
    {
      name: 'non-transport: SSL error with no code (SEC-047 mock-gate twin)',
      make: () => new Error('SSL handshake failed'),
      want: null,
    },
    {
      name: 'non-transport: PagehaulError TIMEOUT_ERROR never triggers proxy-less retry',
      make: () => {
        const err = new Error('Request timed out after 300ms');
        err.name = 'PagehaulError';
        err.code = 'TIMEOUT_ERROR';
        return err;
      },
      want: null,
    },
  ];

  for (const { name, make, want } of CASES) {
    it(`classifies: ${name} → ${want}`, () => {
      assert.equal(_normalizeTransportError(make()).code, want, `case: ${name}`);
    });
  }

  it('gate: classified shape → retries without proxy (recorded impit dump)', async () => {
    const seen = [];
    const impl = async (_url, opts) => {
      seen.push(opts.proxy);
      if (opts.proxy) {
        // verbatim recorded dead-proxy shape — uncoded Rust dump
        throw new Error(
          'Fatal: Error: Failed to connect to the server. Reason: hyper_util::client::legacy::Error( Connect, ConnectError( "tcp connect error", 127.0.0.1:9, Os { code: 111, kind: ConnectionRefused, message: "Connection refused", } ), )',
        );
      }
      return 'ok-direct';
    };
    const out = await _withProxyFallback(impl, 'http://example.com', {
      proxy: 'http://127.0.0.1:9',
    });
    assert.equal(out, 'ok-direct');
    assert.deepEqual(seen, ['http://127.0.0.1:9', undefined], 'second call must be proxy-less');
  });

  it('gate SEC-047: non-transport error → NO proxy-less retry (impl called once)', async () => {
    let calls = 0;
    const impl = async () => {
      calls++;
      throw new RangeError('bad length'); // our-code bug, not transport — §10: never masked
    };
    await assert.rejects(
      () => _withProxyFallback(impl, 'http://example.com', { proxy: 'http://127.0.0.1:9' }),
      (err) => {
        assert.equal(err.name, 'RangeError');
        assert.equal(calls, 1, 'must NOT retry without proxy');
        return true;
      },
    );
  });
});
