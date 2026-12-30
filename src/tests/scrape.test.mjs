// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
import { PagehaulError, SSRF_BLOCKED } from '../lib/errors.mjs';

// why: mock leaf modules BEFORE importing scrape.mjs — keeps real autoEscalate
// escalation path while avoiding real DNS/fetch calls.
const validateUrl = mock.fn(async () => true);
const redactUrl = mock.fn((url) => url);

let scrapeUrl;
// Module-scope mocks used both inside the mock block and by the proxy-privacy
// describe block below — they must outlive the `if (hasMockModule)` block.
// Node's mock.fn has no mockReturnValueOnce, so per-test return behavior is
// driven by these flags, read inside the mock implementation at call time.
let proxyShouldFail = false;
let robotsCheckResult = { allowed: true };
const assertProxyUrlSafe = mock.fn(async () => {
  if (proxyShouldFail) {
    throw new PagehaulError(SSRF_BLOCKED, 'SSRF blocked proxy: http://unsafe.proxy');
  }
});
const checkRobotsAndAiTxt = mock.fn(async () => robotsCheckResult);

if (hasMockModule) {
  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    isBlocked: mock.fn(() => false),
    validateUrl,
    assertUrlSafe: mock.fn(async () => true),
    validateFinalUrl: mock.fn(async () => true),
    validateRedirectUrl: mock.fn(async () => true),
    clearDnsCache: mock.fn(() => {}),
    dnsGetAddresses: mock.fn(() => null),
    redactUrl,
    stripUrlCredentials: mock.fn((u) => u),
    validatePath: mock.fn((p) => p),
    ssrfBlockedError: mock.fn(() => 'SSRF blocked'),
    validateHeader: mock.fn(() => true),
    assertProxyUrlSafe,
  });
  await mockLib('fetch.mjs', {
    fetchUltraLight: mock.fn(async () => {
      throw new Error('network down');
    }),
    fetchLight: mock.fn(async () => {
      throw new Error('network down');
    }),
  });
  await mockLib('browser.mjs', {
    launchBrowser: mock.fn(async () => {
      throw new Error('no browser');
    }),
  });
  await mockLib('retry.mjs', {
    withRetry: mock.fn(async (fn) => fn()),
    createDomainRateLimiter: mock.fn(() => ({ throttle: async () => {}, release: () => {} })),
  });
  await mockLib('robots.mjs', {
    checkRobotsAndAiTxt,
  });
  await mockLib('format.mjs', {
    formatOutput: mock.fn(async (html) => html),
  });
  await mockLib('waf.mjs', {
    detectWaf: mock.fn(() => null),
  });
  const mod = await import('../lib/scrape.mjs');
  scrapeUrl = mod.scrapeUrl;
}

describe(
  'scheme-less URL normalization',
  { skip: !hasMockModule && 'mock.module unavailable' },
  () => {
    it('prepends http:// to bare hostnames before URL() construction', async () => {
      // Before fix: new URL('httpbin.org/html') threw TypeError('Invalid URL').
      // After fix: url is normalized first — validateUrl receives the full URL.
      validateUrl.mock.resetCalls();
      const err = await scrapeUrl('httpbin.org/html', 'ultralight', 'html').catch((e) => e);
      assert.equal(validateUrl.mock.calls[0].arguments[0], 'http://httpbin.org/html');
      assert.equal(err.message, 'network down');
    });

    it('does not double-prepend when url already has a scheme', async () => {
      validateUrl.mock.resetCalls();
      await scrapeUrl('https://example.com/page', 'ultralight', 'html').catch(() => {});
      assert.equal(validateUrl.mock.calls[0].arguments[0], 'https://example.com/page');
    });

    it('bare hostname survives full auto escalation', async () => {
      const err = await scrapeUrl('httpbin.org/html', 'auto', 'html').catch((e) => e);
      assert.equal(err.code, 'TIER_EXCEEDED');
      assert.notEqual(err.name, 'TypeError');
    });
  },
);

describe(
  'proxy privacy: assertProxyUrlSafe before checkRobotsAndAiTxt',
  { skip: !hasMockModule && 'mock.module unavailable' },
  () => {
    it('unsafe proxy throws SSRF_BLOCKED before any robots/ai.txt fetch (0 outbound calls)', async () => {
      proxyShouldFail = true;
      robotsCheckResult = { allowed: true };
      checkRobotsAndAiTxt.mock.resetCalls();
      assertProxyUrlSafe.mock.resetCalls();

      const err = await scrapeUrl('https://example.com/page', 'ultralight', 'html', {
        proxy: 'http://unsafe.proxy',
        checkRobots: true,
      }).catch((e) => e);

      assert.equal(err.code, SSRF_BLOCKED);
      assert.equal(
        checkRobotsAndAiTxt.mock.callCount(),
        0,
        'no robots/ai.txt fetch when proxy is unsafe',
      );
      proxyShouldFail = false;
    });

    it('valid proxy + normalized timeout forwarded to checkRobotsAndAiTxt', async () => {
      proxyShouldFail = false;
      robotsCheckResult = { allowed: true };
      checkRobotsAndAiTxt.mock.resetCalls();
      assertProxyUrlSafe.mock.resetCalls();

      await scrapeUrl('https://example.com/page', 'ultralight', 'html', {
        proxy: 'http://safe.proxy:8080',
        timeout: 5000,
        checkRobots: true,
      }).catch(() => {}); // fetch is mocked to throw 'network down'

      assert.equal(assertProxyUrlSafe.mock.callCount(), 1, 'assertProxyUrlSafe called once');
      assert.equal(checkRobotsAndAiTxt.mock.callCount(), 1, 'checkRobotsAndAiTxt called once');
      const opts = checkRobotsAndAiTxt.mock.calls[0].arguments[2];
      assert.equal(opts.proxy, 'http://safe.proxy:8080', 'proxy forwarded');
      assert.equal(opts.timeout, 5000, 'normalized timeout forwarded');
    });

    it('no proxy: assertProxyUrlSafe still called (no-op), checkRobotsAndAiTxt gets no proxy', async () => {
      // Bypass any ambient HTTP_PROXY env so getEnvProxy returns null (no proxy configured).
      const savedNoProxy = process.env.NO_PROXY;
      process.env.NO_PROXY = '*';
      try {
        proxyShouldFail = false;
        robotsCheckResult = { allowed: true };
        checkRobotsAndAiTxt.mock.resetCalls();
        assertProxyUrlSafe.mock.resetCalls();

        await scrapeUrl('https://example.com/page', 'ultralight', 'html', {
          checkRobots: true,
        }).catch(() => {});

        assert.equal(
          assertProxyUrlSafe.mock.callCount(),
          1,
          'assertProxyUrlSafe called even with no proxy',
        );
        assert.equal(checkRobotsAndAiTxt.mock.callCount(), 1, 'checkRobotsAndAiTxt called once');
        const opts = checkRobotsAndAiTxt.mock.calls[0].arguments[2];
        assert.equal(opts.proxy, null, 'no proxy forwarded when none configured');
      } finally {
        process.env.NO_PROXY = savedNoProxy;
      }
    });
  },
);
