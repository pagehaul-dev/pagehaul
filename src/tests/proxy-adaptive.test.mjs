// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRotator, redactProxy } from '../lib/proxy.mjs';
import { PagehaulError, PROXY_UNKNOWN_STRATEGY } from '../lib/errors.mjs';

const PROXIES = ['http://p1.example:8080', 'http://p2.example:8080', 'http://p3.example:8080'];

describe('createRotator — adaptive strategy', () => {
  it('creates an adaptive rotator without error', () => {
    const r = createRotator(PROXIES, { strategy: 'adaptive' });
    assert.equal(r.strategy, 'adaptive');
    assert.equal(r.count, 3);
  });

  it('round-robins before all proxies have a timing sample', () => {
    const r = createRotator(PROXIES, { strategy: 'adaptive' });
    assert.equal(r.next(), PROXIES[0]);
    assert.equal(r.next(), PROXIES[1]);
    assert.equal(r.next(), PROXIES[2]);
    assert.equal(r.next(), PROXIES[0]); // wraps
  });

  // why `redactProxy(PROXIES[i])` and not `PROXIES[i]`: getStats() keys by the REDACTED
  // url, not the raw one. These two tests previously passed only because redactProxy
  // returned credential-free urls UNCHANGED — a raw key and a redacted key were then the
  // same string. When redactProxy was fixed to strip query/fragment on every path it began
  // normalising through `new URL`, so `http://p1.example:8080` became
  // `http://p1.example:8080/` and the raw lookup returned undefined. The redaction is the
  // correct behaviour (a stats map keyed by raw proxy urls would print credentials); the
  // raw-key lookup was the latent defect.
  it('recordTiming seeds EMA with first sample', () => {
    const r = createRotator(PROXIES, { strategy: 'adaptive' });
    r.recordTiming(PROXIES[0], 100);
    assert.equal(r.getStats()[redactProxy(PROXIES[0])], 100);
  });

  it('recordTiming applies α=0.3 EMA after the first sample', () => {
    const r = createRotator(PROXIES, { strategy: 'adaptive' });
    r.recordTiming(PROXIES[0], 100); // seed = 100
    r.recordTiming(PROXIES[0], 200); // 0.3*200 + 0.7*100 = 130
    assert.equal(r.getStats()[redactProxy(PROXIES[0])], 130);
  });

  it('prefers the fastest proxy once all proxies have a sample', () => {
    const r = createRotator(PROXIES, { strategy: 'adaptive' });
    // give every proxy a sample; p1 fastest
    r.recordTiming(PROXIES[0], 50);
    r.recordTiming(PROXIES[1], 300);
    r.recordTiming(PROXIES[2], 200);
    // every subsequent pick should be the fastest proxy
    assert.equal(r.next(), PROXIES[0]);
    assert.equal(r.next(), PROXIES[0]);
  });
});

describe('createRotator — strategy handling', () => {
  it('throws on unknown strategy', () => {
    assert.throws(
      () => createRotator(PROXIES, { strategy: 'bogus' }),
      (err) => {
        assert.ok(err instanceof PagehaulError);
        assert.equal(err.code, PROXY_UNKNOWN_STRATEGY);
        return true;
      },
    );
  });

  it('returns a null rotator for empty proxy list', () => {
    const r = createRotator([], { strategy: 'adaptive' });
    assert.equal(r.next(), null);
    assert.equal(r.count, 0);
  });

  it('round-robin is the default baseline', () => {
    const r = createRotator(PROXIES);
    assert.equal(r.strategy, 'round-robin');
    assert.equal(r.next(), PROXIES[0]);
    assert.equal(r.next(), PROXIES[1]);
    assert.equal(r.next(), PROXIES[2]);
    assert.equal(r.next(), PROXIES[0]);
  });
});
