// SPDX-License-Identifier: MIT
// ─── Format pipeline hardening pins (Task 9) ──────────────────────────────────
// Pins the remnants fixed in format-pipeline.mjs:
//   1. data: URIs are skipped in _extractLinks (SSRF-adjacent: data: URIs can
//      carry executable content; they must not appear in the links array).
//   2. \x00TX: / \x00JS: passthroughs pass the 500K gate before returning;
//      machine formats (json/jsonl) get no prose marker (would corrupt JSON).
//   3. _sizeGateFired is computed AFTER selector scoping: a page >500K whose
//      selector matches a small fragment does NOT fire the gate (_truncated:false).
//   4. buildFrontMatter flattens root/nested/@graph JSON-LD, caps at 50 entries,
//      and omits structured_data when every item is junk.
//   5. Sentinel else-if chain: markdown \x00MD: keeps its own front matter, strips
//      ANSI/OSC, and never re-detects a nested \x00TX:/\x00JS:; jsonl re-serializes
//      to one line; the JS fence adapts to the longest backtick run.
//   6. _safeSlice export with cap <= 0 / no-op guards and surrogate-safe cuts at
//      500K in the TX, JS, MD, and main HTML gates.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';
import { _safeSlice } from '../lib/format-pipeline.mjs';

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

// Shared control-character fixtures built at runtime so no literal control,
// line-separator, or surrogate code point appears in this source.
const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const PAIR = String.fromCharCode(0xd83d, 0xde00);

describe('format pipeline — JSON-LD normalization in front matter', () => {
  const ldHtml = (ld) =>
    `<html><head><script type="application/ld+json">${ld}</script></head><body><p>Body text here.</p></body></html>`;

  it('flattens a root JSON-LD array and emits its entries', async () => {
    const out = await formatOutput(
      ldHtml(JSON.stringify([{ '@type': 'Article', headline: 'A' }])),
      'https://example.com',
      'markdown',
      { showMetadata: true },
    );
    assert.ok(out.includes('structured_data:'), 'should emit structured_data');
    assert.ok(out.includes('- type: "Article"'), 'should emit the Article type');
    assert.ok(out.includes('headline: "A"'), 'should emit the headline');
  });

  it('omits structured_data cleanly when every JSON-LD item is junk', async () => {
    const out = await formatOutput(
      ldHtml(JSON.stringify([null, 42, 'x', []])),
      'https://example.com',
      'markdown',
      { showMetadata: true },
    );
    assert.ok(!out.includes('structured_data:'), 'junk-only JSON-LD must omit structured_data');
    assert.ok(!out.includes('type: "unknown"'), 'must not emit an unknown placeholder');
  });

  it('filters non-string entries from an @type array', async () => {
    const out = await formatOutput(
      ldHtml(JSON.stringify([{ '@type': [123, null, 'Article'], headline: 'H' }])),
      'https://example.com',
      'markdown',
      { showMetadata: true },
    );
    assert.ok(out.includes('- type: "Article"'), 'should keep the string entry');
    assert.ok(!out.includes('type: "unknown"'), 'should not fall back to unknown');
  });

  it('strips U+2028/U+2029 from a @value headline without emitting raw separators', async () => {
    const out = await formatOutput(
      ldHtml(
        JSON.stringify([{ '@type': 'Article', headline: { '@value': `Hi${LS}There${PS}End` } }]),
      ),
      'https://example.com',
      'markdown',
      { showMetadata: true },
    );
    assert.ok(!out.includes(LS), 'must not emit U+2028');
    assert.ok(!out.includes(PS), 'must not emit U+2029');
    assert.ok(out.includes('headline: "Hi There End"'), 'should render the headline on one line');
  });

  it('unwraps a bare @graph container and emits its nodes without an unknown wrapper', async () => {
    const ld = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Article', headline: 'A' },
        { '@type': 'Organization', headline: 'O' },
      ],
    });
    const out = await formatOutput(ldHtml(ld), 'https://example.com', 'markdown', {
      showMetadata: true,
    });
    assert.ok(out.includes('- type: "Article"'), 'should emit the Article node');
    assert.ok(out.includes('- type: "Organization"'), 'should emit the Organization node');
    assert.ok(!out.includes('- type: "unknown"'), 'must not emit a container wrapper');
  });

  it('caps a huge JSON-LD array at 50 entries and finishes quickly', async () => {
    const items = Array.from({ length: 10_000 }, () => ({ '@type': 'Article', headline: 'H' }));
    const html = ldHtml(JSON.stringify(items));
    assert.ok(html.length < 500_000, 'fixture must stay under the 500K format gate');
    const started = Date.now();
    const out = await formatOutput(html, 'https://example.com', 'markdown', { showMetadata: true });
    const elapsed = Date.now() - started;
    const typeLines = out.split('\n').filter((l) => l.startsWith('  - type: "Article"')).length;
    assert.strictEqual(typeLines, 50, 'front matter must cap at 50 entries');
    assert.ok(elapsed < 5000, `should finish quickly (took ${elapsed}ms)`);
  });

  it('_normalizeLdHeadline keeps the 500-char cut surrogate-safe (no lone high surrogate)', async () => {
    // 499 'a' + a surrogate pair = 501 UTF-16 code units; the pair straddles the
    // 500-code-unit boundary. .slice(0,500) would leave a lone high surrogate;
    // _safeSlice must step back so the emitted headline is well-formed.
    const headline = 'a'.repeat(499) + PAIR;
    const out = await formatOutput(
      ldHtml(JSON.stringify([{ '@type': 'Article', headline }])),
      'https://example.com',
      'markdown',
      { showMetadata: true },
    );
    const m = out.match(/headline: "([^"]*)"/);
    assert.ok(m, 'structured_data headline should be emitted');
    assert.ok(m[1].isWellFormed(), 'emitted headline must not contain a lone surrogate');
    assert.strictEqual(m[1].length, 499, 'pair dropped at the 500-code-unit boundary');
  });
});

describe('format pipeline — \x00MD: markdown passthrough guards', () => {
  it('preserves leading YAML front matter without doubling it', async () => {
    const out = await formatOutput(
      '\x00MD:' + '---\ntitle: Test\n---\nBody text here.',
      'https://example.com',
      'markdown',
    );
    assert.ok(out.includes('---\ntitle: Test\n---\nBody text here.'));
    assert.strictEqual(out.split('\n').filter((l) => l === '---').length, 2);
  });

  it('strips ANSI CSI/OSC before the control-char strip', async () => {
    const out = await formatOutput(
      '\x00MD:' +
        '---\ntitle: T\n---\n' +
        ESC +
        '[31mred' +
        ESC +
        '[0m and ' +
        ESC +
        ']0;title' +
        BEL +
        'text',
      'https://example.com',
      'markdown',
    );
    assert.ok(!out.includes(ESC), 'ESC must be stripped');
    assert.ok(!out.includes('[31m'), 'CSI sequence must be stripped');
    assert.ok(!out.includes('0;title'), 'OSC payload must be stripped');
    assert.ok(out.includes('red') && out.includes('text'), 'content should survive');
  });

  it('truncates oversized markdown with the marker', async () => {
    const out = await formatOutput(
      '\x00MD:' + 'x'.repeat(600_000),
      'https://example.com',
      'markdown',
    );
    assert.strictEqual(out.length, 500_000 + MARKER.length);
    assert.ok(out.endsWith(MARKER));
    assert.ok(out.isWellFormed(), 'output must be well-formed');
  });

  it('does not re-detect a nested \x00JS: sentinel (no JSON fence)', async () => {
    const out = await formatOutput('\x00MD:\x00JS:{"a":1}', 'https://example.com', 'markdown');
    assert.ok(!out.includes('```json'), 'nested JS sentinel must not trigger the json fence');
    assert.ok(out.includes(' JS:'), 'nested null must be neutralized to a space');
  });
});

describe('format pipeline — sentinel ANSI stripping (TX/JS)', () => {
  it('strips ANSI/OSC from \x00TX: passthrough', async () => {
    const out = await formatOutput(
      '\x00TX:' + 'red' + ESC + '[0m ' + ESC + ']0;title' + BEL + 'text',
      'https://example.com',
      'markdown',
    );
    assert.strictEqual(out, 'red text');
    assert.ok(!out.includes(ESC));
    assert.ok(!out.includes('[0m'));
    assert.ok(!out.includes('0;title'));
  });

  it('strips ANSI/OSC embedded in \x00JS: markdown output', async () => {
    const raw = '{"text":"red' + ESC + '[0m ' + ESC + ']0;title' + BEL + 'text"}';
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'markdown');
    assert.ok(!out.includes(ESC), 'ESC must be stripped');
    assert.ok(!out.includes('[0m'), 'CSI sequence must be stripped');
    assert.ok(!out.includes('0;title'), 'OSC payload must be stripped');
    assert.ok(out.includes('red') && out.includes('text'), 'content should survive');
  });
});

describe('format pipeline — \x00JS: jsonl handling', () => {
  it('re-serializes valid JSON as a single line without a fence or marker', async () => {
    const raw = JSON.stringify({ a: 1, b: [1, 2] }, null, 2);
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'jsonl');
    assert.strictEqual(out, JSON.stringify(JSON.parse(raw)));
    assert.ok(!out.includes('```'), 'jsonl must not be fenced');
    assert.ok(!out.includes('\n'), 'jsonl must be single-line');
    assert.ok(!out.includes(MARKER), 'jsonl must not carry the truncation marker');
  });

  it('passes oversized jsonl through gated without a fence or marker', async () => {
    const raw = JSON.stringify({ data: 'x'.repeat(600_000) });
    assert.ok(raw.length > 500_000, 'fixture must exceed 500K');
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'jsonl');
    assert.strictEqual(out.length, 500_000);
    assert.ok(!out.includes(MARKER));
    assert.ok(!out.includes('```'));
  });
});

describe('format pipeline — \x00JS: dynamic fence for triple backticks', () => {
  it('uses an outer fence longer than the longest backtick run in the payload', async () => {
    const raw = JSON.stringify({ code: '```inner```' });
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'markdown');
    assert.ok(/^`{4,}json\n/.test(out), 'outer fence must be longer than the payload backtick run');
    assert.ok(out.endsWith('````'), 'closing fence must match the outer fence');
    assert.ok(out.includes('```inner```'), 'payload triple backticks must be preserved inside');
  });

  it('computes the fence from ANSI-stripped content so backticks cannot coalesce to close it early', async () => {
    // ESC[0m between backticks: stripped by _stripAnsi, the three backticks become
    // contiguous and would close a fence sized from the raw (escaped) payload.
    const raw = '`' + ESC + '[0m' + '`' + ESC + '[0m' + '`\nINJECTED';
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'markdown');
    assert.ok(/^`{4,}json\n/.test(out), 'outer fence must be >= 4 after ANSI strip');
    assert.ok(out.includes('```\nINJECTED'), 'sanitized content (coalesced backticks) preserved');
    assert.ok(out.endsWith('````'), 'closing fence matches the longer outer fence');
  });
});

describe('format pipeline — _safeSlice and surrogate-safe gates', () => {
  it('handles cap <= 0, empty input, and no-op caps', () => {
    assert.strictEqual(_safeSlice('', 10), '');
    assert.strictEqual(_safeSlice('abc', 0), '');
    assert.strictEqual(_safeSlice('abc', -1), '');
    assert.strictEqual(_safeSlice('hello', 100), 'hello');
    assert.strictEqual(_safeSlice('hello', 5), 'hello');
    assert.strictEqual(_safeSlice('hello', 4), 'hell');
  });

  it('avoids a lone surrogate at a 500K cut', () => {
    const sliced = _safeSlice('a'.repeat(499_999) + PAIR + 'b', 500_000);
    assert.strictEqual(sliced.length, 499_999);
    assert.ok(sliced.isWellFormed(), 'must not end with a lone high surrogate');
  });

  it('truncates \x00TX: without a lone surrogate', async () => {
    const raw = 'a'.repeat(499_999) + PAIR + 'b'.repeat(1000);
    const out = await formatOutput('\x00TX:' + raw, 'https://example.com', 'markdown');
    assert.ok(out.isWellFormed());
    assert.ok(out.startsWith('a'.repeat(499_999)));
    assert.ok(out.endsWith(MARKER));
  });

  it('truncates \x00JS: markdown without a lone surrogate', async () => {
    const raw = 'a'.repeat(499_999) + PAIR + 'b'.repeat(1000);
    const out = await formatOutput('\x00JS:' + raw, 'https://example.com', 'markdown');
    assert.ok(out.isWellFormed());
    assert.ok(out.endsWith(MARKER));
    assert.ok(out.includes('```json'));
  });

  it('truncates \x00MD: markdown without a lone surrogate', async () => {
    const raw = 'a'.repeat(499_999) + PAIR + 'b'.repeat(1000);
    const out = await formatOutput('\x00MD:' + raw, 'https://example.com', 'markdown');
    assert.ok(out.isWellFormed());
    assert.ok(out.startsWith('a'.repeat(499_999)));
    assert.ok(out.endsWith(MARKER));
  });

  it('truncates the main HTML gate without a lone surrogate', async () => {
    const html =
      '<html><body><p>' + 'a'.repeat(499_999 - 15) + PAIR + 'b'.repeat(1000) + '</p></body></html>';
    assert.ok(html.length > 500_000, 'fixture must exceed the main 500K gate');
    const out = await formatOutput(html, 'https://example.com', 'markdown');
    assert.ok(out.isWellFormed(), 'main-gate output must not contain a lone surrogate');
  });
});
