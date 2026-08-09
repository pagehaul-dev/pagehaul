// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_HOPS, MAX_BODY_SIZE } from '../lib/constants.mjs';

describe('constants', () => {
  it('MAX_HOPS is 10', () => {
    assert.equal(MAX_HOPS, 10);
  });

  it('MAX_BODY_SIZE is 50 MB', () => {
    assert.equal(MAX_BODY_SIZE, 50 * 1024 * 1024);
  });
});
