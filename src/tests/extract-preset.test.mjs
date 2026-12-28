// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractStructured } from '../lib/extract.mjs';
import { EXTRACTION_FAILED } from '../lib/errors.mjs';

const HTML = `<html><body>
  <h1>Article Title</h1>
  <p class="author">By Jane Doe</p>
  <time datetime="2026-01-01">January 1, 2026</time>
  <article><p>This is the article content.</p></article>
</body></html>`;
const URL = 'https://example.com/page';

// Predicate: assert the thrown error carries the EXTRACTION_FAILED code.
function isExtractionFailed(err) {
  return err?.code === EXTRACTION_FAILED;
}

describe('extractStructured — preset resolution (regression)', () => {
  it('resolves the "article" preset when passed by name', () => {
    const result = extractStructured(HTML, 'article', URL);
    assert.equal(result.meta.fieldCount, 4);
    assert.equal(result.fields.title.value, 'Article Title');
    assert.equal(result.fields.author.value, 'By Jane Doe');
    assert.equal(result.fields.date.value, '2026-01-01');
    assert.ok(
      result.fields.content.value.includes('This is the article content.'),
      'content field must contain the article body',
    );
  });

  it('still accepts raw specs (pass-through, not a preset)', () => {
    const result = extractStructured(HTML, 'title=h1|text', URL);
    assert.equal(result.fields.title.value, 'Article Title');
  });

  it('throws EXTRACTION_FAILED for a name that is neither a preset nor a valid spec', () => {
    assert.throws(() => extractStructured(HTML, 'not-a-preset', URL), isExtractionFailed);
  });

  // resolvePreset must not traverse Object.prototype: 'toString', 'constructor',
  // '__proto__', 'toLocaleString' pass through as plain strings and then fail
  // spec validation, instead of resolving to inherited functions.
  for (const name of ['toString', 'constructor', '__proto__', 'toLocaleString']) {
    it(`rejects Object.prototype key "${name}" via extractStructured`, () => {
      assert.throws(
        () => extractStructured(HTML, name, URL),
        isExtractionFailed,
        `"${name}" must pass through resolvePreset and fail spec validation`,
      );
    });
  }

  it('rejects whitespace-padded preset name', () => {
    assert.throws(
      () => extractStructured(HTML, '  article  ', URL),
      isExtractionFailed,
      'whitespace-padded name is not an own preset key',
    );
  });

  // Non-string inputs must not reach EXTRACTOR_PRESETS bracket access (which
  // coerces to string and could traverse the prototype chain).
  for (const bad of [123, {}, true, null]) {
    it(`rejects non-string spec ${String(bad)}`, () => {
      assert.throws(
        () => extractStructured(HTML, bad, URL),
        isExtractionFailed,
        `non-string spec ${String(bad)} must fail cleanly`,
      );
    });
  }
});
