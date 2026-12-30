// SPDX-License-Identifier: MIT
// Regression tests for PR-A: proxy/timeout forwarding + blocking-error rethrow
// in _runComplianceCheck / autoEscalate (tier-walk.mjs).
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let checkRobotsImpl = async () => ({ allowed: true });
const checkRobotsAndAiTxt = mock.fn(async (url, ua, opts) => checkRobotsImpl(url, ua, opts));

await mockLib('robots.mjs', { checkRobotsAndAiTxt });
await mockLib('strategy-advisor.mjs', {
  getStrategy: mock.fn(() => ({ startIdx: 0, delayMs: 0, tlsProfile: 'default' })),
  recordScrapeResult: mock.fn(() => {}),
  recordFetchOutcome: mock.fn(() => {}),
});
await mockLib('quality.mjs', {
  assessContentQuality: mock.fn(() => ({ score: 100, passed: true })),
});
await mockLib('captcha.mjs', { detectCaptcha: mock.fn(() => null) });
await mockLib('waf.mjs', { detectWaf: mock.fn(() => null) });
await mockLib('retry.mjs', {
  withRetry: mock.fn(async (fn) => fn()),
  createDomainRateLimiter: mock.fn(() => ({ throttle: async () => {}, release: () => {} })),
});
await mockLib('ssrf.mjs', {
  redactUrl: mock.fn((u) => u),
  redactUrlsInText: mock.fn((t) => t),
});
await mockLib('fetch.mjs', {
  fetchUltraLight: mock.fn(async () => '<html><body>ok</body></html>'),
  fetchLight: mock.fn(async () => '<html><body>ok</body></html>'),
});

const { autoEscalate } = await import('../lib/tier-walk.mjs');

describe(
  'tier-walk compliance check (PR-A)',
  { skip: !hasMockModule && 'mock.module unavailable' },
  () => {
    it('autoEscalate forwards { proxy, timeout } to checkRobotsAndAiTxt', async () => {
      checkRobotsImpl = async () => ({ allowed: true });
      checkRobotsAndAiTxt.mock.resetCalls();

      await autoEscalate(
        'https://example.com/page',
        { proxy: 'http://proxy:8080', timeout: 5000 },
        { checkRobots: true },
      ).catch(() => {}); // ultralight fetch returns HTML, _walkTiers may still proceed

      assert.equal(checkRobotsAndAiTxt.mock.callCount(), 1);
      const opts = checkRobotsAndAiTxt.mock.calls[0].arguments[2];
      assert.equal(opts.proxy, 'http://proxy:8080', 'proxy forwarded');
      assert.equal(opts.timeout, 5000, 'normalized timeout forwarded');
    });

    it('INVALID_PROXY_URL is rethrown by autoEscalate, not swallowed', async () => {
      const { PagehaulError, INVALID_PROXY_URL } = await import('../lib/errors.mjs');
      checkRobotsImpl = async () => {
        throw new PagehaulError(INVALID_PROXY_URL, 'proxy URL is unsafe');
      };
      checkRobotsAndAiTxt.mock.resetCalls();

      await assert.rejects(
        autoEscalate(
          'https://example.com/page',
          { proxy: 'http://bad.proxy' },
          { checkRobots: true },
        ),
        INVALID_PROXY_URL,
      );
    });

    it('WAF_BLOCKED is rethrown by autoEscalate, not swallowed', async () => {
      const { PagehaulError, WAF_BLOCKED } = await import('../lib/errors.mjs');
      checkRobotsImpl = async () => {
        throw new PagehaulError(WAF_BLOCKED, 'WAF challenge detected');
      };
      checkRobotsAndAiTxt.mock.resetCalls();

      await assert.rejects(
        autoEscalate('https://example.com/page', {}, { checkRobots: true }),
        WAF_BLOCKED,
      );
    });

    it('ROBOTS_BLOCKED is still rethrown by autoEscalate', async () => {
      const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');
      checkRobotsImpl = async () => {
        throw new PagehaulError(ROBOTS_BLOCKED, 'blocked by robots.txt');
      };
      checkRobotsAndAiTxt.mock.resetCalls();

      await assert.rejects(
        autoEscalate('https://example.com/page', {}, { checkRobots: true }),
        ROBOTS_BLOCKED,
      );
    });
  },
);
