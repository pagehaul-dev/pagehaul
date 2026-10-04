// SPDX-License-Identifier: MIT
// Concurrency edge-case tests: cache write races, rate limiter queuing.
// Node is single-threaded — "race" tests verify ordering guarantees.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { getCached, setCache, clearCache } = await import('../../lib/cache.mjs');
const { createDomainRateLimiter } = await import('../../lib/retry.mjs');

// ─── RACE-001: Concurrent cache writes — same URL, last write wins ────────────

describe('RACE-001: concurrent writes to same URL', () => {
  it('last synchronous write wins, content is valid', () => {
    clearCache();
    const url = 'http://race-test.example.com/page';
    for (let i = 0; i < 10; i++) {
      setCache(url, `content-${i}`);
    }
    const cached = getCached(url);
    assert.ok(cached, 'Should have cached content');
    assert.equal(cached, 'content-9', 'Last write (i=9) should win');
  });
});

// ─── RACE-002: Concurrent cache writes — different URLs, no cross-contamination

describe('RACE-002: different URLs do not contaminate each other', () => {
  it('20 URLs written and read back with correct content', () => {
    clearCache();
    const count = 20;
    for (let i = 0; i < count; i++) {
      setCache(`http://example.com/page${i}`, `content-${i}`);
    }
    for (let i = 0; i < count; i++) {
      const cached = getCached(`http://example.com/page${i}`);
      assert.equal(cached, `content-${i}`, `page${i} should have correct content`);
    }
  });
});

// ─── RACE-003: Rate limiter — delay enforcement ──────────────────────────────

describe('RACE-003: rate limiter enforces delay', () => {
  it('same-domain requests are spaced by sameDomainDelay', async () => {
    const delay = 100;
    const limiter = createDomainRateLimiter({
      sameDomainDelay: delay,
      diffDomainDelay: 0,
      maxConcurrent: 5,
    });

    await limiter.throttle('http://example.com/a');
    // why performance.now(): Date.now() is not monotonic and steps ±10s on this box across an
    // awaited timer; a backward step makes `gap` negative. Measured; see tests/retry.test.mjs.
    const t1 = performance.now();
    limiter.release();

    await limiter.throttle('http://example.com/b');
    const t2 = performance.now();
    limiter.release();

    const gap = t2 - t1;
    // why the full interval, not 80% of it: the old `>= 80` bound sat inside the margin it was
    // supposed to police, so a limiter enforcing only 85% of its configured delay passed.
    // Measured 2026-10-04: the real code path delivers exactly 100ms for sameDomainDelay:100,
    // so asserting the interval is safe. 5ms is early-fire slack (worst -0.74ms / 1500 sleeps).
    assert.ok(
      gap >= delay - 5,
      `Same-domain gap should be >= ${delay - 5}ms, got ${gap.toFixed(1)}ms`,
    );
  });

  it('different domains pass through quickly', async () => {
    const limiter = createDomainRateLimiter({
      sameDomainDelay: 200,
      diffDomainDelay: 0,
      maxConcurrent: 5,
    });

    await limiter.throttle('http://domain-a.com/page');
    limiter.release();

    const start = performance.now();
    await limiter.throttle('http://domain-b.com/page');
    const elapsed = performance.now() - start;
    limiter.release();

    assert.ok(elapsed < 100, `Cross-domain should be fast, got ${elapsed.toFixed(1)}ms`);
  });
});

// ─── RACE-004: Rate limiter — maxConcurrent enforcement ──────────────────────

describe('RACE-004: rate limiter blocks at maxConcurrent', () => {
  it('third request blocks when maxConcurrent=2, unblocks on release', async () => {
    const limiter = createDomainRateLimiter({
      sameDomainDelay: 0,
      diffDomainDelay: 0,
      maxConcurrent: 2,
    });

    // Fill 2 slots
    await limiter.throttle('http://a.com/1');
    await limiter.throttle('http://b.com/1');

    // Third request should block
    let blocked = true;
    const waitPromise = limiter.throttle('http://c.com/1').then(() => {
      blocked = false;
    });

    // Give it 50ms — should still be blocked
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(blocked, 'Third request should be blocked at maxConcurrent=2');

    // Release one slot → third unblocks
    limiter.release();
    await waitPromise;
    assert.ok(!blocked, 'Should unblock after release');

    // Clean up remaining slots
    limiter.release();
    limiter.release();
  });
});
