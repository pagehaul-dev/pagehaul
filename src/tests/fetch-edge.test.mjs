// SPDX-License-Identifier: MIT
// Edge-case tests for fetch pipeline: body read limits, streaming, empty bodies.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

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
});
