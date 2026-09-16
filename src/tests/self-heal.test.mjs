// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const selfHeal = await import('../lib/self-heal.mjs');

describe('self-heal facade', () => {
  it('exports all expected functions', () => {
    const expected = [
      'classifyError',
      'classifyContent',
      'suggestForFailure',
      'getDomainIntel',
      'clearDomainIntel',
      'domainIntelSize',
      'saveDomainIntel',
      'loadDomainIntel',
      'getStrategy',
      'recordScrapeResult',
      'recordFetchOutcome',
    ];
    for (const fn of expected) {
      assert.equal(typeof selfHeal[fn], 'function', `missing export: ${fn}`);
    }
  });

  it('classifyError works through facade', () => {
    const err = new Error('test');
    err.code = 'TIMEOUT_ERROR';
    const result = selfHeal.classifyError(err);
    assert.equal(result.type, 'timeout');
  });

  it('getStrategy works through facade', () => {
    const result = selfHeal.getStrategy('https://example.com');
    assert.equal(result.startTierIdx, 0);
  });
});
