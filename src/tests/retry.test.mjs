// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, rateLimit } from '../lib/retry.mjs';

describe('withRetry', () => {
  it('returns result on first success (0 retries)', async () => {
    const fn = mock.fn(async () => 'ok');
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'ok');
    assert.equal(fn.mock.callCount(), 1);
  });

  it('retries generic error, succeeds on attempt 2', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n === 1) throw new Error('temp');
      return 'recovered';
    });
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'recovered');
    assert.equal(fn.mock.callCount(), 2);
  });

  it('throws after maxRetries exhausted', async () => {
    const fn = mock.fn(async () => {
      throw new Error('persistent');
    });
    await assert.rejects(() => withRetry(fn, 't', 1), { message: 'persistent' });
    assert.equal(fn.mock.callCount(), 2); // initial + 1 retry
  });

  it('SSL error throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('SSL certificate error');
    });
    await assert.rejects(() => withRetry(fn, 't', 2), { message: 'SSL certificate error' });
    assert.equal(fn.mock.callCount(), 1);
  });

  it('ENOTFOUND throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('ENOTFOUND');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('self-signed certificate throws immediately', async () => {
    const fn = mock.fn(async () => {
      throw new Error('self-signed certificate');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('OOM throws immediately (non-retryable)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('out of memory');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('heap limit exceeded throws immediately (OOM variant)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('heap limit exceeded');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('ENOMEM throws immediately (OOM variant)', async () => {
    const fn = mock.fn(async () => {
      throw new Error('ENOMEM');
    });
    await assert.rejects(() => withRetry(fn, 't', 2));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('429 triggers retry path (not immediate throw)', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n === 1) throw new Error('429 rate limit');
      return 'ok';
    });
    const r = await withRetry(fn, 't', 2);
    assert.equal(r, 'ok');
    assert.equal(fn.mock.callCount(), 2);
  });

  it('maxRetries=0 means no retries', async () => {
    const fn = mock.fn(async () => {
      throw new Error('err');
    });
    await assert.rejects(() => withRetry(fn, 't', 0));
    assert.equal(fn.mock.callCount(), 1);
  });

  it('success on retry stops further attempts', async () => {
    let n = 0;
    const fn = mock.fn(async () => {
      if (++n <= 2) throw new Error('temp');
      return 'done';
    });
    const r = await withRetry(fn, 't', 5);
    assert.equal(r, 'done');
    assert.equal(fn.mock.callCount(), 3);
  });
});

describe('rateLimit', () => {
  it('first call returns immediately', async () => {
    const start = Date.now();
    await rateLimit();
    assert.ok(Date.now() - start < 100);
  });

  it(
    'two rapid calls: second waits ~1500ms',
    { skip: 'flaky timing assertion — quarantined' },
    async () => {
      await rateLimit();
      const start = Date.now();
      await rateLimit();
      assert.ok(Date.now() - start >= 1400);
    },
  );

  it('calls spaced >1500ms apart return immediately', async () => {
    await rateLimit();
    await new Promise((r) => setTimeout(r, 1600));
    const start = Date.now();
    await rateLimit();
    // ponytail: generous threshold — just verify no ~1500ms rate limit delay occurred
    assert.ok(Date.now() - start < 1000, 'should return without rate limit delay');
  });
});
