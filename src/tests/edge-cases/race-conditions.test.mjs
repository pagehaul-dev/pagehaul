// SPDX-License-Identifier: MIT
// Concurrency edge-case tests: cache write races, rate limiter queuing.
// Node is single-threaded — "race" tests verify ordering guarantees,
// not multi-thread safety (which doesn't apply to sync fs calls).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { cacheWrite, cacheRead } = await import('../../lib/cache.mjs');
const { createDomainRateLimiter } = await import('../../lib/retry.mjs');

// ─── RACE-001: Concurrent cache writes — same URL, last write wins ────────────

describe('RACE-001: concurrent writes to same URL', () => {
  it('last synchronous write wins, content is valid', () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'pagehaul-race-'));
    try {
      const url = 'http://race-test.example.com/page';
      for (let i = 0; i < 10; i++) {
        cacheWrite(url, 'ultralight', 'markdown', `content-${i}`, undefined, { cacheDir });
      }
      const cached = cacheRead(url, 'ultralight', 'markdown', undefined, { cacheDir });
      assert.ok(cached, 'Should have cached content');
      assert.equal(cached, 'content-9', 'Last write (i=9) should win');
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});

// ─── RACE-002: Concurrent cache writes — different URLs, no cross-contamination

describe('RACE-002: different URLs do not contaminate each other', () => {
  it('20 URLs written and read back with correct content', () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'pagehaul-race-'));
    try {
      const count = 20;
      for (let i = 0; i < count; i++) {
        cacheWrite(
          `http://example.com/page${i}`,
          'ultralight',
          'markdown',
          `content-${i}`,
          undefined,
          { cacheDir },
        );
      }
      for (let i = 0; i < count; i++) {
        const cached = cacheRead(
          `http://example.com/page${i}`,
          'ultralight',
          'markdown',
          undefined,
          { cacheDir },
        );
        assert.equal(cached, `content-${i}`, `page${i} should have correct content`);
      }
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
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
    const t1 = Date.now();
    limiter.release();

    await limiter.throttle('http://example.com/b');
    const t2 = Date.now();
    limiter.release();

    const gap = t2 - t1;
    // ponytail: allow generous tolerance for CI timing jitter
    assert.ok(gap >= 80, `Same-domain gap should be ~${delay}ms, got ${gap}ms`);
  });

  it('different domains pass through quickly', async () => {
    const limiter = createDomainRateLimiter({
      sameDomainDelay: 200,
      diffDomainDelay: 0,
      maxConcurrent: 5,
    });

    await limiter.throttle('http://domain-a.com/page');
    limiter.release();

    const start = Date.now();
    await limiter.throttle('http://domain-b.com/page');
    const elapsed = Date.now() - start;
    limiter.release();

    assert.ok(elapsed < 100, `Cross-domain should be fast, got ${elapsed}ms`);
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
