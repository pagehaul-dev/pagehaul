// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, createDomainRateLimiter } from '../lib/retry.mjs';

// why: both limiters measured elapsed time with Date.now(), which is not monotonic. A wall-clock
// step forward (NTP correction, WSL2 suspend/resume) shrinks or inverts the computed wait, so the
// limiter fires early — on a politeness limiter that means extra requests to a third party. The
// clock is injected here so the step can be simulated without sleeping for real seconds.
//
// The family is looped deliberately: pinning only createRateLimiter would leave the per-domain
// limiter (the one crawl actually uses) free to regress silently to the wall clock.
const INTERVAL = 100;
const SENTINEL = Symbol('still-waiting');
// Shorter than any real wait the limiter could still be serving, so "sentinel wins" means the
// call did not resolve promptly.
const SETTLE = 20;

function fakeClock(start = 0) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => {
    t += ms;
  };
  return now;
}

const factories = [
  {
    name: 'createRateLimiter',
    // One clock for the whole window: the pair at retry.mjs:35/41.
    make: (clock) => {
      const limit = createRateLimiter({ intervalMs: INTERVAL, now: clock });
      return async () => {
        await limit();
      };
    },
  },
  {
    name: 'createDomainRateLimiter',
    // One clock per domain state: the pair at retry.mjs:106/125.
    make: (clock) => {
      const limiter = createDomainRateLimiter({ sameDomainDelay: INTERVAL, now: clock });
      return async () => {
        await limiter.throttle('https://example.com/page');
        limiter.release('https://example.com/page');
      };
    },
  },
];

describe('rate limiters run on a monotonic clock', () => {
  for (const { name, make } of factories) {
    describe(name, () => {
      // Contract guard: the fix must not become "never wait".
      it('still waits when the clock has advanced less than the interval', async () => {
        const clock = fakeClock();
        const call = make(clock);
        await call();
        clock.advance(INTERVAL / 2);
        const outcome = await Promise.race([
          call().then(() => 'resolved'),
          new Promise((r) => setTimeout(() => r(SENTINEL), SETTLE)),
        ]);
        assert.equal(outcome, SENTINEL, 'second call must still be waiting');
      });

      // The pin: this is the assertion that fails on a wall-clock implementation. Reverting to
      // Date.now() ignores the injected clock, so the call waits out a real INTERVAL while the
      // already-advanced fake clock says the window is long over.
      it('releases immediately when the clock has stepped past the interval', async () => {
        const clock = fakeClock();
        const call = make(clock);
        await call();
        clock.advance(INTERVAL * 2);
        const outcome = await Promise.race([
          call().then(() => 'resolved'),
          new Promise((r) => setTimeout(() => r(SENTINEL), SETTLE)),
        ]);
        assert.equal(outcome, 'resolved', 'elapsed interval passed — must not sleep on wall time');
      });
    });
  }

  // why: performance.now() is process-relative where Date.now() was epoch-sized. `lastTime: 0` is
  // the "never requested" sentinel; without the explicit guard, the FIRST request to a domain
  // computes `t - 0` (a few ms at startup) and wrongly waits a full sameDomainDelay.
  it('does not delay the first request to a domain', async () => {
    const clock = fakeClock(5); // process a few ms old — the shape that used to break
    const limiter = createDomainRateLimiter({ sameDomainDelay: INTERVAL, now: clock });
    const outcome = await Promise.race([
      limiter.throttle('https://example.com/first').then(() => 'resolved'),
      new Promise((r) => setTimeout(() => r(SENTINEL), SETTLE)),
    ]);
    assert.equal(outcome, 'resolved', 'first request to a domain must not wait');
  });
});
