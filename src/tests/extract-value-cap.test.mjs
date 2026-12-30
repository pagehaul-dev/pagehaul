// SPDX-License-Identifier: MIT
// ─── Extract Value Cap (F26 pin) ─────────────────────────────────────────────
// Verifies that extractStructured caps field values at MAX_EXTRACT_VALUE_BYTES
// with a [truncated] suffix, and that small fields pass uncapped.
// why: selector length was capped (200 chars) but values weren't — a youtube
// 2-field extract returned 1,530,291 chars when the selector matched a container
// (F26, v4 campaign).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractStructured } from '../lib/extract.mjs';
import { MAX_EXTRACT_VALUE_BYTES } from '../lib/constants.mjs';

// why: a <div class="container"> with enough repeated text to exceed 1MB
function makeHugeHtml(targetBytes) {
  const para =
    'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. ';
  const repeats = Math.ceil(targetBytes / para.length);
  return `<!DOCTYPE html><html><body>
    <h1 class="title">Short Title</h1>
    <div class="container">${'<p>' + para.repeat(repeats) + '</p>'}</div>
  </body></html>`;
}

describe('F26: extractStructured caps field values (F26 pin)', () => {
  it('huge field (>1MB) is truncated with [truncated] suffix', () => {
    // why: 1.5MB container — the youtube-class failure shape
    const html = makeHugeHtml(1_500_000);
    const result = extractStructured(html, 'bigfield=div.container|text', 'http://example.com');
    const val = result.fields.bigfield?.value;
    assert.ok(typeof val === 'string', 'field must be a string');
    assert.ok(
      val.length <= MAX_EXTRACT_VALUE_BYTES + 20, // +20 for ' [truncated]' suffix
      `capped value length ${val.length} must be ≤ ${MAX_EXTRACT_VALUE_BYTES} + suffix`,
    );
    assert.ok(
      val.endsWith('[truncated]'),
      `value must end with [truncated] — got suffix: "${val.slice(-20)}"`,
    );
  });

  it('small field (<10KB) passes uncapped', () => {
    // why: a normal article field must not be truncated
    const html = `<!DOCTYPE html><html><body>
      <h1 class="title">Normal Article Title</h1>
      <div class="body"><p>This is a normal article with maybe 5KB of text. ${'word '.repeat(500)}</p></div>
    </body></html>`;
    const result = extractStructured(html, 'article=div.body|text', 'http://example.com');
    const val = result.fields.article?.value;
    assert.ok(typeof val === 'string', 'field must be a string');
    assert.ok(!val.includes('[truncated]'), 'small field must not be truncated');
    assert.ok(val.length > 100, 'small field must have content');
  });

  it('field at exactly the cap passes uncapped', () => {
    // why: the gate is `>` the cap — exactly MAX_EXTRACT_VALUE_BYTES bytes must survive.
    const html = `<!DOCTYPE html><html><body>
      <div class="container">${'x'.repeat(MAX_EXTRACT_VALUE_BYTES)}</div>
    </body></html>`;
    const result = extractStructured(html, 'bigfield=div.container|text', 'http://example.com');
    const val = result.fields.bigfield?.value;
    assert.strictEqual(
      val,
      'x'.repeat(MAX_EXTRACT_VALUE_BYTES),
      'exactly-at-cap value must be untouched',
    );
    assert.ok(!val.includes('[truncated]'));
  });

  it('truncates at a UTF-8 byte boundary without splitting a surrogate pair', () => {
    // why: 262,145 emojis = 262,145 UTF-16 units (under the 1,048,576-unit .length check)
    // but 1,048,580 UTF-8 bytes (over the 1,048,576-byte cap). The OLD code compared
    // .length and sliced by units — so it neither truncated nor could it slice safely:
    // the new code must cap at whole code points and never leave a lone surrogate.
    const html = `<!DOCTYPE html><html><body>
      <div class="container">${'😀'.repeat(262_145)}</div>
    </body></html>`;
    const result = extractStructured(html, 'bigfield=div.container|text', 'http://example.com');
    const val = result.fields.bigfield?.value;
    assert.ok(typeof val === 'string', 'field must be a string');
    assert.ok(
      val.endsWith('[truncated]'),
      `over-cap multibyte value must be truncated, got tail: "${val.slice(-30)}"`,
    );
    const core = val.slice(0, -' [truncated]'.length);
    assert.strictEqual(
      core.length,
      524_288,
      `cut must land on whole emojis (no split surrogate pair): 262_144 emojis × 2 units = 524_288 units, got ${core.length}`,
    );
    assert.strictEqual(
      Buffer.byteLength(core),
      MAX_EXTRACT_VALUE_BYTES,
      'core must be exactly at the byte cap',
    );
    assert.ok(
      Buffer.byteLength(val) <= MAX_EXTRACT_VALUE_BYTES + Buffer.byteLength(' [truncated]'),
      `total ${Buffer.byteLength(val)} bytes must be at most cap + suffix`,
    );
    // no UNPAIRED surrogate: every high surrogate must be followed by its low half
    let unpaired = false;
    for (let i = 0; i < core.length; i++) {
      const c = core.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const lo = core.charCodeAt(i + 1);
        if (lo < 0xdc00 || lo > 0xdfff) {
          unpaired = true;
          break;
        }
        i++; // skip the low half of this valid pair
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        unpaired = true;
        break; // low surrogate without a high half
      }
    }
    assert.ok(!unpaired, 'truncated core must contain no unpaired surrogate');
  });

  it('MAX_EXTRACT_VALUE_BYTES constant is 1MB by default', () => {
    assert.strictEqual(MAX_EXTRACT_VALUE_BYTES, 1_048_576);
  });
});
