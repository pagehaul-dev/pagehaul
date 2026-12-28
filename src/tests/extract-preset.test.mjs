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

describe('extractStructured — preset resolution (regression)', () => {
  it('resolves the "article" preset when passed by name', () => {
    // Before the fix this threw EXTRACTION_FAILED because 'article' has no '=',
    // so parseExtractSpec rejected it instead of resolving to the preset spec.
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
    assert.throws(() => extractStructured(HTML, 'not-a-preset', URL), EXTRACTION_FAILED);
  });
});
