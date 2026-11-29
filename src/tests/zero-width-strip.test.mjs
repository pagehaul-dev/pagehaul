// SPDX-License-Identifier: MIT
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeControlChars } from '../lib/cli-utils.mjs';
import { sanitizeForLog } from '../lib/logger.mjs';
import { stripBidiChars } from '../lib/ssrf.mjs';

// why: Task 11 — zero-width + bidi code points were missing from every
// sanitizer char class, so terminal/bidi injection could leak through logs
// and redacted URLs. This pin loops the SIBLING FAMILY (all three
// sanitizers), not just the one call-site where the bug was found.
describe('zero-width + bidi stripping across all three sanitizers', () => {
  // Escape-text only: raw U+2028/U+2029 are LineTerminators and would break
  // this file's own lexical grammar (string literals and // comments).
  const CASES = [
    ['ZWS', '\u200b'],
    ['ZWNJ', '\u200c'],
    ['ZWJ', '\u200d'],
    ['LRM', '\u200e'],
    ['RLM', '\u200f'],
    ['LS', '\u2028'],
    ['PS', '\u2029'],
    ['LRE', '\u202a'],
    ['RLE', '\u202b'],
    ['RLO', '\u202d'],
    ['PDF', '\u202c'],
    ['LRI', '\u2066'],
    ['RLI', '\u2067'],
    ['FSI', '\u2068'],
    ['PDI', '\u2069'],
    ['BOM', '\ufeff'],
  ];

  for (const [name, ch] of CASES) {
    test(`cli-utils sanitizeControlChars replaces ${name} with a space`, () => {
      assert.equal(sanitizeControlChars('a' + ch + 'b'), 'a b');
    });

    test(`logger sanitizeForLog replaces ${name} with a space`, () => {
      assert.equal(sanitizeForLog('a' + ch + 'b'), 'a b');
    });

    test(`ssrf stripBidiChars removes ${name}`, () => {
      assert.equal(stripBidiChars('a' + ch + 'b'), 'ab');
    });
  }

  test('sanitizers keep tab and newline intact (stripBidiChars only)', () => {
    // cli-utils/logger deliberately strip \x00-\x1f (\t and \n included);
    // only format.mjs:_stripControlChars carves tab/newline out.
    assert.equal(sanitizeControlChars('a\tb\nc'), 'a b c');
    assert.equal(sanitizeForLog('a\tb\nc'), 'a b c');
    assert.equal(stripBidiChars('a\tb\nc'), 'a\tb\nc');
  });

  test('sanitizers leave ordinary text untouched', () => {
    const plain = 'ordinary text: (parens), =signs, 42 percent done';
    assert.equal(sanitizeControlChars(plain), plain);
    assert.equal(sanitizeForLog(plain), plain);
    assert.equal(stripBidiChars(plain), plain);
  });
});
