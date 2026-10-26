// SPDX-License-Identifier: MIT
// Edge-case tests for fetch pipeline: body read limits, streaming, empty bodies.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
const { followRedirects } = await import('../lib/fetch.mjs');

describe('fetch-edge', () => {
  describe('_readBodyWithLimit streaming', () => {
    it('incremental TextDecoder produces same result as Buffer.concat for ASCII', () => {
      // Verify the streaming decode logic matches the old concat behavior
      const decoder = new TextDecoder();
      const chunks = [Buffer.from('hello '), Buffer.from('world')];
      let result = '';
      for (const chunk of chunks) {
        result += decoder.decode(chunk, { stream: true });
      }
      result += decoder.decode();
      assert.equal(result, 'hello world');
    });

    it('incremental TextDecoder handles multi-byte UTF-8 across chunks', () => {
      const decoder = new TextDecoder();
      // Split a multi-byte character (é = 0xC3 0xA9) across two chunks
      const chunk1 = Buffer.from([0xc3]); // first byte of é
      const chunk2 = Buffer.from([0xa9, 0x61]); // second byte of é + 'a'
      let result = '';
      result += decoder.decode(chunk1, { stream: true });
      result += decoder.decode(chunk2, { stream: true });
      result += decoder.decode();
      assert.equal(result, 'éa');
    });

    it('empty body returns empty string', () => {
      const decoder = new TextDecoder();
      let result = '';
      result += decoder.decode();
      assert.equal(result, '');
    });
  });

  describe('body byte counting', () => {
    it('Buffer.byteLength counts UTF-8 bytes correctly', () => {
      assert.equal(Buffer.byteLength('hello', 'utf8'), 5);
      assert.equal(Buffer.byteLength('é', 'utf8'), 2);
      assert.equal(Buffer.byteLength('中文', 'utf8'), 6);
    });

    it('Buffer.byteLength matches value.length for ASCII', () => {
      const buf = Buffer.from('test');
      assert.equal(Buffer.byteLength(buf, 'utf8'), buf.length);
    });
  });

  // FL-07: statusText capping at 100 chars in followRedirects error sites
  // why: hostile servers can return arbitrarily long statusText (e.g., 10KB
  // error pages in the status line) — this would leak into error messages
  // and potentially OOM or corrupt logs. Family rule: all four error sites
  // in followRedirects (403, 404, 500+, other) must cap statusText at 100 chars.
  const longStatusText = 'x'.repeat(200); // 200 chars - should be capped to 100

  // Helper to create a mock Response-like object
  const mockResponse = (status, statusText) => ({
    ok: false,
    status,
    statusText,
    headers: { get: () => null },
    url: 'http://example.com',
  });

  // Helper to catch errors without assert.rejects (which doesn't catch
  // async throws properly in the test runner)
  async function catchError(fn) {
    try {
      await fn();
      return null;
    } catch (err) {
      return err;
    }
  }

  it('403 WAF_BLOCKED caps statusText to 100 chars', async () => {
    const err = await catchError(() =>
      followRedirects('http://example.com', async () => mockResponse(403, longStatusText)),
    );
    assert.ok(err, 'should throw');
    assert.equal(err.code, 'WAF_BLOCKED');
    // Status text should be capped at 100 chars
    assert.ok(err.message.includes('HTTP 403:'), 'includes status code');
    assert.ok(!err.message.includes(longStatusText), 'long statusText not fully included');
    assert.ok(err.message.includes('x'.repeat(100)), 'statusText capped at 100 chars');
  });

  it('404 NOT_FOUND caps statusText to 100 chars', async () => {
    const err = await catchError(() =>
      followRedirects('http://example.com', async () => mockResponse(404, longStatusText)),
    );
    assert.ok(err, 'should throw');
    assert.equal(err.code, 'NOT_FOUND');
    assert.ok(err.message.includes('HTTP 404:'), 'includes status code');
    assert.ok(!err.message.includes(longStatusText), 'long statusText not fully included');
    assert.ok(err.message.includes('x'.repeat(100)), 'statusText capped at 100 chars');
  });

  it('500+ UPSTREAM_ERROR caps statusText to 100 chars', async () => {
    const err = await catchError(() =>
      followRedirects('http://example.com', async () => mockResponse(502, longStatusText)),
    );
    assert.ok(err, 'should throw');
    assert.equal(err.code, 'UPSTREAM_ERROR');
    assert.ok(err.message.includes('HTTP 502:'), 'includes status code');
    assert.ok(!err.message.includes(longStatusText), 'long statusText not fully included');
    assert.ok(err.message.includes('x'.repeat(100)), 'statusText capped at 100 chars');
  });

  it('other FETCH_FAILED caps statusText to 100 chars', async () => {
    const err = await catchError(() =>
      followRedirects('http://example.com', async () => mockResponse(418, longStatusText)),
    );
    assert.ok(err, 'should throw');
    assert.equal(err.code, 'FETCH_FAILED');
    assert.ok(err.message.includes('HTTP 418:'), 'includes status code');
    assert.ok(!err.message.includes(longStatusText), 'long statusText not fully included');
    assert.ok(err.message.includes('x'.repeat(100)), 'statusText capped at 100 chars');
  });

  it('null/undefined statusText handled gracefully', async () => {
    const err = await catchError(() =>
      followRedirects('http://example.com', async () => mockResponse(403, null)),
    );
    assert.ok(err, 'should throw');
    assert.equal(err.code, 'WAF_BLOCKED');
    assert.ok(err.message.includes('HTTP 403:'), 'includes status code');
    assert.ok(!err.message.includes('null'), 'null statusText not leaked');
  });
});
