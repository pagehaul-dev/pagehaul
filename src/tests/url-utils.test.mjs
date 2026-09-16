// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractDomain } from '../lib/url-utils.mjs';

describe('extractDomain', () => {
  it('extracts hostname from URL', () => {
    assert.equal(extractDomain('https://example.com/path'), 'example.com');
  });

  it('strips www prefix', () => {
    assert.equal(extractDomain('https://www.example.com/'), 'example.com');
  });

  it('strips trailing dot', () => {
    assert.equal(extractDomain('https://example.com./path'), 'example.com');
  });

  it('lowercases hostname', () => {
    assert.equal(extractDomain('https://EXAMPLE.COM/path'), 'example.com');
  });

  it('returns null for malformed URL', () => {
    assert.equal(extractDomain('not-a-url'), null);
  });

  it('returns null for empty string', () => {
    assert.equal(extractDomain(''), null);
  });

  it('handles subdomains', () => {
    assert.equal(extractDomain('https://sub.example.com'), 'sub.example.com');
  });

  it('returns null for hostname > 253 chars', () => {
    const longHost = 'a'.repeat(254);
    assert.equal(extractDomain(`https://${longHost}.com`), null);
  });

  // why: extractDomain is the canonical domain normalization used by both
  // domain-intel.mjs and strategy-advisor.mjs — must never diverge.
});
