// SPDX-License-Identifier: MIT
// INC-06: extract.mjs `el.attr(attr)` at line 338 receives `attr:href` (verbatim
// from the spec) instead of stripping the `attr:` prefix to `href`. Every attr:
// field returns null because cheerio looks for a literal attribute named
// `attr:href`. Pin loops the attr family: attr:href, attr:src, plus plain text
// and html as sibling controls.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';

describe('INC-06: extract `attr:` prefix stripped before el.attr()', () => {
  // parseExtractSpec must preserve the `attr:` prefix in the attr field
  // (the prefix is meaningful metadata for extractStructured to strip).
  it('parseExtractSpec keeps attr:href verbatim', () => {
    const plan = parseExtractSpec('link=a|attr:href');
    assert.equal(plan[0].attr, 'attr:href');
  });

  it('parseExtractSpec keeps attr:src verbatim', () => {
    const plan = parseExtractSpec('img=img|attr:src');
    assert.equal(plan[0].attr, 'attr:src');
  });

  it('parseExtractSpec keeps plain text and html untouched', () => {
    const plan = parseExtractSpec('title=h1|text,body=div|html');
    assert.equal(plan[0].attr, 'text');
    assert.equal(plan[1].attr, 'html');
  });

  // The real bug: extractStructured must strip `attr:` before calling el.attr().
  it('extracts attr:href from an anchor', () => {
    const html = '<html><body><a href="https://example.com/page">click here</a></body></html>';
    const result = extractStructured(html, 'link=a|attr:href', 'http://example.com');
    assert.equal(result.fields.link.value, 'https://example.com/page');
  });

  it('extracts attr:src from an image', () => {
    const html =
      '<html><body><img src="https://example.com/image.png" alt="an image"/></body></html>';
    const result = extractStructured(html, 'img=img|attr:src', 'http://example.com');
    assert.equal(result.fields.img.value, 'https://example.com/image.png');
  });

  it('extracts attr:href returns null when attribute missing', () => {
    const html = '<html><body><a>no href here</a></body></html>';
    const result = extractStructured(html, 'link=a|attr:href', 'http://example.com');
    assert.equal(result.fields.link.value, null);
  });

  // Sibling controls — plain attr forms must still work.
  it('text attr still works', () => {
    const html = '<html><body><h1>Page Title</h1></body></html>';
    const result = extractStructured(html, 'title=h1|text', 'http://example.com');
    assert.equal(result.fields.title.value, 'Page Title');
  });

  it('html attr still works', () => {
    const html = '<html><body><div><b>bold</b> text</div></body></html>';
    const result = extractStructured(html, 'content=div|html', 'http://example.com');
    assert.equal(result.fields.content.value, '<div><b>bold</b> text</div>');
  });
});
