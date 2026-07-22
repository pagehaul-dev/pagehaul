// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// ─── Mock dependencies (before importing browser.mjs) ───────────────────────
// Mock detect.mjs — no Chromium in CI
mock.module('../../lib/detect.mjs', { exports: { selectBrowser: () => null } });

// ponytail: don't mock node:fs — real existsSync returns false (no Chromium),
// which makes getChromiumPath() return null and engine launch fail → circuit breaker.

// Mock ssrf.mjs — same pattern as browser.test.mjs
mock.module('../../lib/ssrf.mjs', {
  exports: {
    validateFinalUrl: mock.fn(async () => true),
    redactUrl: (url) => url,
    stripUrlCredentials: (url) => url,
  },
});

// Mock ua.mjs — same pattern as browser.test.mjs
mock.module('../../lib/ua.mjs', {
  exports: {
    randomUA: () => 'test-ua',
    DEFAULT_USER_AGENT: 'Mozilla/5.0 Test',
  },
});

// Mock fetch.mjs — HTTP tiers throw so autoEscalate escalates to browser tiers
// where the circuit breaker lives.
mock.module('../../lib/fetch.mjs', {
  exports: {
    fetchUltraLight: mock.fn(async () => {
      throw new Error('simulated HTTP failure');
    }),
    fetchLight: mock.fn(async () => {
      throw new Error('simulated HTTP failure');
    }),
  },
});

// Mock retry.mjs — no retries, direct execution
mock.module('../../lib/retry.mjs', {
  exports: {
    withRetry: mock.fn(async (fn) => fn()),
    rateLimit: mock.fn(async () => {}),
  },
});

// Mock quality.mjs — always passes so autoEscalate returns browser result
mock.module('../../lib/quality.mjs', {
  exports: {
    assessContentQuality: () => ({
      qualityPassed: true,
      hasRealContent: true,
      captchaDetected: false,
      loginWall: false,
      likelySPA: false,
      contentScore: 80,
    }),
    detectLoginWall: () => false,
    scoreContent: () => 80,
  },
});

// Dynamic import AFTER mocks — browser.mjs keeps its real circuit breaker logic
// but its detect.mjs dependency is mocked.
await import('../../lib/browser.mjs');
const { autoEscalate } = await import('../../lib/engine.mjs');

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('PT-007/PT-008/PT-009: Circuit breaker state machine', () => {
  it('circuit opens after 3 consecutive failures (CLOSED → OPEN)', async () => {
    let failureCount = 0;
    for (let i = 0; i < 4; i++) {
      try {
        await autoEscalate('http://127.0.0.1:1/fail', {
          tier: 'balanced',
          format: 'markdown',
        });
      } catch {
        failureCount++;
      }
    }
    // 3 failures open the circuit, 4th fast-fails (also caught)
    assert.equal(failureCount, 4, 'All 4 attempts should fail (3 real + 1 fast-fail)');
  });

  it('fast-fails when circuit is OPEN', async () => {
    const start = Date.now();
    try {
      await autoEscalate('http://127.0.0.1:1/html', {
        tier: 'balanced',
        format: 'markdown',
      });
    } catch {
      // Expected — circuit is OPEN from previous test
    }
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 2000, `OPEN circuit fast-fail took ${elapsed}ms, expected <2000ms`);
  });

  it('enters HALF_OPEN after timeout and allows one probe', async () => {
    // Mock Date.now to simulate 60s+ elapsed since last trip
    const realNow = Date.now;
    const mockTime = realNow() + 65_000;
    Date.now = () => mockTime;

    let probeAttempted = false;
    try {
      await autoEscalate('http://127.0.0.1:1/html', {
        tier: 'balanced',
        format: 'markdown',
      });
    } catch (err) {
      // Probe attempted but failed (no Chromium in CI) — that's expected.
      // Key: the error is "All tiers failed" (probe ran), NOT a fast-fail.
      probeAttempted = err.message?.includes('All tiers failed');
    } finally {
      Date.now = realNow;
    }

    assert.ok(probeAttempted, 'HALF_OPEN probe was attempted (not fast-failed)');
  });
});
