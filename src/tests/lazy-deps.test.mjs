// SPDX-License-Identifier: MIT
// Regression test for GHSA-wp8c-jm64-5g84: parse5 < 8.1.1 throws
// `RangeError: Invalid code point` on unpaired UTF-16 surrogates.
// loadHtml sanitizes lone surrogates to U+FFFD before cheerio/parse5 sees them,
// so no call site throws and valid surrogate pairs (emoji) are untouched.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadHtml } from '../lib/lazy-deps.mjs';

describe('loadHtml lone-surrogate sanitizer', () => {
  it('does not throw RangeError on lone low surrogates (\uDC00\uDC00)', () => {
    assert.doesNotThrow(() => loadHtml('<div>\uDC00\uDC00</div>'));
  });

  it('replaces lone surrogates with U+FFFD', () => {
    const $ = loadHtml('<div>\uDC00\uDC00</div>');
    assert.equal($('div').text(), '\uFFFD\uFFFD');
  });

  it('does not throw on valid surrogate pairs (emoji)', () => {
    // \uD83D\uDE00 = 😀, a valid surrogate pair — must not throw or be altered
    const $ = loadHtml('<div>\uD83D\uDE00</div>');
    assert.equal($('div').text(), '\uD83D\uDE00');
  });

  it('does not throw on mixed lone surrogate + valid pair', () => {
    assert.doesNotThrow(() => loadHtml('<div>\uDC00\uD83D\uDE00</div>'));
  });

  it('handles lone high surrogate at end of string', () => {
    assert.doesNotThrow(() => loadHtml('<div>\uD800</div>'));
    const $ = loadHtml('<div>\uD800</div>');
    assert.equal($('div').text(), '\uFFFD');
  });
});
