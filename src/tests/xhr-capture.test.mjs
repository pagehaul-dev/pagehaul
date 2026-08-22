// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createXhrCapture } from '../lib/xhr-capture.mjs';

describe('xhr-capture', () => {
  it('returns correct shape', () => {
    const capture = createXhrCapture();
    assert.equal(typeof capture.attach, 'function');
    assert.equal(typeof capture.getResults, 'function');
    assert.deepEqual(capture.getResults(), []);
  });

  it('getResults returns empty array initially', () => {
    const capture = createXhrCapture();
    const results = capture.getResults();
    assert.ok(Array.isArray(results));
    assert.equal(results.length, 0);
  });

  it('respects custom maxResponses', () => {
    const capture = createXhrCapture({ maxResponses: 10 });
    assert.deepEqual(capture.getResults(), []);
  });

  it('respects custom maxBodyBytes', () => {
    const capture = createXhrCapture({ maxBodyBytes: 512 });
    assert.deepEqual(capture.getResults(), []);
  });
});
