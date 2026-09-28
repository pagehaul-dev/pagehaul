// SPDX-License-Identifier: MIT
// Pin-tests for cdp.mjs — SSRF gates, wss allowance, caFile guided error, and
// circuit-breaker registration on CDP connects (Phase 0.3).
// Regression it prevents: (1) a dead CDP endpoint being hammered (no breaker);
// (2) --cdp-ca-file silently ignored at runtime (patchright has no CA option —
// guided error instead); (3) the userinfo bypass (ws://localhost:9222@evil.com:9223).
// Mock-free: exercises the real error shapes (dead endpoints, userinfo URLs).
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectCdp } from '../lib/cdp.mjs';
import { CDP_ENDPOINT, SSRF_BLOCKED } from '../lib/errors.mjs';

// why: every failed connect records a circuit-breaker failure — wipe state after
// each test so test order can never leave the breaker OPEN for a later test
afterEach(async () => {
  const { _recordBrowserSuccess } = await import('../lib/browser.mjs');
  _recordBrowserSuccess('cdp');
});

describe('CDP connection', () => {
  it('rejects non-localhost WebSocket endpoints', async () => {
    await assert.rejects(
      () => connectCdp('ws://192.168.1.1:9222'),
      (err) => {
        assert.equal(err.code, SSRF_BLOCKED);
        assert.match(err.message, /localhost/);
        return true;
      },
    );
  });

  it('rejects remote CDP endpoints', async () => {
    await assert.rejects(
      () => connectCdp('ws://example.com:9222'),
      (err) => {
        assert.equal(err.code, SSRF_BLOCKED);
        return true;
      },
    );
  });

  it('rejects http endpoints (not ws)', async () => {
    await assert.rejects(
      () => connectCdp('http://localhost:9222'),
      (err) => {
        assert.equal(err.code, SSRF_BLOCKED);
        return true;
      },
    );
  });

  it('accepts ws://localhost endpoint format', async () => {
    // This will fail to connect (no browser running), but should NOT be SSRF_BLOCKED
    await assert.rejects(
      () => connectCdp('ws://localhost:9222'),
      (err) => {
        // Should be CDP_ENDPOINT (connection failed), not SSRF_BLOCKED
        assert.notEqual(err.code, SSRF_BLOCKED);
        assert.equal(err.code, CDP_ENDPOINT);
        return true;
      },
    );
  });

  it('accepts ws://127.0.0.1 endpoint format', async () => {
    await assert.rejects(
      () => connectCdp('ws://127.0.0.1:9222'),
      (err) => {
        assert.notEqual(err.code, SSRF_BLOCKED);
        assert.equal(err.code, CDP_ENDPOINT);
        return true;
      },
    );
  });

  it('accepts wss:// localhost endpoints (TLS-terminated CDP)', async () => {
    // family loop: both localhost spellings — one gate change must stay landed in both
    for (const endpoint of ['wss://localhost:9222', 'wss://127.0.0.1:9222']) {
      await assert.rejects(
        () => connectCdp(endpoint),
        (err) => {
          // the wss format passes the SSRF gate — the connect fails instead
          assert.notEqual(err.code, SSRF_BLOCKED);
          assert.equal(err.code, CDP_ENDPOINT);
          return true;
        },
      );
    }
  });

  it('rejects userinfo bypass (ws://localhost:9222@evil.com:9223)', async () => {
    await assert.rejects(
      () => connectCdp('ws://localhost:9222@evil.com:9223'),
      (err) => {
        assert.equal(err.code, SSRF_BLOCKED);
        assert.match(err.message, /userinfo/);
        return true;
      },
    );
  });

  it('rejects --cdp-ca-file with a guided error (never silently ignored)', async () => {
    // patchright's connectOverCDP has no CA option and Node's TLS root store is
    // boot-time-only — the flag must point at NODE_EXTRA_CA_CERTS, not no-op
    await assert.rejects(
      () => connectCdp('ws://localhost:9222', { caFile: '/tmp/fake-ca.pem' }),
      (err) => {
        assert.equal(err.code, CDP_ENDPOINT);
        assert.match(err.message, /NODE_EXTRA_CA_CERTS/);
        return true;
      },
    );
  });
});

describe('CDP circuit breaker integration (Phase 0.3)', () => {
  it('opens after 3 consecutive failed connects and skips the 4th', async () => {
    const { _checkCircuitBreaker, _recordBrowserSuccess } = await import('../lib/browser.mjs');
    // bind-then-close: a port that is definitely dead (refused fast, no hang)
    const dead = http.createServer(() => {});
    await new Promise((r) => dead.listen(0, '127.0.0.1', r));
    const deadPort = dead.address().port;
    dead.closeAllConnections?.();
    await new Promise((r) => dead.close(r));

    for (let i = 0; i < 3; i++) {
      await assert.rejects(() => connectCdp(`ws://127.0.0.1:${deadPort}`), /Failed to connect/);
    }
    assert.equal(_checkCircuitBreaker('cdp'), false, 'breaker must be OPEN after 3 failures');
    // 4th connect is skipped by the breaker — guided error, not another launch attempt
    await assert.rejects(() => connectCdp(`ws://127.0.0.1:${deadPort}`), /circuit breaker/);
    _recordBrowserSuccess('cdp');
    assert.equal(_checkCircuitBreaker('cdp'), true, 'breaker restored after success');
  });
});

// The --cdp-endpoint branch in cli-handlers.mjs, not cdp.mjs. Structural: the bug
// it guards is a property name read off a real browser's return value, which needs a
// live external browser to exercise — and a shipped flag that could never have worked
// sat untested for exactly that reason.
describe('CDP extract contract (cli-handlers --cdp-endpoint branch)', () => {
  const HANDLERS_SRC = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'cli-handlers.mjs'),
    'utf8',
  );

  it('reads .content off extractFromContext, never .html', () => {
    // Regression: `html = result.html` — extractFromContext returns
    // { content, finalUrl } on all three of its return paths, so `.html` was always
    // undefined and every --cdp-endpoint scrape returned nothing. Nothing failed
    // loudly; the flag just silently produced empty output.
    assert.match(
      HANDLERS_SRC,
      /html = result\.content;/,
      'the CDP branch must read result.content — extractFromContext never returns .html',
    );
    // No blanket doesNotMatch on `result.html`: cli-handlers.mjs:608 legitimately
    // reads it, because a CRAWL result object does carry `html`. Scope would have
    // to be the whole branch to be safe, and the positive assert above already goes
    // red the moment this line reads `.html`.
  });

  it('takes behavioralFingerprint from the tier config, not from opts', () => {
    // Regression: nothing in runScrape ever sets opts.behavioralFingerprint, so
    // forwarding it forwarded undefined on every scrape — the CDP path was the one
    // browser path skipping the anti-bot fingerprint entirely.
    assert.match(
      HANDLERS_SRC,
      /behavioralFingerprint: BROWSER_TIER_CONFIG\[tier\]\?\.behavioralFingerprint,/,
      'the CDP branch must read behavioralFingerprint from BROWSER_TIER_CONFIG, the same ' +
        'source the tiered path uses',
    );
    assert.doesNotMatch(
      HANDLERS_SRC,
      /behavioralFingerprint: opts\.behavioralFingerprint/,
      'opts.behavioralFingerprint is never assigned anywhere in runScrape',
    );
  });
});
