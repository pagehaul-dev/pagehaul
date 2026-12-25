// SPDX-License-Identifier: MIT
// fetch-body pins — the non-ReadableStream fallback must fail closed with
// MAX_BODY_EXCEEDED (no silent unbounded reads).
// Mock-free: _readBodyWithLimit takes a response-like object — no network.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { _readBodyWithLimit } from '../lib/fetch-body.mjs';
import { MAX_BODY_EXCEEDED } from '../lib/errors.mjs';

function mockResponse(body, { contentLength } = {}) {
  return {
    status: 200,
    ok: true,
    headers: {
      get: (k) => (k === 'content-length' ? contentLength : null),
    },
    // no ReadableStream body → forces the non-ReadableStream fallback
    body: null,
    text: async () => body,
  };
}

describe('fetch-body fallback cap', () => {
  it('non-ReadableStream oversized body rejects with MAX_BODY_EXCEEDED', async () => {
    const limit = 10;
    const res = mockResponse('x'.repeat(limit + 1));
    await assert.rejects(
      () => _readBodyWithLimit(res, limit),
      (err) => err.code === MAX_BODY_EXCEEDED,
      'expected MAX_BODY_EXCEEDED for oversized fallback body',
    );
  });

  it('non-ReadableStream body within limit returns the text', async () => {
    const res = mockResponse('hello');
    assert.equal(await _readBodyWithLimit(res, 100), 'hello');
  });

  it('Content-Length above limit rejects before reading the body', async () => {
    const res = mockResponse('x'.repeat(1000), { contentLength: '1000000' });
    await assert.rejects(
      () => _readBodyWithLimit(res, 100),
      (err) => err.code === MAX_BODY_EXCEEDED,
      'expected MAX_BODY_EXCEEDED from Content-Length pre-check',
    );
  });
});
