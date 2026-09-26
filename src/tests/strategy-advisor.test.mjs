// SPDX-License-Identifier: MIT
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const { getStrategy, recordScrapeResult, recordFetchOutcome } =
  await import('../lib/strategy-advisor.mjs');
const { clearDomainIntel } = await import('../lib/domain-intel.mjs');

describe('strategy-advisor', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('returns cold start for unknown domain with random profile', () => {
    const s = getStrategy('https://unknown.example.com');
    assert.equal(s.startTierIdx, 0);
    assert.equal(s.delayMs, 0);
    assert.ok(
      typeof s.profile === 'string' && s.profile.length > 0,
      'cold start should have a profile',
    );
    assert.ok(s.reasoning.includes('cold start'));
  });

  it('returns cold start for malformed URL', () => {
    const s = getStrategy('not-a-url');
    assert.equal(s.startTierIdx, 0);
    assert.ok(s.reasoning.includes('malformed'));
  });

  it('skips to working tier after 3 wins', () => {
    const url = 'https://known.example.com';
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(url, { tier: 'balanced', success: true, latencyMs: 500 });
    }
    const s = getStrategy(url);
    assert.equal(s.startTierIdx, 2);
    assert.ok(s.reasoning.includes('balanced'));
  });

  it('clamps to maxTierIdx', () => {
    const url = 'https://clamped.example.com';
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(url, { tier: 'balanced', success: true, latencyMs: 500 });
    }
    const s = getStrategy(url, { maxTierIdx: 1 });
    assert.equal(s.startTierIdx, 1);
  });

  it('degrades to HTTP when memory-pressure blocks browser', () => {
    const url = 'https://browser-needed.example.com';
    for (let i = 0; i < 3; i++) {
      recordScrapeResult(url, { tier: 'balanced', success: true, latencyMs: 500 });
    }
    const s = getStrategy(url, { canAdmitBrowser: () => false });
    assert.equal(s.startTierIdx, 1);
    assert.ok(s.reasoning.includes('memory pressure'));
  });

  it('recordFetchOutcome classifies and records', () => {
    const url = 'https://fail.example.com';
    const err = new Error('403 forbidden');
    err.code = 'WAF_BLOCKED';
    const signal = recordFetchOutcome(err, { url, tier: 'light' }, { latencyMs: 100 });
    assert.equal(signal.type, 'waf-block');
    assert.equal(signal.retryable, false);
  });
});
