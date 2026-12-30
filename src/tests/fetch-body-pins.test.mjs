// SPDX-License-Identifier: MIT
// fetch-body pins — the non-ReadableStream fallback must fail closed with
// MAX_BODY_EXCEEDED (no silent unbounded reads).
// Mock-free: _readBodyWithLimit takes a response-like object — no network.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { _readBodyWithLimit, _maxBytes, MAX_HTTP_BODY_SIZE } from '../lib/fetch-body.mjs';
import { MAX_BODY_EXCEEDED, UNSUPPORTED_CONTENT_TYPE } from '../lib/errors.mjs';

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

describe('fetch-body UTF-8 byte cap (non-ReadableStream fallback)', () => {
  // RED on current code: `text.length` counts UTF-16 code units, so a body whose
  // UTF-8 byte length exceeds the limit but whose UTF-16 length does not slips
  // the cap (e.g. 5 emojis: length 5, bytes 20).
  it('counts UTF-8 bytes, not UTF-16 length, so multi-byte bodies still cap', async () => {
    const res = mockResponse('😀😀😀😀😀');
    await assert.rejects(
      () => _readBodyWithLimit(res, 10),
      (err) => err.code === MAX_BODY_EXCEEDED,
      'expected MAX_BODY_EXCEEDED when UTF-8 bytes exceed limit',
    );
  });

  // RED on current code: `new TextDecoder(charset)` throws a raw RangeError on an
  // invalid/unsupported charset and the catch rethrows it uncoded.
  it('invalid charset throws coded UNSUPPORTED_CONTENT_TYPE, not raw RangeError', async () => {
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('hello'));
        c.close();
      },
    });
    const res = {
      status: 200,
      ok: true,
      headers: { get: (k) => (k === 'content-type' ? 'text/plain; charset=bogus' : null) },
      body: stream,
    };
    await assert.rejects(
      () => _readBodyWithLimit(res, 100),
      (err) => err.code === UNSUPPORTED_CONTENT_TYPE && err.name === 'PagehaulError',
      'expected coded UNSUPPORTED_CONTENT_TYPE, not raw RangeError',
    );
  });
});

describe('_maxBytes guard', () => {
  // RED on current code: `Number(opts.maxBytes) || MAX_HTTP_BODY_SIZE` lets
  // Infinity through (truthy) and treats 0/-1/NaN as falsy — Infinity disables
  // the cap entirely (`totalBytes > Infinity` is never true).
  it('rejects Infinity / 0 / -1 / NaN so the cap can never be bypassed', () => {
    assert.equal(_maxBytes({ maxBytes: Infinity }), MAX_HTTP_BODY_SIZE);
    assert.equal(_maxBytes({ maxBytes: 0 }), MAX_HTTP_BODY_SIZE);
    assert.equal(_maxBytes({ maxBytes: -1 }), MAX_HTTP_BODY_SIZE);
    assert.equal(_maxBytes({ maxBytes: NaN }), MAX_HTTP_BODY_SIZE);
    assert.equal(_maxBytes({ maxBytes: 500 }), 500);
    assert.equal(_maxBytes({}), MAX_HTTP_BODY_SIZE);
  });
});
