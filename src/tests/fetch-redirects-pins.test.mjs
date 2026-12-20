// SPDX-License-Identifier: MIT
// ─── fetch-redirects pins — INC-15 (Protocol & Reliability) ─────────────────
// Pins followRedirects behaviour:
//   * 304 Not Modified is returned as-is, never followed as a redirect
//   * a malformed Location header throws FETCH_FAILED, never a raw TypeError
// Mock-free: followRedirects takes a fetchFn, so we drive it with in-memory
// responses — no network, no DNS.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { followRedirects } from '../lib/fetch-redirects.mjs';
import { FETCH_FAILED } from '../lib/errors.mjs';

function makeResponse(status, location = undefined) {
  const headers = new Map();
  if (location !== undefined) headers.set('location', location);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => headers.get(k) },
    body: { cancel: () => {} },
    url: 'https://example.com/',
  };
}

describe('fetch-redirects pins — INC-15', () => {
  // RED on current code: 300 <= 304 < 400 is treated as a redirect → the Location
  // is followed instead of returning the 304 as-is.
  it('returns 304 response as-is (not followed as a redirect)', async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      return makeResponse(304, 'https://example.com/other');
    };
    const res = await followRedirects('https://example.com/', fetchFn);
    assert.equal(res.status, 304);
    assert.equal(calls, 1, 'fetchFn must be called exactly once — 304 not followed');
  });

  // RED on current code: `new URL(location, currentUrl)` throws a raw TypeError on
  // a malformed Location instead of a coded PagehaulError.
  it('malformed Location throws FETCH_FAILED, not raw TypeError', async () => {
    const fetchFn = async () => makeResponse(302, 'http://[::1');
    await assert.rejects(
      () => followRedirects('https://example.com/', fetchFn),
      (err) => err.code === FETCH_FAILED && err.message.includes('Invalid redirect Location'),
      'expected FETCH_FAILED with Invalid redirect Location',
    );
  });
});
