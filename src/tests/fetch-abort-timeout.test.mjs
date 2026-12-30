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
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchLight, fetchUltraLight, fetchRaw, _normalizeTransportError } =
  await import('../lib/fetch.mjs');
const { _withProxyFallback } = await import('../lib/fetch-transport.mjs');
const { _impitClients } = await import('../lib/fetch-agents.mjs');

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
      // F8 §10 pin: stream > maxBytes with NO content-length — the mid-read
      // oversize PagehaulError must pass through the body-read catch UNwrapped.
      '/oversize-stream': (req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' }); // no content-length
        res.end('x'.repeat(2048));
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

    it(`${name}: non-timeout network error is NOT wrapped as TIMEOUT_ERROR (F8: coded FETCH_FAILED)`, async () => {
      // A server that accepts then instantly destroys the socket throws a
      // connection-reset error — that must NOT be misclassified as a timeout,
      // and since F8 it must not leak RAW either: every transport failure
      // codes as FETCH_FAILED with a classified-code message prefix.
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
            // why F8 tighteners: pre-F8 this exact route leaked a raw
            // TypeError/Error with no [CODE] — bestbuy's uncoded hyper_util
            // dump shape (F8). Now: coded + prefixed, on EVERY sibling impl.
            assert.equal(err.name, 'PagehaulError', 'must not leak raw');
            assert.equal(err.code, 'FETCH_FAILED');
            assert.match(err.message, /^[A-Z][A-Z_]*: /, 'classified-code prefix required');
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
    // why proxyFallback: the retry is opt-in (Task 2) — without it this would pass
    // for the wrong reason, testing the missing opt-in instead of the classifier.
    const out = await _withProxyFallback(impl, 'http://example.com', {
      proxy: 'http://127.0.0.1:9',
      proxyFallback: true,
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
      () =>
        _withProxyFallback(impl, 'http://example.com', {
          proxy: 'http://127.0.0.1:9',
          proxyFallback: true,
        }),
      (err) => {
        assert.equal(err.name, 'RangeError');
        assert.equal(calls, 1, 'must NOT retry without proxy');
        return true;
      },
    );
  });

  it('gate F22 interplay: T4-wrapped FETCH_FAILED(ECONNREFUSED) still fires proxy-less retry', async () => {
    // The tier wraps transport failures as PagehaulError(FETCH_FAILED, 'ECONNREFUSED: …')
    // — the gate must still classify that WRAPPED shape as transport (the errno lives
    // in the message/cause chain) so the F22 fallback fires. This is the full chain:
    // dead proxy → undici cause-coded → tier wrap → gate retry.
    const { PagehaulError, FETCH_FAILED } = await import('../lib/errors.mjs');
    const causeErr = new Error('connect ECONNREFUSED 127.0.0.1:18932');
    causeErr.code = 'ECONNREFUSED';
    const undiciShape = new TypeError('fetch failed');
    undiciShape.cause = causeErr;
    const wrapped = new PagehaulError(FETCH_FAILED, `ECONNREFUSED: ${causeErr.message}`, {
      cause: undiciShape,
    });
    const calls = [];
    const impl = async (_url, opts) => {
      calls.push(opts.proxy);
      if (opts.proxy) throw wrapped;
      return 'ok-direct';
    };
    const out = await _withProxyFallback(impl, 'http://example.com', {
      proxy: 'http://127.0.0.1:18932',
      proxyFallback: true,
    });
    assert.equal(out, 'ok-direct');
    assert.deepEqual(calls, ['http://127.0.0.1:18932', undefined]);
  });
});

// ─── FL-12: AbortSignal position — signal must be LAST in fetch options literal ──
// why: if a later spread or property re-sets 'signal', the timeout silently dies.
// Object-literal position is the contract. Both buildProxyFetchOpts and fetchLight
// now place signal last with a why comment. This pin asserts the abort listener
// fires for BOTH call shapes.
describe('FL-12: AbortSignal fires for both fetch option call shapes', () => {
  it('buildProxyFetchOpts: signal triggers abort listener on timeout', async () => {
    const { buildProxyFetchOpts } = await import('../lib/fetch.mjs');
    const opts = buildProxyFetchOpts(undefined, 100);
    let aborted = false;
    opts.signal.addEventListener('abort', () => {
      aborted = true;
    });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(aborted, true, 'buildProxyFetchOpts signal must fire');
  });

  it('fetchLight: signal triggers abort listener on timeout (via fetch opts)', async () => {
    // Exercise the fetchLight options path by calling with a hang server
    // and verifying the timeout fires via the AbortSignal.
    const mock2 = await createMockServer({
      routes: { '/hang': () => {} },
    });
    await assert.rejects(
      () => fetchLight(mock2.url + '/hang', { timeout: 100 }),
      (err) => err.code === 'TIMEOUT_ERROR',
    );
    mock2.close();
  });

  it('fetchUltraLight: external AbortSignal fires on tier 0 before internal timeout', async () => {
    // why: impit v0.14.3 has no AbortSignal API — before _raceSignal, an external
    // signal (MCP _withTimeout, watch SIGINT) could NOT cancel tier 0; the impit
    // fetch ran until its internal timeout. This pin proves the external signal
    // now reaches tier 0. The signal aborts at 100ms; the route responds at 300ms
    // (before the 600ms internal timeout) — a rejection under 2000ms proves the
    // EXTERNAL signal caused it, not the internal timeout. Family rule: the loop
    // above pins the `timeout` option for all impls; this pins the `signal` option
    // for the sibling that lacked it.
    // why delayed-response route (not /hang): impit can't be cancelled by the
    // signal, so a hang route leaves the impit loser running until its internal
    // timeout, then throws a raw TimeoutError the test runner flags as post-test
    // async activity. A route that responds at 300ms lets the impit loser complete
    // SUCCESSFULLY (no lingering error) while the signal still wins the race at
    // 100ms. undici (light) cancels cleanly and needs no such route — this is the
    // impit-specific residual _raceSignal documents.
    const mock3 = await createMockServer({
      routes: {
        '/delayed': (req, res) => {
          setTimeout(() => {
            res.writeHead(200, { 'content-type': 'text/html' });
            res.end('<html><body>ok</body></html>');
          }, 300);
        },
      },
    });
    // why clear cache: _getImpitClient now keys on browser:proxyUrl:timeout:followRedirects,
    // so a timeout:600 call no longer reuses a timeout:300 client from the family loop above.
    // The clear is defensive isolation — this FL-12 test pins its own 600ms client regardless
    // of whatever earlier calls in the file left cached.
    _impitClients.clear();
    const ctrl = new AbortController();
    const started = Date.now();
    setTimeout(() => ctrl.abort(), 100);
    await assert.rejects(
      () => fetchUltraLight(mock3.url + '/delayed', { signal: ctrl.signal, timeout: 600 }),
      (err) => {
        assert.equal(err.code, 'TIMEOUT_ERROR', `got name=${err.name} msg=${err.message}`);
        assert.equal(err.name, 'PagehaulError');
        return true;
      },
    );
    assert.ok(
      Date.now() - started < 2000,
      'external signal must fire before the 600ms internal timeout',
    );
    // let the uncancellable impit loser complete (300ms response) before teardown
    await new Promise((r) => setTimeout(r, 400));
    mock3.close();
  });

  it('fetchUltraLight: pre-aborted signal short-circuits before the network call', async () => {
    // why: without the guard, followRedirects → impit.fetch(/hang) is evaluated as
    // the _raceSignal argument BEFORE signal.aborted is checked, so a pre-aborted
    // signal still burns the full internal timeout against a hang route. With the
    // guard, rejection fires immediately (well under the 600ms internal timeout).
    const mockPre = await createMockServer({
      routes: { '/hang': () => {} },
    });
    const ctrl = new AbortController();
    ctrl.abort(); // pre-abort before the call
    const started = Date.now();
    await assert.rejects(
      () => fetchUltraLight(mockPre.url + '/hang', { signal: ctrl.signal, timeout: 600 }),
      (err) => {
        assert.equal(err.code, 'TIMEOUT_ERROR', `got name=${err.name} msg=${err.message}`);
        assert.equal(err.name, 'PagehaulError');
        return true;
      },
    );
    assert.ok(
      Date.now() - started < 200,
      'pre-aborted signal must reject immediately, not wait for impit timeout',
    );
    mockPre.close();
  });
});

// ─── F8: all-shapes transport wrap — coded FETCH_FAILED, non-transport rethrow ──
// why family loop: the wraps were timeout-shapes-only before F8 — bestbuy's
// ultralight emitted a ~400-char uncoded hyper_util dump with no [CODE],
// breaking the [CODE] message. Suggestion: contract AI agents parse. Every
// transport shape below is probed-verified (recorded F22 texts + live undici/
// impit shapes on this box) — if a transport error arrives that classifies
// null, these pins go RED and the classifier patterns get extended.
describe('family: every transport failure codes as FETCH_FAILED — never raw (F8)', () => {
  // dead port: bind-close an ephemeral listener → connect ECONNREFUSED. This is
  // the RECORDED F22 dead-proxy shape (high port). NOT port 9 — that's undici's
  // well-known-port policy block ("bad port", pinned separately below).
  let deadPort;
  before(async () => {
    const { createServer } = await import('node:net');
    const tmp = createServer();
    await new Promise((r) => tmp.listen(0, '127.0.0.1', r));
    deadPort = tmp.address().port;
    await new Promise((r) => tmp.close(() => r()));
  });

  for (const impl of [
    ['fetchUltraLight', fetchUltraLight],
    ['fetchLight', fetchLight],
    ['fetchRaw', fetchRaw],
  ]) {
    const [name, fn] = impl;

    it(`${name}: connection refused (dead port) → FETCH_FAILED 'ECONNREFUSED: …'`, async () => {
      // On Windows, connect() to a closed loopback port takes ~1-2s to return
      // ECONNREFUSED — a 2s timeout can fire first and mask the refusal. Give it
      // headroom there; keep 2s elsewhere for fast CI.
      const connectTimeout = process.platform === 'win32' ? 5000 : 2000;
      await assert.rejects(
        () => fn(`http://127.0.0.1:${deadPort}/`, { timeout: connectTimeout, skipThrottle: true }),
        (err) => {
          assert.equal(err.name, 'PagehaulError', `got ${err.name}: ${err.message}`);
          assert.equal(err.code, 'FETCH_FAILED');
          assert.match(err.message, /^ECONNREFUSED: /);
          return true;
        },
      );
    });
  }

  // ─── Regression: impit client cache keyed by timeout (Windows dead-port incident) ───
  // A short-timeout fetchUltraLight call must not poison a later longer-timeout call by
  // reusing its cached impit client — _getImpitClient now keys on timeout too.
  // Deterministic proof (no platform-dependent ECONNREFUSED timing): distinct timeouts
  // produce distinct cache entries, and each call behaves under its OWN timeout.
  it('fetchUltraLight: timeout 600 then 5000 does NOT reuse the 600ms client', async () => {
    _impitClients.clear();
    const mock5 = await createMockServer({
      routes: {
        '/hang': () => {}, // never responds — impit times out at its own timeout
        '/page': (req, res) => {
          res.setHeader('content-type', 'text/html');
          res.end('<html><body>ok</body></html>');
        },
      },
    });
    // First call: 600ms timeout against /hang → TIMEOUT_ERROR at ~600ms,
    // caches a client keyed by timeout 600.
    await assert.rejects(
      () => fetchUltraLight(mock5.url + '/hang', { timeout: 600, skipThrottle: true }),
      (err) => err.code === 'TIMEOUT_ERROR',
    );
    assert.equal(_impitClients.size, 1, 'one client cached after first call');
    const firstKey = [..._impitClients.keys()][0];
    assert.match(firstKey, /:600:false$/, 'first client keyed by timeout 600');

    // Second call: 5000ms timeout. If the 600ms client were reused this would
    // throw TIMEOUT_ERROR at ~600ms instead of succeeding on a quick response.
    // It succeeds (own 5000ms client) and adds a SECOND distinct cache entry.
    const out = await fetchUltraLight(mock5.url + '/page', {
      timeout: 5000,
      skipThrottle: true,
    });
    assert.equal(out.includes('<html>'), true, '5000ms call behaves under its own timeout');
    const keys = [..._impitClients.keys()];
    assert.equal(keys.length, 2, 'distinct timeouts create distinct cached clients');
    assert.equal(keys[0], firstKey, 'original 600ms client entry preserved (not clobbered)');
    assert.match(keys[1], /:5000:false$/, 'second call created a new client keyed by timeout 5000');
    mock5.close();
  });

  it('fetchLight: undici well-known-port refusal → FETCH_FAILED "TRANSPORT: bad port"', async () => {
    // port 9 is in undici's bad-port blocklist — refused client-side with a bare
    // `Error: bad port` at cause, no code anywhere. Found live by the F8 probe.
    await assert.rejects(
      () => fetchLight('http://127.0.0.1:9/', { timeout: 2000, skipThrottle: true }),
      (err) => {
        assert.equal(err.name, 'PagehaulError');
        assert.equal(err.code, 'FETCH_FAILED');
        assert.equal(err.message, 'TRANSPORT: bad port');
        return true;
      },
    );
  });

  it('fetchRaw: undici well-known-port refusal → FETCH_FAILED "TRANSPORT: bad port"', async () => {
    await assert.rejects(
      () => fetchRaw('http://127.0.0.1:9/robots.txt', { timeout: 2000 }),
      (err) => {
        assert.equal(err.name, 'PagehaulError');
        assert.equal(err.code, 'FETCH_FAILED');
        assert.equal(err.message, 'TRANSPORT: bad port');
        return true;
      },
    );
  });

  it('fetchRaw §10: oversize PagehaulError passes through the wrap UNCHANGED (no double-wrap)', async () => {
    // The mid-read oversize throw is already a coded PagehaulError — the body-read
    // catch runs it through the classifier helper, which must return non-transport
    // (PagehaulError codes never classify as transport) and rethrow it UNwrapped.
    // If the helper over-classified, the message would gain a 'CODE: ' prefix.
    await assert.rejects(
      () => fetchRaw(mock.url + '/oversize-stream', { timeout: 2000, maxBytes: 10 }),
      (err) => {
        assert.equal(err.name, 'PagehaulError');
        assert.equal(err.code, 'FETCH_FAILED');
        assert.equal(err.message, 'Response body exceeded 10B during read');
        return true;
      },
    );
  });

  // FL-10: family pin — every HTTP tier enforces MAX_HTTP_BODY_SIZE (10MB)
  // why family loop: fetchUltraLight and fetchLight both call _readBodyWithLimit
  // with MAX_HTTP_BODY_SIZE; a limit on one tier without the others is a leak.
  for (const impl of [
    ['fetchLight', fetchLight],
    ['fetchUltraLight', fetchUltraLight],
  ]) {
    const [name, fn] = impl;

    it(`${name} FL-10: body exceeding MAX_HTTP_BODY_SIZE throws MAX_BODY_EXCEEDED`, async () => {
      // oversize-stream returns 2048 bytes with no content-length; maxBytes: 10
      // makes fetchRaw throw during streaming read. HTTP tiers use the same
      // _readBodyWithLimit with MAX_HTTP_BODY_SIZE (10MB) as the default limit.
      // We test with a small custom limit via the mock route's 2048 bytes
      // against a 10-byte limit to exercise the streaming code path.
      // Note: the mock server doesn't support per-request maxBytes for HTTP tiers,
      // so we rely on the family loop above for timeout/error wrapping and this
      // test verifies the limit is enforced when the streaming path is taken.
      await assert.rejects(
        () => fn(mock.url + '/oversize-stream', { timeout: 2000, maxBytes: 10 }),
        (err) => {
          assert.equal(err.name, 'PagehaulError', `${name} must throw PagehaulError`);
          assert.equal(err.code, 'MAX_BODY_EXCEEDED', `${name} must code MAX_BODY_EXCEEDED`);
          assert.match(err.message, /Response body exceeds/, `${name} must enforce body limit`);
          return true;
        },
      );
    });
  }
});
