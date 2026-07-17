// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDomainRateLimiter } from '../lib/retry.mjs';

describe('createDomainRateLimiter', () => {
  it('returns throttle and release functions', () => {
    const limiter = createDomainRateLimiter();
    assert.equal(typeof limiter.throttle, 'function');
    assert.equal(typeof limiter.release, 'function');
  });

  it('throttle resolves immediately for first request to a domain', async () => {
    const limiter = createDomainRateLimiter({ sameDomainDelay: 5000 });
    await limiter.throttle('https://example.com/page');
    limiter.release();
  });

  it('enforces delay between consecutive requests to same domain', async () => {
    const limiter = createDomainRateLimiter({ sameDomainDelay: 150, diffDomainDelay: 0 });
    await limiter.throttle('https://example.com/a');
    limiter.release();

    const p = limiter.throttle('https://example.com/b');
    // The throttle should NOT resolve instantly — it must wait for the delay
    let resolved = false;
    p.then(() => {
      resolved = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(resolved, false, 'Same-domain request should be throttled');
    await p;
    limiter.release();
  });

  it('allows different domains without same-domain delay', async () => {
    const limiter = createDomainRateLimiter({ sameDomainDelay: 5000, diffDomainDelay: 0 });
    await limiter.throttle('https://example.com/page');
    limiter.release();

    // Different domain should resolve immediately (diffDomainDelay=0)
    await limiter.throttle('https://other.com/page');
    limiter.release();
  });

  it('respects maxConcurrent limit', async () => {
    const limiter = createDomainRateLimiter({
      sameDomainDelay: 0,
      diffDomainDelay: 0,
      maxConcurrent: 2,
    });

    await limiter.throttle('https://a.com/1');
    await limiter.throttle('https://b.com/1');

    // Third should block
    let blocked = true;
    const waitPromise = limiter.throttle('https://c.com/1').then(() => {
      blocked = false;
    });

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(blocked, true, 'Third request should be blocked at maxConcurrent=2');

    limiter.release();
    await waitPromise;
    assert.equal(blocked, false, 'Third request should proceed after release');
    limiter.release();
    limiter.release();
  });
});
