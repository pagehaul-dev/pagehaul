// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// why: mock leaf modules BEFORE importing scrape.mjs — keeps real autoEscalate
// escalation path while avoiding real DNS/fetch calls.
const validateUrl = mock.fn(async () => true);
const redactUrl = mock.fn((url) => url);

let scrapeUrl;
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
