// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { redactUrl } from '../../lib/ssrf.mjs';

describe('Issue #4 — redactUrl strips credentials for safe logging', () => {
  it('removes userinfo from URL', () => {
    const result = redactUrl('http://user:pass@example.com');
    assert.ok(!result.includes('user'));
    assert.ok(!result.includes('pass'));
    assert.ok(result.includes('example.com'));
  });

  it('strips query params (may contain tokens)', () => {
    const result = redactUrl('https://example.com/path?q=token123');
    assert.ok(!result.includes('token123'));
    assert.ok(result.includes('/path'));
  });

  it('returns plain URL unchanged', () => {
    const url = 'https://example.com';
    const result = redactUrl(url);
    // URL constructor normalizes by adding trailing slash
    assert.ok(result.startsWith('https://example.com'));
    assert.ok(!result.includes('token'));
    assert.ok(!result.includes('pass'));
  });
});
