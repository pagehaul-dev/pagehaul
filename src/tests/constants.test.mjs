// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_HOPS, MAX_BODY_SIZE, normalizeTimeout, MIN_TIMEOUT_MS } from '../lib/constants.mjs';

describe('constants', () => {
  it('MAX_HOPS is 10', () => {
    assert.equal(MAX_HOPS, 10);
  });

  it('MAX_BODY_SIZE is 50 MB', () => {
    assert.equal(MAX_BODY_SIZE, 50 * 1024 * 1024);
  });
});

describe('normalizeTimeout', () => {
  it('clamps sub-100ms values to MIN_TIMEOUT_MS (F3 fix)', () => {
    assert.equal(normalizeTimeout(10), MIN_TIMEOUT_MS);
    assert.equal(normalizeTimeout(1), MIN_TIMEOUT_MS);
    assert.equal(normalizeTimeout(99), MIN_TIMEOUT_MS);
  });

  it('passes through valid mid-range values unchanged', () => {
    assert.equal(normalizeTimeout(5000), 5000);
    assert.equal(normalizeTimeout(15000), 15000);
  });

  it('falls back on non-numeric/NaN/negative input', () => {
    assert.equal(normalizeTimeout('abc'), 15000);
    assert.equal(normalizeTimeout(NaN), 15000);
    assert.equal(normalizeTimeout(-100), 15000);
    assert.equal(normalizeTimeout(undefined, 5000), 5000);
  });
});
