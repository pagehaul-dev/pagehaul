// SPDX-License-Identifier: MIT
// ─── Format pipeline hardening pins (Task 9) ──────────────────────────────────
// Pins the three remnants fixed in format-pipeline.mjs:
//   1. data: URIs are skipped in _extractLinks (SSRF-adjacent: data: URIs can
//      carry executable content; they must not appear in the links array).
//   2. \x00TX: / \x00JS: passthroughs pass the 500K gate before returning;
//      machine formats (json/jsonl) get no prose marker (would corrupt JSON).
//   3. _sizeGateFired is computed AFTER selector scoping: a page >500K whose
//      selector matches a small fragment does NOT fire the gate (_truncated:false).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';

const MARKER = '\n\n[Content truncated at 500K — full source exceeds limit]';

describe('format pipeline — data: URI link filtering', () => {
  it('excludes data: URIs from JSON links array', async () => {
    const html =
      '<html><body>' +
      '<a href="data:text/html,<script>alert(1)</script>">evil</a>' +
      '<a href="https://example.com/safe">safe</a>' +
      '</body></html>';
    const out = await formatOutput(html, 'https://example.com', 'json');
    const parsed = JSON.parse(out);
    const hrefs = parsed.links.map((l) => l.href);
    assert.ok(hrefs.includes('https://example.com/safe'), 'safe link should be present');
    assert.ok(!hrefs.some((h) => h.startsWith('data:')), 'data: URI must not appear in links');
  });
});

describe('format pipeline — \\x00TX: passthrough 500K gate', () => {
  it('truncates oversized text and appends marker', async () => {
    const raw = 'x'.repeat(600_000);
    const out = await formatOutput('\x00TX:' + raw, 'https://example.com', 'markdown');
    assert.strictEqual(
      out.length,
      500_000 + MARKER.length,
      'output should be exactly 500K + marker',
    );
    assert.ok(out.endsWith(MARKER), 'output should end with truncation marker');
    assert.ok(!out.includes('\x00'), 'null byte should be stripped');
  });

  it('passes undersized text through untouched', async () => {
    const raw = 'small text';
    const out = await formatOutput('\x00TX:' + raw, 'https://example.com', 'markdown');
    assert.strictEqual(out, raw, 'undersized text should pass through unchanged');
  });
});

describe('format pipeline — \\x00JS: passthrough 500K gate', () => {
  it('truncates JSON for json format with no prose marker', async () => {
    const raw = JSON.stringify({ data: 'x'.repeat(600_000) });
    assert.ok(raw.length > 500_000, 'fixture must exceed 500K');
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'json');
    assert.strictEqual(out.length, 500_000, 'json passthrough should be exactly 500K');
    assert.ok(!out.includes(MARKER), 'json format must not get prose marker (would corrupt JSON)');
  });

  it('truncates JSON for markdown format with prose marker', async () => {
    const raw = JSON.stringify({ data: 'x'.repeat(600_000) });
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'markdown');
    assert.ok(out.endsWith(MARKER), 'non-json format should get truncation marker');
    assert.ok(out.includes('```json'), 'non-json format should keep json fence');
  });

  it('passes undersized JSON through untouched for json format', async () => {
    const raw = JSON.stringify({ hello: 'world' });
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'json');
    assert.strictEqual(out, raw, 'undersized JSON should pass through unchanged');
    assert.doesNotThrow(() => JSON.parse(out), 'undersized JSON output should parse');
  });
});

describe('format pipeline — _sizeGateFired after selector scoping', () => {
  it('does not fire gate when scoped fragment is <500K even if original >500K', async () => {
    const pad = 'x'.repeat(600_000);
    const html = `<html><body><div class="target">target content</div>${pad}</body></html>`;
    assert.ok(html.length > 500_000, 'fixture must exceed 500K');
    const out = await formatOutput(html, 'https://example.com', 'json', { selector: '.target' });
    const parsed = JSON.parse(out);
    assert.ok(!parsed._truncated, 'scoped fragment <500K must not set _truncated');
  });

  it('still fires gate when scoped fragment is >=500K', async () => {
    const pad = 'x'.repeat(600_000);
    const html = `<html><body><div class="target">${pad}</div></body></html>`;
    const out = await formatOutput(html, 'https://example.com', 'json', { selector: '.target' });
    const parsed = JSON.parse(out);
    assert.ok(parsed._truncated, 'scoped fragment >=500K must set _truncated');
  });
});

describe('format pipeline — markdown escaping: backslash first (CodeQL incomplete string escaping)', () => {
  it('escapes input backslash before backtick/bracket so it cannot neutralize the added escapes', async () => {
    const html =
      '<html><head><title>50\\% off\\` [deal]</title></head><body><article>Body text here.</article></html>';
    const out = await formatOutput(html, 'https://example.com', 'markdown');
    // FIXED: backslash doubled before %, then backtick escaped (odd backslashes before backtick).
    // BROKEN: single backslashes — an input backtick preceded by a backtick-neutralizing backslash
    //         would open an unescaped code span in the rendered markdown.
    assert.ok(
      out.includes('50\\\\% off\\\\\\` \\[deal\\]'),
      'backslash must be escaped before backtick/bracket in markdown title',
    );
  });
});

describe('format pipeline — JSON.parse pin for \\x00JS: passthrough', () => {
  it('valid JSON <=500K parses after passthrough', async () => {
    const raw = JSON.stringify({ ok: true, n: 42 });
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'json');
    const reparsed = JSON.parse(out);
    assert.strictEqual(reparsed.ok, true);
    assert.strictEqual(reparsed.n, 42);
  });
});
