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

  // RED on current code: `response.body?.cancel?.()` is neither awaited nor caught,
  // so an async-rejecting cancel() crashes Node with an unhandled rejection instead
  // of being absorbed.
  it('absorbs an async-rejecting body.cancel() (no unhandled rejection)', async () => {
    let unhandled = null;
    const onRejection = (err) => {
      unhandled = err;
    };
    process.on('unhandledRejection', onRejection);
    try {
      let hop = 0;
      const fetchFn = async () => {
        hop++;
        const res = makeResponse(302, 'https://example.com/next');
        res.body = {
          cancel: () => new Promise((_resolve, reject) => reject(new Error('cancel rejected'))),
        };
        if (hop === 2) return makeResponse(200, undefined, 'https://example.com/');
        return res;
      };
      const res = await followRedirects('https://example.com/', fetchFn);
      assert.equal(res.status, 200, 'followRedirects must not crash on a rejecting cancel()');
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(
        unhandled,
        null,
        'body.cancel() rejection must be absorbed, not delivered as unhandledRejection',
      );
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });
});

describe('fetch-redirects header isolation — INC-15', () => {
  // RED on current code: credentials flow across redirect hops unchanged, so an
  // Authorization/Cookie header survives a cross-origin jump and leaks to a
  // different host. followRedirects now strips them per hop.
  it('keeps credentials on a same-origin redirect', async () => {
    const captured = [];
    let calls = 0;
    const startUrl = 'https://example.com/start';
    const fetchFn = async (u, h) => {
      calls++;
      captured.push({ ...h });
      if (calls === 1) return makeResponse(302, 'https://example.com/next');
      return makeResponse(200, undefined, startUrl);
    };
    const res = await followRedirects(startUrl, fetchFn, {
      Authorization: 'Bearer tok',
      Cookie: 'a=1',
      'Proxy-Authorization': 'Basic x',
      'X-Custom': 'v',
    });
    assert.equal(res.status, 200);
    assert.equal(calls, 2, 'one redirect hop then final response');
    assert.equal(captured[0].Authorization, 'Bearer tok');
    assert.equal(captured[0].Cookie, 'a=1');
    assert.equal(captured[0]['Proxy-Authorization'], 'Basic x');
    assert.equal(captured[1].Authorization, 'Bearer tok');
    assert.equal(captured[1].Cookie, 'a=1');
    assert.equal(captured[1]['Proxy-Authorization'], 'Basic x');
    assert.equal(captured[1]['X-Custom'], 'v');
  });

  it('strips credentials on a cross-origin redirect', async () => {
    const captured = [];
    let calls = 0;
    const startUrl = 'https://example.com/start';
    const fetchFn = async (u, h) => {
      calls++;
      captured.push({ ...h });
      if (calls === 1) return makeResponse(302, 'https://example.org/next');
      return makeResponse(200, undefined, startUrl);
    };
    await followRedirects(startUrl, fetchFn, {
      Authorization: 'Bearer tok',
      Cookie: 'a=1',
      'Proxy-Authorization': 'Basic x',
      'X-Custom': 'v',
    });
    assert.equal(calls, 2);
    assert.equal(captured[0].Authorization, 'Bearer tok');
    assert.equal(captured[1].Authorization, undefined);
    assert.equal(captured[1].Cookie, undefined);
    assert.equal(captured[1]['Proxy-Authorization'], undefined);
    assert.equal(captured[1]['X-Custom'], 'v');
  });

  it('strips Referer on https->http scheme downgrade', async () => {
    const captured = [];
    let calls = 0;
    const startUrl = 'https://example.com/start';
    const fetchFn = async (u, h) => {
      calls++;
      captured.push({ ...h });
      if (calls === 1) return makeResponse(302, 'http://example.com/next');
      return makeResponse(200, undefined, startUrl);
    };
    await followRedirects(startUrl, fetchFn, {
      Referer: 'https://example.com/start',
      'X-Custom': 'v',
    });
    assert.equal(calls, 2);
    assert.equal(captured[0].Referer, 'https://example.com/start');
    assert.equal(captured[1].Referer, undefined);
    assert.equal(captured[1]['X-Custom'], 'v');
  });
});

describe('fetch-redirects status allowlist', () => {
  // RED on current code: any 300-399 except 304 is followed as a redirect, so the
  // obsolete 305/306 statuses (never standardized for real use) get followed instead
  // of rejected. Only 300/301/302/303/307/308 may redirect.
  it('305 Use Proxy is rejected (not followed) → FETCH_FAILED', async () => {
    const fetchFn = async () => makeResponse(305, 'https://example.com/proxy');
    await assert.rejects(
      () => followRedirects('https://example.com/', fetchFn),
      (err) => err.code === FETCH_FAILED,
      'expected 305 to be rejected as non-redirect',
    );
  });

  it('306 Switch Proxy is rejected (not followed) → FETCH_FAILED', async () => {
    const fetchFn = async () => makeResponse(306, 'https://example.com/proxy');
    await assert.rejects(
      () => followRedirects('https://example.com/', fetchFn),
      (err) => err.code === FETCH_FAILED,
      'expected 306 to be rejected as non-redirect',
    );
  });

  it('301/302/307/308 are still followed as redirects', async () => {
    let calls = 0;
    const fetchFn = async (u) => {
      calls++;
      if (calls === 1) return makeResponse(307, 'https://example.com/next');
      return makeResponse(200, undefined, u);
    };
    const res = await followRedirects('https://example.com/start', fetchFn);
    assert.equal(res.status, 200);
    assert.equal(calls, 2);
  });
});

describe('fetch-redirects header isolation — cross-origin Host strip', () => {
  // RED on current code: `host` is not in REDIRECT_STRIP_HEADERS, so it survives a
  // cross-origin jump and can be used to fingerprint/send state to the new host.
  it('strips Host on a cross-origin redirect', async () => {
    const captured = [];
    let calls = 0;
    const startUrl = 'https://example.com/start';
    const fetchFn = async (u, h) => {
      calls++;
      captured.push({ ...h });
      if (calls === 1) return makeResponse(302, 'https://example.org/next');
      return makeResponse(200, undefined, startUrl);
    };
    await followRedirects(startUrl, fetchFn, { Host: 'example.com', 'X-Custom': 'v' });
    assert.equal(calls, 2);
    assert.equal(captured[0].Host, 'example.com');
    assert.equal(captured[1].Host, undefined);
    assert.equal(captured[1]['X-Custom'], 'v');
  });
});
