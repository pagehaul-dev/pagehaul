// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';

// SEC-AUDIT: selector length cap (MED-6)
describe('parseExtractSpec — security', () => {
  it('rejects selectors longer than 200 chars (MED-6)', () => {
    const longSelector = 'x'.repeat(201);
    assert.throws(
      () => parseExtractSpec(`field=${longSelector}`),
      /200/,
      'Should reject selectors over 200 chars',
    );
  });

  it('accepts selectors at exactly 200 chars', () => {
    const selector = 'x'.repeat(200);
    const result = parseExtractSpec(`field=${selector}`);
    assert.equal(result[0].selector, selector);
  });
});

// C4-007: Field name validation — substring check + regex whitelist
describe('parseExtractSpec — field name validation (C4-007)', () => {
  it('rejects field names containing __proto__', () => {
    assert.throws(() => parseExtractSpec('data-field.__proto__.x=text|text'), /field name/i);
  });

  it('rejects field names containing constructor', () => {
    assert.throws(() => parseExtractSpec('constructor.x=text|text'), /field name/i);
  });

  it('rejects field names containing prototype', () => {
    assert.throws(() => parseExtractSpec('x.prototype.y=text|text'), /field name/i);
  });

  it('rejects field names with invalid characters (spaces)', () => {
    assert.throws(() => parseExtractSpec('my field=text|text'), /field name/i);
  });

  it('rejects field names starting with digit', () => {
    assert.throws(() => parseExtractSpec('1field=text|text'), /field name/i);
  });

  it('accepts valid field names (alphanumeric)', () => {
    const result = parseExtractSpec('myField=text|text');
    assert.equal(result[0].field, 'myField');
  });

  it('accepts field names with dots and dashes', () => {
    const result = parseExtractSpec('my-field.name=text|text');
    assert.equal(result[0].field, 'my-field.name');
  });
});

// C2-005: DOMPurify sanitization on html-attr fields
// Input is a full HTML document (what the scrape pipeline produces), not a bare
// fragment — _sanitizeFragment returns document-wrapped output for both shapes.
describe('extractStructured — DOMPurify html fields (C2-005)', () => {
  it('strips script tags from html attribute fields', () => {
    const html = '<html><body><div><script>alert(1)</script>safe content</div></body></html>';
    const result = extractStructured(html, 'content=div|html', 'http://example.com');
    assert.equal(result.fields.content.value, '<div>safe content</div>');
  });

  it('strips on* event handlers from html attribute fields', () => {
    const html = '<html><body><div onclick="alert(1)">click me</div></body></html>';
    const result = extractStructured(html, 'content=div|html', 'http://example.com');
    assert.equal(result.fields.content.value, '<div>click me</div>');
  });
});
