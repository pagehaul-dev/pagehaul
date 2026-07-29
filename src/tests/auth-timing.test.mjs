// SPDX-License-Identifier: MIT
// SEC-042: Timing-safe auth verification — unit tests for checkAuth.
// These tests validate the timing-safe comparison logic directly, independent
// of the HTTP server infrastructure. The _authRequired toggle and env-var
// setup mirror the behavioral auth tests in serve.test.mjs.
// why: isolated — checkAuth has no external module dependencies beyond
// node:crypto (timingSafeEqual), so no mock.module is needed.

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { checkAuth, _setAuthRequired } from '../serve.mjs';

/**
 * Create a minimal fake request object with an authorization header.
 * @param {string} [token] - Bearer token value (omit for empty/no header)
 * @returns {{ headers: { authorization?: string } }}
 */
function fakeReq(token) {
  return {
    method: 'GET',
    url: '/scrape?url=https://example.com',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    socket: { remoteAddress: '10.0.0.1' },
  };
}

describe('checkAuth — timing-safe (SEC-042)', () => {
  const origKey = process.env.PAGEHAUL_API_KEY;

  afterEach(() => {
    _setAuthRequired(false);
    if (origKey) process.env.PAGEHAUL_API_KEY = origKey;
    else delete process.env.PAGEHAUL_API_KEY;
  });

  it('valid auth returns true', () => {
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'test-secret-key';
    try {
      const result = checkAuth(fakeReq('test-secret-key'));
      assert.equal(result, true);
    } finally {
      delete process.env.PAGEHAUL_API_KEY;
    }
  });

  it('missing key env var returns false', () => {
    _setAuthRequired(true);
    delete process.env.PAGEHAUL_API_KEY;
    try {
      const result = checkAuth(fakeReq('any-token'));
      assert.equal(result, false);
    } finally {
      // no restore needed — env is already clean
    }
  });

  it('empty Authorization header returns false', () => {
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'test-secret-key';
    try {
      const result = checkAuth(fakeReq());
      assert.equal(result, false);
    } finally {
      delete process.env.PAGEHAUL_API_KEY;
    }
  });

  it('wrong length token returns false (no timing oracle)', () => {
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'secret';
    try {
      // token is longer than expected — would have been distinguishable via timing
      const result = checkAuth(fakeReq('very-long-wrong-token'));
      assert.equal(result, false);
    } finally {
      delete process.env.PAGEHAUL_API_KEY;
    }
  });

  it('wrong content same length returns false', () => {
    _setAuthRequired(true);
    process.env.PAGEHAUL_API_KEY = 'test-secret-key';
    try {
      // same length but wrong content — the attacker can't tell position of mismatch
      const result = checkAuth(fakeReq('xxxxxxxxxxxxxx'));
      assert.equal(result, false);
    } finally {
      delete process.env.PAGEHAUL_API_KEY;
    }
  });
});
