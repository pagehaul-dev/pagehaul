// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractSpec, extractStructured } from '../lib/extract.mjs';
import { EXTRACTION_FAILED } from '../lib/errors.mjs';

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

// ─── Selector guard (shared rule via selector-guard.mjs) ──────────────────────
describe('parseExtractSpec — selector guard (MED-6)', () => {
  it('accepts a valid attribute block: [attr~="val"]', () => {
    const result = parseExtractSpec('field=[attr~="val"]|text');
    assert.equal(result[0].selector, '[attr~="val"]');
  });

  it('rejects chained general sibling combinator: a ~ b ~ c', () => {
    assert.throws(
      () => parseExtractSpec('field=a ~ b ~ c|text'),
      (err) => err.code === EXTRACTION_FAILED,
    );
  });

  it('rejects a malformed selector: div[[[', () => {
    assert.throws(
      () => parseExtractSpec('field=div[[[|text'),
      (err) => err.code === EXTRACTION_FAILED,
    );
  });

  it('rejects an unclosed pseudo-class: :has(', () => {
    assert.throws(
      () => parseExtractSpec('field=:has(|text'),
      (err) => err.code === EXTRACTION_FAILED,
    );
  });
});

// ─── adaptiveRelocate candidate cap ───────────────────────────────────────────
describe('extractStructured — adaptiveRelocate caps candidates', () => {
  it('caps a >500-candidate scan without throwing', () => {
    // 600 <span> candidates — more than MAX_CANDIDATES (500)
    const spans = Array.from({ length: 600 }, () => '<span class="c">x</span>').join('');
    const html = `<html><body>${spans}</body></html>`;
    // No <div> exists, so relocation finds nothing — must not throw on the big scan.
    const result = extractStructured(html, 'missing=div.nope|text', 'http://example.com');
    assert.equal(result.fields.missing.value, null);
  });
});

// ─── _sanitizeFragment DOM depth/node caps (via extractStructured html attr) ─
describe('extractStructured — _sanitizeFragment enforces DOM caps', () => {
  it('strips dangerous markup from deeply nested html and enforces the node cap', () => {
    // ~2,200 nested levels (~50 KB) with a script inside — must not hang, must strip script.
    const nested = '<div><i><span>'.repeat(2200) + '</span></i></div>';
    const html = `<html><body>${nested}<script>alert(1)</script></body></html>`;
    const result = extractStructured(html, 'content=body|html', 'http://example.com');
    const val = result.fields.content.value;
    assert.ok(!/<script/i.test(val), 'script tag must be stripped');
    assert.ok(!/alert\(1\)/i.test(val), 'script payload must be neutralized');
    assert.ok(typeof val === 'string', 'value must be a string');
  });

  it('handles a flat 50 KB sibling list with a safe selector cleanly', () => {
    const divs = Array.from({ length: 5000 }, () => '<div></div>').join('');
    const html = `<html><body>${divs}</body></html>`;
    const result = extractStructured(html, 'first=div:first-child|text', 'http://example.com');
    assert.equal(
      typeof result.fields.first.value,
      'string',
      'must return a string, not hang or throw',
    );
  });

  it('keeps tail content after script/style/comment junk near the node cap', () => {
    // <script>/<style>/comments before real content must not consume MAX_DOM_NODES
    // and drop the tail. Comments are stripped first and dangerous tags are dropped
    // before _capDomNodes, so real tail content survives junk floods
    // (GHSA-42h4-gpjh-8xhf removeSubsets CPU DoS).
    const junkScript = '<script>x</script>'.repeat(5000); // ~10,000 nodes
    const junkStyle = '<style>y</style>'.repeat(5000); // ~10,000 nodes
    const junkComments = '<!-- z -->'.repeat(3000); // ~3,000 nodes
    const tail = '<p>REAL TAIL CONTENT</p>';
    const html = `<html><body>${junkScript}${junkStyle}${junkComments}${tail}</body></html>`;
    const result = extractStructured(html, 'content=body|html', 'http://example.com');
    const val = result.fields.content.value;
    assert.ok(typeof val === 'string', 'must return a string, not hang or throw');
    assert.ok(/REAL TAIL CONTENT/.test(val), 'tail content must survive junk node flood');
    assert.ok(!/<script/i.test(val), 'script tag must be stripped');
    assert.ok(!/<style/i.test(val), 'style tag must be stripped');
  });
});
