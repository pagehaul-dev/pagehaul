// SPDX-License-Identifier: MIT
// ─── Extract Value Cap (F26 pin) ─────────────────────────────────────────────
// Verifies that extractStructured caps field values at MAX_EXTRACT_VALUE_BYTES
// with a [truncated] suffix, and that small fields pass uncapped.
// why: selector length was capped (200 chars) but values weren't — a youtube
// 2-field extract returned 1,530,291 chars when the selector matched a container
// (F26, v4 campaign).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractStructured } from '../lib/extract.mjs';
import { MAX_EXTRACT_VALUE_BYTES } from '../lib/constants.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

  it('MAX_EXTRACT_VALUE_BYTES constant is 1MB by default', () => {
    assert.strictEqual(MAX_EXTRACT_VALUE_BYTES, 1_048_576);
  });
});
