// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, rateLimit, createRateLimiter } from '../lib/retry.mjs';
import { PagehaulError, BROWSER_TIMEOUT, SSRF_BLOCKED, FETCH_FAILED } from '../lib/errors.mjs';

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
});

describe('rateLimit', () => {
  it('first call returns immediately', async () => {
    const start = Date.now();
    await rateLimit();
    assert.ok(Date.now() - start < 100);
  });

  it('two rapid calls: second waits ~1500ms', async () => {
    await rateLimit();
    const start = Date.now();
    await rateLimit();
    // ponytail: 1200ms threshold — rate limiter enforces 1500ms, but setTimeout
    // scheduling jitter on loaded machines can resolve 100-200ms early
    assert.ok(Date.now() - start >= 1200);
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
  // overriding `t.mock.timers.setTimeout` is a no-op on Node 24.16 (verified — the promise
  // never resolves and the test hangs).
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
    const limiter = createRateLimiter({ intervalMs: 200 });
    await limiter();
    const start = Date.now();
    await limiter();
    // ponytail: 150ms floor vs a 200ms interval — the gap absorbs scheduling jitter;
    // a much lower bound would flake under load the same way the old <1000ms pin did.
    assert.ok(Date.now() - start >= 150, 'a rapid second call must wait out the interval');
  });
});
