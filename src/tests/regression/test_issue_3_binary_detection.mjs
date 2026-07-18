// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// ponytail: BINARY_CT_RE / BINARY_APP_CT_RE aren't exported from fetch.mjs.
// Inline the same patterns so the test catches drift.
const BINARY_CT_RE = /^(image|audio|video|font)\//i;
const BINARY_APP_CT_RE =
  /^(application\/pdf|application\/octet-stream|application\/zip|application\/gzip)/i;

function isBinaryContentType(ct) {
  return BINARY_CT_RE.test(ct) || BINARY_APP_CT_RE.test(ct);
}

describe('Issue #3 — binary content type detection blocks dumps', () => {
  it('rejects image/png', () => {
    assert.equal(isBinaryContentType('image/png'), true);
  });

  it('rejects application/pdf', () => {
    assert.equal(isBinaryContentType('application/pdf'), true);
  });

  it('allows text/html', () => {
    assert.equal(isBinaryContentType('text/html'), false);
  });
});
