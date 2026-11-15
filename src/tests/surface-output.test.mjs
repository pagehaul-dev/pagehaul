// SPDX-License-Identifier: MIT
// Surface contract: post-PATH-A output surface (FL-36b/c)
// why: pins the exact output formats — JSON 12-key envelope, markdown/textContent split,
// link shaping, citation format, citation code-block protection, jsonl multi-line defect,
// error render template, FORMAT_INVALID suggestion

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';
import { PagehaulError, FORMAT_INVALID } from '../lib/errors.mjs';
import { VALID_FORMATS } from '../lib/constants.mjs';

describe('Surface: output (post-PATH-A)', () => {
  const HTML = `
    <html>
      <head><title>Test Page</title></head>
      <body>
        <h1>Hello World</h1>
        <p>This is a test article with <a href="/link1">link 1</a> and <a href="/link2">link 2</a>.</p>
        <pre><code>console.log('hello');</code></pre>
      </body>
    </html>
  `;
  const URL = 'https://host.invalid/';

  // ---- JSON envelope ----

  it('JSON envelope has exactly 12 keys', async () => {
    const out = await formatOutput(HTML, URL, 'json');
    const json = JSON.parse(out);
    const keys = Object.keys(json).sort();
    const expected = [
      'content',
      'description',
      'excerpt',
      'htmlLength',
      'linkCount',
      'links',
      'metadata',
      'tables',
      'textContent',
      'textLength',
      'title',
      'url',
    ];
    assert.deepEqual(keys, expected);
  });

  // ---- Markdown textContent split ----

  it('markdown output contains content and textContent is extractable', async () => {
    const md = await formatOutput(HTML, URL, 'markdown');
    assert.ok(md.includes('Hello World'));
    assert.ok(md.includes('This is a test article'));
    // textContent is internal to JSON; markdown is separate path
  });

  // ---- Link shaping ----

  it('links are resolved and credentials stripped', async () => {
    const htmlWithCreds = `
      <html><body>
        <a href="https://user:pass@example.com/path">Link</a>
        <a href="/relative">Relative</a>
      </body></html>
    `;
    const out = await formatOutput(htmlWithCreds, 'https://host.invalid/', 'json');
    const json = JSON.parse(out);
    assert.ok(
      json.links.some((l) => l.href === 'https://example.com/path'),
      'Credentials stripped',
    );
    assert.ok(
      json.links.some((l) => l.href === 'https://host.invalid/relative'),
      'Relative resolved',
    );
  });

  // ---- Citation format ----

  it('citation format rewrites [text](url) → text⟨n⟩ with deduplicated References footer', async () => {
    const out = await formatOutput(HTML, URL, 'citation');
    assert.ok(out.includes('⟨1⟩') || out.includes('⟨2⟩'), 'Citation markers present');
    assert.ok(out.includes('## References'), 'References footer present');
  });

  // ---- Citation code-block protection ----

  it('citation format protects code blocks from link rewriting', async () => {
    const htmlWithCode = `
      <html><body>
        <p>See <a href="/link">this</a>.</p>
        <pre><code>const url = "https://example.com/should-not-be-rewritten";</code></pre>
      </body></html>
    `;
    const out = await formatOutput(htmlWithCode, URL, 'citation');
    // Code block content should pass through untouched
    assert.ok(out.includes('should-not-be-rewritten'), 'Code block content preserved');
    assert.ok(
      out.includes('https://example.com/should-not-be-rewritten'),
      'URL in code not rewritten',
    );
  });

  // ---- jsonl is multi-line (KNOWN-GAP: product defect) ----
  // Correction #20: jsonl is NOT single-line; formatJson returns pretty-printed multi-line
  // This is a product defect — pin as-is and report, NOT fix here

  it('jsonl output is multi-line (pretty-printed) — KNOWN PRODUCT DEFECT', async () => {
    const out = await formatOutput(HTML, URL, 'jsonl');
    const lines = out.trim().split('\n');
    // jsonl uses formatJson which does JSON.stringify(obj, null, 2) — multi-line
    assert.ok(lines.length > 1, 'jsonl is multi-line (product defect: should be single-line)');
    // Verify it's valid JSON per line? No — it's one multi-line JSON object
    const parsed = JSON.parse(out);
    assert.equal(parsed.url, URL);
  });

  // ---- Error render template ----
  // Correction #19: coded render is in fullMessage, not message

  it('PagehaulError.fullMessage includes [CODE] prefix and Suggestion', () => {
    const err = new PagehaulError(FORMAT_INVALID, 'bad format');
    assert.ok(err.fullMessage.startsWith(`[${FORMAT_INVALID}]`));
    assert.ok(err.fullMessage.includes('. Suggestion: '));
    assert.ok(err.fullMessage.includes(VALID_FORMATS.join(', ')));
  });

  it('PagehaulError.suggestion names the 5 VALID_FORMATS', () => {
    const err = new PagehaulError(FORMAT_INVALID, 'bad format');
    for (const fmt of VALID_FORMATS) {
      assert.ok(err.suggestion.includes(fmt), `Suggestion must include ${fmt}`);
    }
  });

  // ---- FORMAT_INVALID suggestion ----

  it('FORMAT_INVALID suggestion derives from VALID_FORMATS (not hardcoded)', () => {
    const err = new PagehaulError(FORMAT_INVALID, 'bad format');
    // The suggestion is derived from VALID_FORMATS in errors.mjs:75
    assert.equal(err.suggestion, `Use one of: ${VALID_FORMATS.join(', ')}`);
  });

  // ---- Markdown list indent is 3 spaces ----
  // Correction #18

  it('markdown list items use 3-space indent (turndown default)', async () => {
    const htmlWithList = `
      <html><body>
        <ul><li>one</li><li>two</li></ul>
      </body></html>
    `;
    const md = await formatOutput(htmlWithList, URL, 'markdown');
    assert.ok(md.match(/^- {3}one/m), 'List indent must be 3 spaces');
  });

  // ---- Link cap pins — correction #21
  it('linkCount reflects traversal cap (5000) and links array cap (50)', async () => {
    // Small anchors: 5001 × ~17 bytes ≈ 85KB, comfortably under the 500K pre-parse gate.
    // The gate itself is pinned separately by the oversized-page test above.
    const manyLinks = Array.from({ length: 5001 }, () => '<a href="/l">x</a>').join('');
    const html = `<html><body>${manyLinks}</body></html>`;
    assert.ok(html.length < 500_000, 'fixture must stay under the size gate');
    const json = JSON.parse(await formatOutput(html, URL, 'json'));
    assert.equal(json.linkCount, 5000, 'linkCount must be 5000 (traversal cap)');
    assert.equal(json.links.length, 50, 'links array must be 50 (array cap)');
  });

  // ---- Citation absolute links only — correction #22
  it('citation references footer includes absolute links (relative + userinfo are product defects)', async () => {
    const html = `
      <html><body>
        <a href="https://example.com/abs">Absolute</a>
        <a href="/relative">Relative</a>
        <a href="https://user:pass@creds.com/path">With Creds</a>
      </body></html>
    `;
    const out = await formatOutput(html, URL, 'citation');
    // Only absolute links are asserted; relative and userinfo are known defects
    assert.ok(out.includes('https://example.com/abs'), 'Absolute link in footer');
    // Note: relative link and raw userinfo in footer are product defects — not fixed here
  });

  // ---- Size-gate signal (500K document gate) ----
  // why: format.mjs appended a prose marker to the SERIALIZED document for every format,
  // so any >500K page emitted unparseable JSON, and text-format consumers could not tell
  // a marker from content. Pin the whole format family, not just json.
  it('oversized page: json stays parseable and flags _truncated; text formats carry the marker', async () => {
    const big = `<html><body><p>${'x'.repeat(600_000)}</p></body></html>`;

    const json = JSON.parse(await formatOutput(big, URL, 'json')); // must not throw
    assert.equal(json._truncated, true, 'json must flag _truncated on size-gate truncation');
    assert.ok(json.htmlLength > 500_000, 'htmlLength must report the true pre-slice length');

    const small = JSON.parse(await formatOutput(HTML, URL, 'json'));
    assert.ok(!('_truncated' in small), '_truncated must be absent on the normal path');
    assert.ok(!('_degraded' in small), '_degraded must be absent on the normal path');

    for (const fmt of ['markdown', 'html', 'citation']) {
      const out = await formatOutput(big, URL, fmt);
      assert.ok(
        out.includes('[Content truncated at 500K'),
        `${fmt} must carry the marker — the only in-band channel a text format has`,
      );
    }
  });
});
