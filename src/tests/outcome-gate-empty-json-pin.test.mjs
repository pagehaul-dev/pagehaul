// SPDX-License-Identifier: MIT
// ─── Outcome Gate empty-JSON pin ────────────────────────────────────────────────
// Pin: empty / whitespace-only / heading-only JSON `content` fields must NOT pass
// the gate — they previously exited 0 as JSON but 1 as markdown (format-asymmetry
// bypass). Normalization mirrors Rule 5 (strip whole heading lines, collapse ws).
// assessFinalOutput is PURE SYNCHRONOUS — deterministic assertions only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assessFinalOutput } from '../lib/tier-decision.mjs';

describe('outcome gate — empty JSON content pin', () => {
  const cases = [
    ['empty content field', { content: '' }],
    ['whitespace-only content field', { content: '   ' }],
    ['newline-only content field', { content: '\n\n' }],
    ['heading-only content field', { content: '# Blocked' }],
  ];

  for (const [name, body] of cases) {
    it(`rejects JSON content:${name}`, () => {
      const envelope = JSON.stringify({ url: 'https://example.com', ...body });
      const result = assessFinalOutput(envelope, { tier: 'light', format: 'json' });
      assert.strictEqual(result.ok, false, `JSON ${name} must not pass the gate`);
      assert.strictEqual(result.reason, 'too-short');
    });
  }

  it('passes JSON with substantial content field', () => {
    const envelope = JSON.stringify({
      url: 'https://example.com/article',
      content: 'Real content paragraph with enough text to be substantive here.',
    });
    const result = assessFinalOutput(envelope, { tier: 'light', format: 'json' });
    assert.strictEqual(result.ok, true, 'Substantial JSON content must pass');
    assert.strictEqual(result.reason, null);
  });

  it('Rule 4b html gating: format=undefined html content does NOT pass via Rule 4b', () => {
    // Rule 4b now requires format === 'html'; undefined format → Rule 4b returns null.
    // Real prose still passes via Rule 5 (has words), so ok:true here is correct.
    const html = '<p>This is a real paragraph with thirty-plus chars of text</p>';
    const result = assessFinalOutput(html, { tier: 'ultralight' });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.reason, null);
  });

  it('Rule 4b html gating: format=html real article markup passes', () => {
    const html = `<html><body><article><p>${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(3)}</p></article></body></html>`;
    const result = assessFinalOutput(html, { tier: 'heavy', format: 'html' });
    assert.strictEqual(result.ok, true, 'Real HTML article must pass with format=html');
    assert.strictEqual(result.reason, null);
  });
});
