// SPDX-License-Identifier: MIT
// Pin test for M1: strip bidi override characters from URLs/fields in crawl/extract JSON output
// Regression guard for VULN-3 — bidi override chars (LRM, RLM, LRE, RLE, PDF, LRO, RLO)
// injected via page content could cause display issues or confusion in downstream consumers.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { stripBidiChars } from '../lib/ssrf.mjs';

describe('stripBidiChars', () => {
  // Family loop: test all bidi override characters
  const BIDI_CHARS = [
    { char: '‎', name: 'LRM (Left-to-Right Mark)' },
    { char: '‏', name: 'RLM (Right-to-Left Mark)' },
    { char: '‪', name: 'LRE (Left-to-Right Embedding)' },
    { char: '‫', name: 'RLE (Right-to-Left Embedding)' },
    { char: '‬', name: 'PDF (Pop Directional Formatting)' },
    { char: '‭', name: 'LRO (Left-to-Right Override)' },
    { char: '‮', name: 'RLO (Right-to-Left Override)' },
  ];

  for (const { char, name } of BIDI_CHARS) {
    it(`strips ${name} (${char}) from string`, () => {
      const input = `http://example.com/${char}path${char}?query=${char}value`;
      const expected = 'http://example.com/path?query=value';
      assert.equal(stripBidiChars(input), expected);
    });
  }

  it('strips multiple bidi chars in sequence', () => {
    const input = 'http://example.com/‎‏‪‫‬‭‮path';
    const expected = 'http://example.com/path';
    assert.equal(stripBidiChars(input), expected);
  });

  it('strips bidi chars from URL with query string', () => {
    const input = 'http://example.com/path?param=‎value‏‮';
    const expected = 'http://example.com/path?param=value';
    assert.equal(stripBidiChars(input), expected);
  });

  it('strips bidi chars from URL fragment', () => {
    const input = 'http://example.com/path#‎anchor‏';
    const expected = 'http://example.com/path#anchor';
    assert.equal(stripBidiChars(input), expected);
  });

  it('handles non-string input by coercing to string', () => {
    assert.equal(stripBidiChars(null), 'null');
    assert.equal(stripBidiChars(undefined), 'undefined');
    assert.equal(stripBidiChars(123), '123');
  });

  it('returns empty string for empty input', () => {
    assert.equal(stripBidiChars(''), '');
  });

  it('leaves normal URLs unchanged', () => {
    const input = 'https://example.com/path?query=value#anchor';
    assert.equal(stripBidiChars(input), input);
  });

  // Family loop: test URLs in array (crawl links output)
  it('strips bidi chars from array of URLs (crawl links)', () => {
    const links = [
      'http://example.com/‎page1',
      'http://example.com/‏page2',
      'http://example.com/page3‮',
    ];
    const stripped = links.map(stripBidiChars);
    assert.deepEqual(stripped, [
      'http://example.com/page1',
      'http://example.com/page2',
      'http://example.com/page3',
    ]);
  });

  // Family loop: test object values (extract fields output)
  it('strips bidi chars from object string values (extract fields)', () => {
    const fields = {
      title: 'Title‎ with‏ bidi',
      description: 'Desc‮rib‏ion', // RLO + RLM
      url: 'http://example.com/‮‎', // RLO + LRM
    };
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value === 'string') {
        fields[key] = stripBidiChars(value);
      }
    }
    assert.equal(fields.title, 'Title with bidi');
    assert.equal(fields.description, 'Describion'); // RLO+RLM stripped
    assert.equal(fields.url, 'http://example.com/');
  });

  // why: the function is a pure string transformation — no async, no side effects
  // the family loop covers all 7 bidi override chars plus multiple scenarios
});
