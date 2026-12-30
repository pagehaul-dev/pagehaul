// SPDX-License-Identifier: MIT
// NEW-9: robots.mjs hardening — ai.txt TTL, getState contract, userAgent normalization (offline).
import { describe, it, after, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';

let fetchMock;
before(() => {
  fetchMock = globalThis.fetch;
});
after(() => {
  globalThis.fetch = fetchMock;
});
afterEach(() => {
  globalThis.fetch = fetchMock;
});

// SEC-AUDIT: validateUrl does a REAL DNS lookup before the mocked transport is
// reached (ssrf.mjs:380). Fake domains (disallowed.example.com, ...) fail DNS
// there and never reach the pin, so bypass SSRF for this offline test file —
// the same pattern as tests/robots-fetch-path.test.mjs. NODE_ENV=test keeps the
// bypass allowed (ssrf.mjs:390).
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

let fetchAiTxt, checkRobotsAndAiTxt, isAllowed;
{
  const mod = await import('../../lib/robots.mjs');
  fetchAiTxt = mod.fetchAiTxt;
  checkRobotsAndAiTxt = mod.checkRobotsAndAiTxt;
  isAllowed = mod.isAllowed;
}

describe('fetchAiTxt caches without sliding TTL (fetch called once per domain)', () => {
  it('returns cached rules on re-fetch within TTL and does not re-fetch', async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return {
        ok: true,
        headers: { get: () => null },
        text: async () => 'User-agent: *\nDisallow: /tmp',
      };
    };
    const a = await fetchAiTxt('https://example.com/page');
    const b = await fetchAiTxt('https://example.com/other');
    assert.strictEqual(a, b, 'same domain returns cached rules object');
    assert.equal(calls, 1, 'fetchAiTxt must not re-fetch within TTL (no sliding refresh)');
  });
});

describe('getState 3-way contract via checkRobotsAndAiTxt', () => {
  it('404 / empty fallback -> robotsState not-found', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const res = await checkRobotsAndAiTxt('https://no-robots.example.com/page', 'pagehaul');
    assert.equal(res.robotsState, 'not-found');
    assert.equal(res.aiTxtState, 'not-found');
    assert.equal(res.allowed, true); // fail-open
  });

  it('200 OK with parsed groups -> robotsState allowed', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => 'User-agent: *\nDisallow: /secret',
    });
    const res = await checkRobotsAndAiTxt('https://example.com/page', 'pagehaul');
    assert.equal(res.robotsState, 'allowed');
    assert.equal(res.allowed, true); // /page not disallowed
  });

  it('200 OK with parsed groups that disallow the path -> robotsState disallowed (not allowed)', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => 'User-agent: pagehaul\nDisallow: /blocked\n',
    });
    // unique domain to avoid _robotsCache hits from earlier tests
    const res = await checkRobotsAndAiTxt('https://disallowed.example.com/blocked', 'pagehaul');
    assert.equal(res.robotsState, 'disallowed', 'disallowed path must report disallowed');
    assert.equal(res.allowed, false);
  });

  it('200 OK with parsed groups that disallow ai.txt path -> aiTxtState disallowed', async () => {
    globalThis.fetch = async (url) => {
      if (url.endsWith('/ai.txt')) {
        return {
          ok: true,
          headers: { get: () => null },
          text: async () => 'User-agent: pagehaul\nDisallow: /train\n',
        };
      }
      return {
        ok: true,
        headers: { get: () => null },
        text: async () => 'User-agent: *\nDisallow: /secret\n',
      };
    };
    // unique domain to avoid _aiTxtCache hits from earlier tests
    const res = await checkRobotsAndAiTxt('https://disallowed-ai.example.com/train', 'pagehaul');
    assert.equal(res.aiTxtState, 'disallowed', 'disallowed ai.txt path must report disallowed');
    assert.equal(res.allowed, false);
  });
});

describe('isAllowed userAgent normalization (RFC 9309 product token)', () => {
  const pagehaulRules = {
    groups: [{ agents: ['pagehaul'], allow: [], disallow: ['/blocked'] }],
    disallow: ['/blocked'],
    allow: [],
  };
  const starRules = {
    groups: [{ agents: ['*'], allow: [], disallow: ['/star-blocked'] }],
    disallow: ['/star-blocked'],
    allow: [],
  };

  it('pagehaul/1.0.0 normalizes to pagehaul token', () => {
    assert.equal(isAllowed('https://example.com/blocked', pagehaulRules, 'pagehaul/1.0.0'), false);
    assert.equal(isAllowed('https://example.com/ok', pagehaulRules, 'pagehaul/1.0.0'), true);
  });

  it('omitted / empty userAgent defaults to pagehaul', () => {
    assert.equal(isAllowed('https://example.com/blocked', pagehaulRules), false);
    assert.equal(isAllowed('https://example.com/blocked', pagehaulRules, undefined), false);
    assert.equal(isAllowed('https://example.com/blocked', pagehaulRules, ''), false);
  });

  it('Mozilla/5.0 does not match the pagehaul group, falls back to *', () => {
    assert.equal(isAllowed('https://example.com/star-blocked', starRules, 'Mozilla/5.0'), false);
    assert.equal(isAllowed('https://example.com/ok', starRules, 'Mozilla/5.0'), true);
  });

  it('legacy rule arrays without groups honor the verdict', () => {
    const legacy = { disallow: ['/legacy'], allow: [], groups: undefined };
    assert.equal(isAllowed('https://example.com/legacy/x', legacy), false);
    assert.equal(isAllowed('https://example.com/ok', legacy), true);
  });
});
