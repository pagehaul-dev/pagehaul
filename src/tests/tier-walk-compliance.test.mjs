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
  getStrategy: mock.fn(() => ({ startTierIdx: 0, delayMs: 0, profile: 'default' })),
  recordScrapeResult: mock.fn(() => {}),
  recordFetchOutcome: mock.fn(() => {}),
});
await mockLib('quality.mjs', {
  assessContentQuality: mock.fn(() => ({
    score: 100,
    passed: true,
    qualityPassed: true,
    contentScore: 100,
    captchaDetected: false,
    likelySPA: false,
    loginWall: false,
  })),
});
await mockLib('captcha.mjs', { detectCaptcha: mock.fn(() => ({ detected: false })) });
await mockLib('waf.mjs', { detectWaf: mock.fn(() => null) });
await mockLib('retry.mjs', {
  withRetry: mock.fn(async (fn) => fn()),
  createDomainRateLimiter: mock.fn(() => ({ throttle: async () => {}, release: () => {} })),
});
await mockLib('ssrf.mjs', {
  redactUrl: mock.fn((u) => u),
  redactUrlsInText: mock.fn((t) => t),
});
const fetchSurface = await mockLib('fetch.mjs', {
  fetchUltraLight: mock.fn(async () => '<html><body>ok</body></html>'),
  fetchLight: mock.fn(async () => '<html><body>ok</body></html>'),
});
const { fetchUltraLight, fetchLight } = fetchSurface;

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

    // expectTerminalRethrow: compliance passes, the ultralight fetch throws a
    // terminal error, autoEscalate rethrows it with the same code and never
    // escalates to the light tier.
    async function expectTerminalRethrow(impl, code) {
      checkRobotsImpl = async () => ({ allowed: true });
      checkRobotsAndAiTxt.mock.resetCalls();
      fetchUltraLight.mock.resetCalls();
      fetchLight.mock.resetCalls();
      fetchUltraLight.mock.mockImplementation(impl);

      let caught;
      try {
        await autoEscalate('https://example.com/page', {}, { checkRobots: true });
        throw new Error('did not reject');
      } catch (e) {
        caught = e;
      }
      assert.equal(caught.code, code, `${code} rethrown, not masked as TIER_EXCEEDED`);
      assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight tried once');
      assert.equal(fetchLight.mock.callCount(), 0, 'no escalation to light');
    }

    it('SSRF_BLOCKED thrown by ultralight fetch is rethrown, walk aborted', async () => {
      const { PagehaulError, SSRF_BLOCKED } = await import('../lib/errors.mjs');
      await expectTerminalRethrow(async () => {
        throw new PagehaulError(SSRF_BLOCKED, 'blocked by SSRF policy');
      }, SSRF_BLOCKED);
    });

    it('INVALID_PROXY_URL thrown by ultralight fetch is rethrown, walk aborted', async () => {
      const { PagehaulError, INVALID_PROXY_URL } = await import('../lib/errors.mjs');
      await expectTerminalRethrow(async () => {
        throw new PagehaulError(INVALID_PROXY_URL, 'proxy URL is unsafe');
      }, INVALID_PROXY_URL);
    });

    it('ROBOTS_BLOCKED thrown by ultralight fetch is rethrown, walk aborted', async () => {
      const { PagehaulError, ROBOTS_BLOCKED } = await import('../lib/errors.mjs');
      await expectTerminalRethrow(async () => {
        throw new PagehaulError(ROBOTS_BLOCKED, 'blocked by robots.txt');
      }, ROBOTS_BLOCKED);
    });

    it('AbortError with aborted caller signal is rethrown, walk aborted', async () => {
      checkRobotsImpl = async () => ({ allowed: true });
      checkRobotsAndAiTxt.mock.resetCalls();
      fetchUltraLight.mock.resetCalls();
      fetchLight.mock.resetCalls();
      const abort = new Error('aborted');
      abort.name = 'AbortError';
      const fetchOpts = { signal: { aborted: true } };
      fetchUltraLight.mock.mockImplementation(async () => {
        throw abort;
      });

      let caught;
      try {
        await autoEscalate('https://example.com/page', fetchOpts, { checkRobots: true });
        throw new Error('did not reject');
      } catch (e) {
        caught = e;
      }
      assert.equal(caught.name, 'AbortError', 'AbortError rethrown when caller signal is aborted');
      assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight tried once');
      assert.equal(fetchLight.mock.callCount(), 0, 'no escalation to light');
    });

    it('AbortError without aborted caller signal escalates to light', async () => {
      checkRobotsImpl = async () => ({ allowed: true });
      checkRobotsAndAiTxt.mock.resetCalls();
      fetchUltraLight.mock.resetCalls();
      fetchLight.mock.resetCalls();
      const abort = new Error('aborted');
      abort.name = 'AbortError';
      const fetchOpts = { signal: { aborted: false } };
      fetchUltraLight.mock.mockImplementation(async () => {
        throw abort;
      });

      const result = await autoEscalate('https://example.com/page', fetchOpts, {
        checkRobots: true,
      });
      assert.equal(
        result,
        '<html><body>ok</body></html>',
        'AbortError escalates to light when caller signal not aborted',
      );
      assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight tried once');
      assert.equal(fetchLight.mock.callCount(), 1, 'escalated to light');
    });

    it('WAF_BLOCKED thrown by ultralight fetch escalates to light instead of rethrowing', async () => {
      const { PagehaulError, WAF_BLOCKED } = await import('../lib/errors.mjs');
      checkRobotsImpl = async () => ({ allowed: true });
      checkRobotsAndAiTxt.mock.resetCalls();
      fetchUltraLight.mock.resetCalls();
      fetchLight.mock.resetCalls();
      fetchUltraLight.mock.mockImplementation(async () => {
        throw new PagehaulError(WAF_BLOCKED, 'WAF challenge detected');
      });
      const result = await autoEscalate('https://example.com/page', {}, { checkRobots: true });
      assert.equal(
        result,
        '<html><body>ok</body></html>',
        'WAF_BLOCKED escalates and light tier produced content',
      );
      assert.equal(fetchUltraLight.mock.callCount(), 1, 'ultralight tried once');
      assert.equal(fetchLight.mock.callCount(), 1, 'escalated to light');
    });
  },
);
