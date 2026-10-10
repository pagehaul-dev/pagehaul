// SPDX-License-Identifier: MIT
// ─── RETRY-AFTER PLUMBING PINS ────────────────────────────────────────────────
// 4 pins, one per defect, all on the crawl rate-limit path:
//   Pin 1 — the widened gate opens for the exact error crawl passes (TIER_EXCEEDED),
//           which the message regexes alone never match.
//   Pin 2 — an honored Retry-After produces a delay no blind doubling can reach, timed
//           with performance.now() (Date.now() steps backward up to 10s on this WSL2 box).
//   Pin 3 — _parseRetryAfter's four real branches, asserted on the return value so the
//           past-date branch is observable (both recordResult branches bump consecutive-
//           Blocks, making "gate opened" an unobservable distinction).
//   Pin 4 — withRetry gives an HTTP-tier 429 exponential (2s) backoff, not the linear
//           FETCH_FAILED (1s) path that made the 2^n branch dead code.
// _parseRetryAfter is pure and newly exported, so Pin 3 is deterministic rather than
// wall-clock.

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// why: _parseRetryAfter lives on the limiter object createDomainRateLimiter returns, not on
// the module namespace — it closes over nothing, so a throwaway instance is the only handle.
const { createDomainRateLimiter, withRetry } = await import('../lib/retry.mjs');
const { PagehaulError, TIER_EXCEEDED } = await import('../lib/errors.mjs');
const { _parseRetryAfter } = createDomainRateLimiter();

describe('retry-after plumbing — crawl rate-limit path', () => {
  it("widened gate: crawl's TIER_EXCEEDED opens it when Retry-After is present", async () => {
    // why: an explicit Retry-After must open the throttle gate regardless of message
    // text — crawl sends TIER_EXCEEDED ("All tiers failed for …"), which the message
    // regex alone misses. Without the header widening the gate never opens and the
    // per-domain delay never adapts to the block.
    const limiter = createDomainRateLimiter({ sameDomainDelay: 20, maxConcurrent: 1 });
    const url = 'https://retry-after-gate.example.com/';
    await limiter.throttle(url); // why: seeds domainState — recordResult early-returns
    limiter.release(url); // without it, so the assertion below could never go RED
    const err = new PagehaulError(
      TIER_EXCEEDED,
      'All tiers failed for https://retry-after-gate.example.com/',
    );
    assert.equal(limiter.isAbandoned(url), false, 'premise: 0 blocks');
    for (let i = 0; i < 3; i++) limiter.recordResult(url, 100, err, '7');
    assert.equal(limiter.isAbandoned(url), true);
  });

  it('honored Retry-After produces a delay blind doubling cannot reach', async () => {
    // why: distinguishes "honored the header" (delay = 2000ms) from "doubled anyway"
    // (delay = 40ms). SameDomainDelay 20 → blind-double 40; the honored header pins the
    // sleep near 1990ms, so the floor is asserted far below it to survive parallel load.
    const limiter = createDomainRateLimiter({ sameDomainDelay: 20 });
    const url = 'https://retry-after-honor.example.com/';
    await limiter.throttle(url);
    limiter.release(url);
    const err429 = new PagehaulError(
      'FETCH_FAILED',
      'HTTP 429: rate-limited (https://x.example.com/)',
    );
    limiter.recordResult(url, 100, err429, '2'); // exactly ONE block — a 3rd sets isAbandoned

    const start = performance.now();
    await limiter.throttle(url);
    const elapsed = performance.now() - start;
    assert.ok(elapsed >= 1800, `expected >= 1800ms honoring Retry-After: 2, got ${elapsed}ms`);
  });

  it('_parseRetryAfter covers its four real branches', () => {
    // why: a past-dated Retry-After must not be honored, or the limiter would DECREASE a
    // healthy domain's delay. Asserted on the return value, never on isAbandoned.
    assert.equal(_parseRetryAfter('7'), 7000, 'delay-seconds form');
    assert.equal(_parseRetryAfter('0'), null, 'Retry-After: 0 → null (0ms would re-send at once)');
    assert.equal(
      _parseRetryAfter(undefined),
      null,
      'no header at all — the crawl TIER_EXCEEDED shape',
    );
    const future = _parseRetryAfter(new Date(Date.now() + 5000).toUTCString());
    assert.ok(future > 3000 && future < 10000, `future HTTP-date should be ~5000ms, got ${future}`);
    assert.equal(
      _parseRetryAfter(new Date(Date.now() - 60_000).toUTCString()),
      null,
      'past date → null',
    );
    assert.equal(_parseRetryAfter('not-a-date'), null, 'garbage → null');
  });

  it('withRetry gives an HTTP-tier 429 exponential backoff, not the linear path', async () => {
    // why: the RATE_LIMIT branch must precede FETCH_FAILED. Every HTTP-tier 429 is
    // wrapped FETCH_FAILED by followRedirects, so with FETCH_FAILED first the 2^n branch
    // was dead code for exactly the errors it targets. Asserts the COMPUTED delay, so no
    // wall-clock margin is needed.
    const logs = [];
    const origError = console.error;
    console.error = (...args) => logs.push(args.join(' '));
    const fn = async () => {
      throw new PagehaulError('FETCH_FAILED', '429 Too Many Requests — https://x.example.com/');
    };
    try {
      // withRetry REJECTS once retries are exhausted — capture the log inside the window.
      await assert.rejects(() => withRetry(fn, 'test', 1), /429/);
    } finally {
      console.error = origError;
    }
    assert.ok(
      logs.some((l) => /rate limited, backing off 2000ms/.test(l)),
      `expected exponential 2000ms backoff, got: ${JSON.stringify(logs)}`,
    );
  });
});
