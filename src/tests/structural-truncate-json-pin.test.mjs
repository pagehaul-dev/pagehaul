// SPDX-License-Identifier: MIT
// ─── Structural JSON truncation pin (_structuralTruncateJson) ──────────────────
// why: slicing a SERIALIZED JSON document mid-string yields invalid JSON — the
// defect fixed in format.mjs. _structuralTruncateJson must always return valid,
// parseable JSON even when the payload must be cut well below maxBytes.
// Pin:
//   - always adds _truncated: true
//   - drops tables + links first, then empties textContent, then binary-searches
//     the widest content prefix whose serialized envelope fits under maxBytes
//   - never falls back to a raw string slice — output is always JSON.parse-able
// Scope boundary: _truncateJsonFields (title/description field caps) lives in
// mcp-tool-defs.mjs but is not exercised here; this pin covers only
// _structuralTruncateJson (re-exported intact via mcp-tools.mjs).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { _structuralTruncateJson } from '../lib/mcp-tools.mjs';

const base = {
  url: 'https://example.com/article',
  title: 'An Article',
  textContent: 'Real article body text. '.repeat(40),
  content: 'Real article body text. '.repeat(40),
  links: ['https://example.com/a', 'https://example.com/b'],
  tables: [
    ['col1', 'col2'],
    ['a', 'b'],
  ],
};

describe('_structuralTruncateJson structural truncation pin', () => {
  it('returns valid JSON with _truncated: true when input already fits', () => {
    const input = JSON.stringify(base);
    const out = _structuralTruncateJson(input, 1_000_000);
    assert.doesNotThrow(() => JSON.parse(out));
    const parsed = JSON.parse(out);
    assert.strictEqual(parsed._truncated, true, 'must set _truncated even when nothing is cut');
    assert.deepStrictEqual(parsed.content, base.content);
    assert.deepStrictEqual(parsed.textContent, base.textContent);
    assert.deepStrictEqual(parsed.links, base.links);
    assert.deepStrictEqual(parsed.tables, base.tables);
  });

  it('drops tables and links before cutting content', () => {
    const withLinks = {
      ...base,
      content: 'short',
      links: Array(500).fill('https://example.com/l'),
    };
    const out = _structuralTruncateJson(JSON.stringify(withLinks), 5_000);
    assert.doesNotThrow(() => JSON.parse(out));
    const parsed = JSON.parse(out);
    assert.deepStrictEqual(parsed.tables, []);
    assert.deepStrictEqual(parsed.links, []);
    assert.strictEqual(
      parsed.content,
      'short',
      'content untouched when dropping tables/links suffices',
    );
  });

  it('empties textContent before cutting content', () => {
    const big = { ...base, content: 'short', textContent: 'x'.repeat(100_000) };
    const out = _structuralTruncateJson(JSON.stringify(big), 5_000);
    assert.doesNotThrow(() => JSON.parse(out));
    const parsed = JSON.parse(out);
    assert.deepStrictEqual(parsed.tables, []);
    assert.deepStrictEqual(parsed.links, []);
    assert.strictEqual(parsed.textContent, '', 'textContent emptied before content is cut');
    assert.strictEqual(parsed.content, 'short', 'content untouched once textContent is empty');
  });

  it('binary-searches the widest content prefix that fits under maxBytes', () => {
    const big = { ...base, content: 'x'.repeat(2_000_000) };
    const maxBytes = 100_000;
    const out = _structuralTruncateJson(JSON.stringify(big), maxBytes);
    assert.doesNotThrow(() => JSON.parse(out));
    const parsed = JSON.parse(out);
    assert.strictEqual(parsed._truncated, true);
    assert.deepStrictEqual(parsed.tables, [], 'tables dropped once content must be cut');
    assert.ok(parsed.content.length < big.content.length, 'content must be shortened');
    assert.ok(big.content.startsWith(parsed.content), 'content must be a prefix of the original');
    assert.ok(
      Buffer.byteLength(out, 'utf8') <= maxBytes,
      `serialized output (${Buffer.byteLength(out, 'utf8')} B) must fit under ${maxBytes} B`,
    );
  });

  it('never falls back to a raw string slice — tiny cap still yields valid JSON', () => {
    const big = { ...base, content: 'x'.repeat(2_000_000) };
    const out = _structuralTruncateJson(JSON.stringify(big), 128);
    assert.doesNotThrow(() => JSON.parse(out));
    const parsed = JSON.parse(out);
    assert.strictEqual(parsed._truncated, true);
    assert.strictEqual(
      parsed.content,
      '',
      'content fully cut when even the envelope exceeds the cap',
    );
    // not a raw slice of the input
    assert.notEqual(out, JSON.stringify(big).slice(0, 128));
  });

  it('throws on invalid JSON input (fail-closed, no silent pass-through)', () => {
    assert.throws(() => _structuralTruncateJson('{not valid json', 1000), SyntaxError);
    assert.throws(() => _structuralTruncateJson('', 1000), SyntaxError);
  });

  it('is stable across repeated calls (does not re-slice a slice)', () => {
    const big = { ...base, content: 'x'.repeat(200_000) };
    const first = JSON.parse(_structuralTruncateJson(JSON.stringify(big), 50_000));
    const second = JSON.parse(_structuralTruncateJson(JSON.stringify(first), 50_000));
    assert.deepStrictEqual(
      first,
      second,
      're-truncating an already-truncated payload is idempotent',
    );
  });
});
