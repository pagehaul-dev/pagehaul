// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, createRateLimiter } from '../lib/retry.mjs';
import {
  PagehaulError,
  BROWSER_TIMEOUT,
  SSRF_BLOCKED,
  FETCH_FAILED,
  MEMORY_LIMIT,
  NOT_FOUND,
  ERROR_CODES,
  INVALID_URL,
  INVALID_PROXY_URL,
  ROBOTS_BLOCKED,
  MAX_BODY_EXCEEDED,
  MAX_HOPS_EXCEEDED,
  SESSION_INVALID_NAME,
  CRAWL_ABORTED,
  PROXY_UNKNOWN_STRATEGY,
  BROWSER_NOT_FOUND,
} from '../lib/errors.mjs';

// CRAWL_ABORTED is not referenced by these pins; ABORTED (ERROR_CODES.ABORTED)
// is the permanent abort code the task names.

// why this constant, and why it lives here (the family's canonical measurement): a
// setTimeout can fire fractionally EARLY against a monotonic clock. Measured 2026-10-04
// over 1500 sleeps (5 intervals x 300 iterations): worst -0.74ms, consistent at every
// interval. 5ms clears that by ~6.8x while still demanding a real sleep — a "returned
// immediately" bug measures ~0-5ms and fails against it. Every minimum-wait pin in this
// family asserts `interval - EARLY_FIRE_SLACK_MS`, never a fraction of the interval.
const EARLY_FIRE_SLACK_MS = 5;

describe('withRetry', () => {
  it('returns result on first success (0 retries)', async () => {
    const fn = mock.fn(async () => 'ok');
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'ok');
    assert.equal(fn.mock.callCount(), 1);
  });

  it('retries generic error, succeeds on attempt 2', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n === 1) throw new Error('temp');
      return 'recovered';
    });
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'recovered');
    assert.equal(fn.mock.callCount(), 2);
  });

  it('throws after maxRetries exhausted', async () => {
    const fn = mock.fn(async () => {
      throw new Error('persistent');
    });
    await assert.rejects(() => withRetry(fn, 't', 1), { message: 'persistent' });
    assert.equal(fn.mock.callCount(), 2); // initial + 1 retry
  });

  it('SSL error throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('SSL certificate error');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: 'SSL certificate error' });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('ENOTFOUND throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('ENOTFOUND');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('self-signed certificate throws immediately', async () => {
    const fn = mock.fn(async () => {
      throw new Error('self-signed certificate');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('OOM throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('out of memory');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('heap limit exceeded throws immediately (OOM variant)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('heap limit exceeded');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('ENOMEM throws immediately (OOM variant)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('ENOMEM');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('429 triggers retry path (not immediate throw)', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n === 1) throw new Error('429 rate limit');
      return 'ok';
    });
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'ok');
    assert.equal(fn.mock.callCount(), 2);
  });

  it('PagehaulError BROWSER_TIMEOUT throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new PagehaulError(BROWSER_TIMEOUT, 'timed out');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: 'timed out' });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('PagehaulError SSRF_BLOCKED throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new PagehaulError(SSRF_BLOCKED, 'blocked');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: 'blocked' });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('PagehaulError FETCH_FAILED retries then throws after maxRetries', async () => {
    const fn = mock.fn(async () => {
      throw new PagehaulError(FETCH_FAILED, 'network error');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: 'network error' });
    assert.equal(fn.mock.callCount(), 3); // initial + 2 retries
  });

  it('maxRetries=0 means no retries', async () => {
    const fn = mock.fn(async () => {
      throw new Error('err');
    });
    await assert.rejects(() => withRetry(fn, 't', 0));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('success on retry stops further attempts', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n <= 2) throw new Error('temp');
      return 'done';
    });
    const r = await withRetry(fn, 't', 5);
    assert.equal(r, 'done');
    assert.equal(fn.mock.callCount(), 3);
  });

  // C2: 4xx client errors (except 429) must NOT be retried
  it('HTTP 400 throws immediately (no retry)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('HTTP 400: Bad Request');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: /HTTP 400/ });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('HTTP 403 throws immediately (no retry)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('HTTP 403: Forbidden');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: /HTTP 403/ });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('HTTP 404 throws immediately (no retry)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('HTTP 404: Not Found');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: /HTTP 404/ });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('HTTP 429 is retried (not classified as client error)', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n === 1) throw new Error('HTTP 429: Too Many Requests');
      return 'recovered';
    });
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'recovered');
    assert.equal(fn.mock.callCount(), 2);
  });

  it('HTTP 500 is retried (server error, not client error)', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n === 1) throw new Error('HTTP 500: Internal Server Error');
      return 'recovered';
    });
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'recovered');
    assert.equal(fn.mock.callCount(), 2);
  });

  // ─── Bug-guard pins (fix/mcp-observability-retry-guards) ───────────────────

  it('withRetry does not crash when fn throws null', async () => {
    const fn = mock.fn(async () => {
      const thrown = null;
      throw thrown;
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 3); // initial + 2 retries, no TypeError crash
  });

  it('MEMORY_LIMIT stops after 1 attempt (permanent error code)', async () => {
    const fn = mock.fn(async () => {
      throw new PagehaulError(MEMORY_LIMIT, 'heap limit exceeded');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { code: MEMORY_LIMIT });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('NOT_FOUND stops after 1 attempt (permanent error code)', async () => {
    const fn = mock.fn(async () => {
      throw new PagehaulError(NOT_FOUND, 'not found');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { code: NOT_FOUND });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('ABORTED stops after 1 attempt (permanent error code)', async () => {
    const fn = mock.fn(async () => {
      throw new PagehaulError(ERROR_CODES.ABORTED, 'aborted');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { code: ERROR_CODES.ABORTED });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('permanent error codes stop after 1 attempt (no retry)', async () => {
    const codes = [
      INVALID_URL,
      INVALID_PROXY_URL,
      ROBOTS_BLOCKED,
      MAX_BODY_EXCEEDED,
      MAX_HOPS_EXCEEDED,
      SESSION_INVALID_NAME,
      CRAWL_ABORTED,
      PROXY_UNKNOWN_STRATEGY,
      BROWSER_NOT_FOUND,
    ];
    for (const code of codes) {
      const fn = mock.fn(async () => {
        throw new PagehaulError(code, `terminal: ${code}`);
      });
      await assert.rejects(() => withRetry(fn, 't', 2), { code });
      assert.equal(fn.mock.callCount(), 1, `${code} must not be retried`);
    }
  });

  it('retries "boom" and "skilled" (OOM substring false positives)', async () => {
    for (const msg of ['boom', 'vroom', 'skilled', 'room', 'unskilled']) {
      const fn = mock.fn(async () => {
        throw new Error(msg);
      });
      await assert.rejects(() => withRetry(fn, 't', 1), { message: msg });
      assert.equal(fn.mock.callCount(), 2, `${msg} must be retried, not treated as OOM`);
    }
  });

  it('OOM signals bail after 1 attempt (callCount === 1)', async () => {
    for (const msg of [
      'OOM',
      'SIGKILL',
      'ENOMEM',
      'heap out of memory',
      'OOM_KILL',
      'err_oom',
      'ERR_ENOMEM',
      'ERR_SIGKILL',
      'OOMKilled',
    ]) {
      const fn = mock.fn(async () => {
        throw new Error(msg);
      });
      await assert.rejects(() => withRetry(fn, 't', 2), { message: msg });
      assert.equal(fn.mock.callCount(), 1, `${msg} must bail immediately as OOM`);
    }
  });

  it('FETCH_FAILED carrying 429 backs off exponentially (2s, not linear 1s)', async () => {
    // why: every HTTP-tier 429 is wrapped FETCH_FAILED by followRedirects, so the
    // RATE_LIMIT branch must precede FETCH_FAILED. Assert the COMPUTED delay.
    const logs = [];
    const origError = console.error;
    console.error = (...args) => logs.push(args.join(' '));
    const fn = mock.fn(async () => {
      throw new PagehaulError(FETCH_FAILED, 'HTTP 429: Too Many Requests — https://x.example.com/');
    });
    try {
      await assert.rejects(() => withRetry(fn, 't', 1), /429/);
    } finally {
      console.error = origError;
    }
    assert.ok(
      logs.some((l) => /rate limited, backing off 2000ms/.test(l)),
      `expected exponential 2000ms backoff, got: ${JSON.stringify(logs)}`,
    );
  });
});

describe('rateLimit', () => {
  // The two original tests here asserted wall-clock against the MODULE SINGLETON, which
  // is two defects stacked: the singleton's `nextAllowedTime` carries over between tests
  // (so "the first call" was never actually first — measured 1 failure in 20 solo runs),
  // and a bare `Date.now()` bound fails whenever the runner deschedules the test, whether
  // or not the limiter slept at all. Both now use a private limiter plus a race sentinel:
  // a limiter that wrongly sleeps loses the race and fails with a named value; a
  // correct one wins no matter how long the process was parked.
  //
  // `t.mock.timers` is deliberately unused — verified on Node v25.0.0: `t.mock.timers.setTimeout`
  // is not a function at all (TypeError), so any use of it would throw rather than stub.
  const SENTINEL = Symbol('limiter-slept');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const raceSentinel = (call, ms) =>
    Promise.race([call.then(() => 'immediate'), sleep(ms).then(() => SENTINEL)]);

  it('first call returns immediately', async () => {
    const limiter = createRateLimiter(); // shipped default interval
    // Sentinel at 100ms, well inside the 1500ms window a sleep would have to wait out.
    const outcome = await raceSentinel(limiter(), 100);
    assert.strictEqual(outcome, 'immediate', 'the first call on a fresh limiter must not sleep');
  });

  it('two rapid calls: second waits out the shipped 1500ms interval', async () => {
    const limiter = createRateLimiter(); // shipped default interval = 1500ms
    await limiter(); // opens the window
    // Sentinel at 1200ms: a correctly-sleeping limiter is still waiting, so the sentinel
    // wins. A limiter that failed to sleep would return early and produce 'immediate'.
    const outcome = await raceSentinel(limiter(), 1200);
    assert.strictEqual(outcome, SENTINEL, 'a rapid second call must still be waiting at 1200ms');
  });

  // Private limiter + race sentinel. The old version asserted `Date.now() - start < 1000`
  // against the MODULE SINGLETON — two defects. The singleton's `nextAllowedTime` carries
  // over from the test above, so "spaced" was never actually spaced; and a bare wall-clock
  // bound fails under full-suite parallel load when the runner deschedules this test for
  // >1000ms with no rate-limit delay at all.
  //
  // why: race against a sentinel timer instead of measuring. A limiter that wrongly sleeps
  // loses the race and the assertion fails with a named value; a correctly-fast limiter
  // wins regardless of how long the process was descheduled. `t.mock.timers` is NOT used:
  // `t.mock.timers.setTimeout` is not a function on Node v25.0.0 (verified — TypeError), so
  // the race sentinel below is the only portable option.
  it('calls spaced >1500ms apart return immediately', async () => {
    const SENTINEL = Symbol('limiter-slept');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const limiter = createRateLimiter({ intervalMs: 200 });

    await limiter(); // opens the 200ms window
    await sleep(400); // 2x the window — unambiguously outside it

    // Sentinel fires at 100ms, well before the 200ms a sleep would take.
    const outcome = await Promise.race([
      limiter().then(() => 'immediate'),
      sleep(100).then(() => SENTINEL),
    ]);
    assert.strictEqual(
      outcome,
      'immediate',
      'a spaced call must not sleep — it is outside the window',
    );
  });

  // Inverted sibling — same private-limiter contract, window NOT elapsed. Without this the
  // test above would pass vacuously if `limiter()` never slept at all. The '~1500ms' test
  // covers the shipped interval; this covers the injected one.
  it('still sleeps when the window has NOT elapsed (injected interval)', async () => {
    const INTERVAL_MS = 200;
    // why performance.now() and not Date.now(): Date.now() is not monotonic, and on this
    // box (WSL2) it STEPS across an awaited timer. Measured 2026-10-04 with a pure-stdlib
    // control — 120 x `setTimeout(200)`, no pagehaul code in the loop: 8 jumps, min
    // -10066ms / max +10467ms, one of them stepping BACKWARD by a full 10s. A backward step
    // makes `elapsed` negative, so a MINIMUM-wait assertion fails on the clock rather than
    // on the behaviour. The same 120 iterations under performance.now() gave 0 jumps
    // (min 199.6 / max 217.4); process.hrtime.bigint() gave 0 as well.
    const limiter = createRateLimiter({ intervalMs: INTERVAL_MS });
    // why `start` is taken BEFORE the first call: that call is what sets nextAllowedTime =
    // now + INTERVAL_MS, so measuring from here puts the structural FLOOR at the full
    // interval — a stall between the two calls is absorbed by the limiter's own arithmetic
    // rather than subtracted from the result. Captured after the first call (as this pin
    // did), the measurement was `interval - drift`, which is why the old `>= 150` floor went
    // red at 50ms of stall: the pin could no longer tell a stalled limiter from a working one.
    // Proven at 7 stall levels (0/25/50/75/100/250/600ms) — placed-start stays >=200 every
    // time, while the old placement returned 200/175/149/126/101/0/0 and failed from 50ms on.
    const start = performance.now();
    await limiter(); // opens the window
    await limiter(); // must wait it out
    const elapsed = performance.now() - start;
    assert.ok(
      elapsed >= INTERVAL_MS - EARLY_FIRE_SLACK_MS,
      `a rapid second call must wait out the interval — got ${elapsed.toFixed(1)}ms, ` +
        `want >= ${INTERVAL_MS - EARLY_FIRE_SLACK_MS}ms`,
    );
  });
});
