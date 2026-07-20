// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec } from '../lib/extract.mjs';

// SEC-AUDIT: selector length cap (MED-6)
describe('parseExtractSpec — security', () => {
  it('rejects selectors longer than 200 chars (MED-6)', () => {
    const longSelector = 'x'.repeat(201);
    assert.throws(
      () => parseExtractSpec(`field=${longSelector}`),
      /200/,
      'Should reject selectors over 200 chars',
    );
  });

  it('accepts selectors at exactly 200 chars', () => {
    const selector = 'x'.repeat(200);
    const result = parseExtractSpec(`field=${selector}`);
    assert.equal(result[0].selector, selector);
  });
});
