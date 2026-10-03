// SPDX-License-Identifier: MIT
// ─── fetchRaw Entry-URL SSRF Gate ─────────────────────────────────────────────
// WHY: followRedirects validates every redirect hop AFTER the first, so the entry
// URL was the one request fetchRaw made without a check. All three current callers
// (robots.mjs x2, cli-handlers.mjs x1) happen to pre-validate, so deleting the
// gate in fetchRaw changes no existing test's outcome — which is exactly why it
// needs its own pin. A security gate with no test that can fail is a comment.
//
// Mock-free (deliberately so, not because mock.module is unavailable — it IS
// available under the sanctioned runner): 127.0.0.1 is
// blocked by isBlocked() with no DNS lookup and no socket, so both branches
// below run with no network at all.

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { fetchRaw } = await import('../lib/fetch.mjs');

const originalFetch = globalThis.fetch;
let fetchCalls;

/** A transport that must never be reached, and records if it is. */
function countingFetch() {
  fetchCalls++;
  return Promise.reject(new Error('transport reached — the SSRF gate did not block'));
}

beforeEach(() => {
  fetchCalls = 0;
  globalThis.fetch = countingFetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.PAGEHAUL_SSRF_BYPASS;
});

describe('fetchRaw blocks an SSRF entry URL before opening a transport', () => {
  it('throws SSRF_BLOCKED for a loopback entry URL', async () => {
    await assert.rejects(
      fetchRaw('http://127.0.0.1:9/robots.txt'),
      (err) => {
        assert.equal(err.code, 'SSRF_BLOCKED', `expected SSRF_BLOCKED, got ${err.code}`);
        return true;
      },
      'fetchRaw fetched a loopback URL — the entry-URL gate is missing',
    );
    assert.equal(fetchCalls, 0, 'the transport was opened despite the block');
  });

  it('the block comes from the gate, not from something downstream', async () => {
    // Control. Same URL, same code path — the ONLY difference is that the SSRF
    // bypass is on, so the gate admits it and the request reaches the transport.
    // Without this, the test above would still pass if fetchRaw threw for an
    // unrelated reason (a coded FETCH_FAILED wrapper, a thrown string).
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    process.env.NODE_ENV = 'test';
    await assert.rejects(fetchRaw('http://127.0.0.1:9/robots.txt'));
    assert.equal(
      fetchCalls,
      1,
      'with the gate bypassed the request never reached the transport — the test above ' +
        'was not proving what it claims',
    );
  });

  it('redacts the blocked URL in the error message', async () => {
    // The error goes to a terminal. A blocked URL is exactly the shape that
    // carries credentials in its userinfo, so the message must not echo it raw.
    const secretUrl = 'http://user:hunter2@127.0.0.1:9/robots.txt';
    await assert.rejects(fetchRaw(secretUrl), (err) => {
      assert.equal(err.code, 'SSRF_BLOCKED');
      assert.ok(
        !err.message.includes('hunter2'),
        `the blocked URL's credentials reached the error message: ${err.message}`,
      );
      return true;
    });
  });
});
