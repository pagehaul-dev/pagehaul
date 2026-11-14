// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// why: mock leaf modules BEFORE importing scrape.mjs — keeps real tier-decision.mjs
// for real autoEscalate escalation path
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
    validateUrl,
    redactUrl,
    validateFinalUrl: mock.fn(async () => true),
    validateRedirectUrl: mock.fn(async () => true),
    ssrfBlockedError: mock.fn(() => 'SSRF blocked'),
    stripUrlCredentials: mock.fn((u) => u),
    dnsGetAddresses: mock.fn(() => null),
  });
  // Derived surfaces throughout. These five were hand-written and each named
  // only the exports this file calls, so every OTHER export resolved to
  // undefined — and scrape.mjs imports several, which is a load-time
  // SyntaxError. The file could not start on any Node.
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
  await mockLib('format.mjs', { formatOutput: mock.fn(async (html) => html) });
  await mockLib('waf.mjs', { detectWaf: mock.fn(() => null) });
  const mod = await import('../lib/scrape.mjs');
  scrapeUrl = mod.scrapeUrl;
}

describe('CLI offline pipeline', { skip: !hasMockModule && 'mock.module unavailable' }, () => {
  it('autoEscalate throws TIER_EXCEEDED when all tiers fail', async () => {
    const err = await scrapeUrl('https://example.com', 'auto', 'html').catch((e) => e);
    assert.equal(err.code, 'TIER_EXCEEDED');
    assert.ok(err.message.includes('All tiers failed'));
  });

  it('error message includes redacted URL', async () => {
    const err = await scrapeUrl('https://example.com/page', 'auto', 'html').catch((e) => e);
    assert.ok(err.message.includes('https://example.com/page'));
  });

  it('single non-auto tier throws raw fetch error (not TIER_EXCEEDED)', async () => {
    const err = await scrapeUrl('https://example.com', 'ultralight', 'html').catch((e) => e);
    assert.notEqual(err.code, 'TIER_EXCEEDED');
    assert.equal(err.message, 'network down');
  });

  it('multiple calls dont leak unhandled rejections', async () => {
    const results = await Promise.allSettled([
      scrapeUrl('https://a.com', 'auto', 'html'),
      scrapeUrl('https://b.com', 'auto', 'html'),
      scrapeUrl('https://c.com', 'auto', 'html'),
    ]);
    for (const r of results) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason.code, 'TIER_EXCEEDED');
    }
  });
});
