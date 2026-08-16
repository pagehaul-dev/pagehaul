// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';

// why: mock leaf modules BEFORE importing scrape.mjs — keeps real engine.mjs
// for real autoEscalate escalation path
const validateUrl = mock.fn(async () => true);
const redactUrl = mock.fn((url) => url);

let scrapeUrl;
if (hasMockModule) {
  mock.module('../lib/ssrf.mjs', {
    exports: {
      validateUrl,
      redactUrl,
      validateFinalUrl: mock.fn(async () => true),
      validateRedirectUrl: mock.fn(async () => true),
      ssrfBlockedError: mock.fn(() => 'SSRF blocked'),
      stripUrlCredentials: mock.fn((u) => u),
      dnsGetAddresses: mock.fn(() => null),
    },
  });
  mock.module('../lib/fetch.mjs', {
    exports: {
      fetchUltraLight: mock.fn(async () => {
        throw new Error('network down');
      }),
      fetchLight: mock.fn(async () => {
        throw new Error('network down');
      }),
    },
  });
  mock.module('../lib/browser.mjs', {
    exports: {
      scrapeBalanced: mock.fn(async () => {
        throw new Error('no browser');
      }),
      scrapeHeavy: mock.fn(async () => {
        throw new Error('no browser');
      }),
    },
  });
  mock.module('../lib/retry.mjs', {
    exports: {
      withRetry: mock.fn(async (fn) => fn()),
      createDomainRateLimiter: mock.fn(() => ({ throttle: async () => {}, release: () => {} })),
    },
  });
  mock.module('../lib/format.mjs', {
    exports: { formatOutput: mock.fn(async (html) => html) },
  });
  mock.module('../lib/waf.mjs', {
    exports: { detectWaf: mock.fn(() => null) },
  });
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
