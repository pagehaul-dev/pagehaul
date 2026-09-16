// SPDX-License-Identifier: MIT
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unlinkSync } from 'node:fs';

const {
  getDomainIntel,
  recordOutcome,
  clearDomainIntel,
  domainIntelSize,
  saveDomainIntel,
  loadDomainIntel,
} = await import('../lib/domain-intel.mjs');

describe('domain-intel', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('creates domain state on first record', () => {
    recordOutcome(
      'example.com',
      { type: 'unknown' },
      { tier: 'ultralight', success: true, latencyMs: 100 },
    );
    assert.equal(domainIntelSize(), 1);
    const state = getDomainIntel('example.com');
    assert.ok(state);
    assert.equal(state.domain, 'example.com');
    assert.equal(state.outcomes.length, 1);
  });

  it('builds working tier after 3 consecutive wins', () => {
    const domain = 'spa-test.com';
    for (let i = 0; i < 3; i++) {
      recordOutcome(
        domain,
        { type: 'unknown' },
        { tier: 'balanced', success: true, latencyMs: 500 },
      );
    }
    assert.equal(getDomainIntel(domain).workingTier, 'balanced');
  });

  it('resets backoff on success', () => {
    const domain = 'recover.com';
    recordOutcome(domain, { type: 'timeout' }, { tier: 'light', success: false, latencyMs: 5000 });
    recordOutcome(domain, { type: 'timeout' }, { tier: 'light', success: false, latencyMs: 5000 });
    assert.equal(getDomainIntel(domain).backoffExponent, 2);
    recordOutcome(domain, { type: 'unknown' }, { tier: 'light', success: true, latencyMs: 200 });
    assert.equal(getDomainIntel(domain).backoffExponent, 0);
  });

  it('does not penalize when penalize=false', () => {
    const domain = 'memory-pressured.com';
    recordOutcome(
      domain,
      { type: 'memory-pressure-skip' },
      { tier: 'balanced', success: false, latencyMs: 0, penalize: false },
    );
    assert.equal(getDomainIntel(domain).backoffExponent, 0);
    assert.equal(getDomainIntel(domain).failureTypes.size, 0);
  });

  it('records failure types in histogram', () => {
    const domain = 'failing.com';
    recordOutcome(domain, { type: 'waf-block' }, { tier: 'light', success: false, latencyMs: 100 });
    recordOutcome(domain, { type: 'waf-block' }, { tier: 'light', success: false, latencyMs: 100 });
    recordOutcome(domain, { type: 'timeout' }, { tier: 'light', success: false, latencyMs: 100 });
    const state = getDomainIntel(domain);
    assert.equal(state.failureTypes.get('waf-block'), 2);
    assert.equal(state.failureTypes.get('timeout'), 1);
  });

  it('round-trips through save/load', () => {
    const tmpPath = join(tmpdir(), `domain-intel-test-${Date.now()}.json`);
    try {
      // why: workingTier requires 3 consecutive wins — 2 records would save
      // the entry (outcomes.length > 1) but restore workingTier as null.
      for (let i = 0; i < 3; i++) {
        recordOutcome(
          'persist.com',
          { type: 'unknown' },
          { tier: 'balanced', success: true, latencyMs: 300 },
        );
      }
      saveDomainIntel(tmpPath);
      clearDomainIntel();
      assert.equal(domainIntelSize(), 0);
      loadDomainIntel(tmpPath);
      assert.equal(domainIntelSize(), 1);
      const state = getDomainIntel('persist.com');
      assert.equal(state.workingTier, 'balanced');
    } finally {
      try {
        unlinkSync(tmpPath);
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('evicts oldest domains past MAX_DOMAINS via LRU', () => {
    // why: _touchLru must run on every record — without it _lru stays empty
    // and _evictIfNeeded spins forever once the store exceeds 5,000 entries.
    const N = 5001;
    for (let i = 0; i < N; i++) {
      recordOutcome(
        `d${i}.example.com`,
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
    }
    assert.ok(domainIntelSize() <= 5000);
    assert.equal(getDomainIntel('d0.example.com'), undefined);
    assert.ok(getDomainIntel(`d${N - 1}.example.com`));
  });

  it('stores httpStatus from either signal shape', () => {
    // why: failure-classifier.mjs emits `{ type, status }` while this store's
    // contract documents `{ type, httpStatus }` — both must land in the
    // outcome's httpStatus field or Task 3 loses the status code.
    recordOutcome(
      'shape-a.com',
      { type: 'rate-limit', status: 429 },
      { tier: 'light', success: false, latencyMs: 100 },
    );
    assert.equal(getDomainIntel('shape-a.com').outcomes[0].httpStatus, 429);
    recordOutcome(
      'shape-b.com',
      { type: 'server-error', httpStatus: 503 },
      { tier: 'light', success: false, latencyMs: 100 },
    );
    assert.equal(getDomainIntel('shape-b.com').outcomes[0].httpStatus, 503);
  });

  it('caps outcomes at the ring buffer size', () => {
    // why: unbounded outcomes per domain would grow memory without limit;
    // the store keeps only the 10 most recent.
    for (let i = 0; i < 15; i++) {
      recordOutcome(
        'ring.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 10 },
      );
    }
    assert.equal(getDomainIntel('ring.com').outcomes.length, 10);
  });

  it('skips cold entries on save', () => {
    const tmpPath = join(tmpdir(), `domain-intel-cold-${Date.now()}.json`);
    try {
      recordOutcome(
        'cold.com',
        { type: 'unknown' },
        { tier: 'light', success: true, latencyMs: 100 },
      );
      saveDomainIntel(tmpPath);
      clearDomainIntel();
      loadDomainIntel(tmpPath);
      assert.ok(domainIntelSize() <= 1);
    } finally {
      try {
        unlinkSync(tmpPath);
      } catch {
        /* best-effort cleanup */
      }
    }
  });
});
