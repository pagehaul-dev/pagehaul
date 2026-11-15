// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';

// Minimal HTML that triggers the degraded fallback (large page + empty readability output)
// We construct a 600KB+ page with only control/ANSI characters in body text
// Padding is placed in <script> tags which are stripped by cleanHtmlFrom$, simulating
// real pages where size comes from scripts/styles/ads that get removed.
function buildDegradedHtml(bodyText) {
  const head = '<html><head><title>Test</title></head><body>';
  const tail = '</body></html>';
  // Pad to > 500KB to trigger H3 guard - use script tags that get stripped
  const scriptPadding =
    '<script>' +
    'x'.repeat(510_000 - head.length - tail.length - bodyText.length - 16) +
    '</script>';
  return head + bodyText + scriptPadding + tail;
}

describe('degraded fallback strips control chars and ANSI', () => {
  const formats = ['markdown', 'html', 'json', 'citation'];

  for (const fmt of formats) {
    describe(fmt, () => {
      it('strips OSC-8 hyperlink from degraded fallback', async () => {
        // OSC-8: \x1b]8;;https://evil.com\x1b\\link text\x1b]8;;\x1b\\
        // Use a DIFFERENT URL than the source URL to avoid false positives in json format
        const html = buildDegradedHtml('\x1b]8;;https://evil.com\x1b\\secret link\x1b]8;;\x1b\\');
        const result = await formatOutput(html, 'https://example.com', fmt, {});
        // The hyperlink escape and URL should be gone; plain text may remain
        assert(!result.includes('\x1b]8;'), `OSC-8 leaked in ${fmt}`);
        assert(!result.includes('https://evil.com'), `OSC-8 URL leaked in ${fmt}`);
      });

      it('strips OSC-52 clipboard from degraded fallback', async () => {
        // OSC-52: \x1b]52;c;base64data\x1b\\
        const html = buildDegradedHtml('\x1b]52;c;c2VjcmV0\x1b\\');
        const result = await formatOutput(html, 'https://example.com', fmt, {});
        assert(!result.includes('\x1b]52;'), `OSC-52 leaked in ${fmt}`);
        assert(!result.includes('c2VjcmV0'), `OSC-52 payload leaked in ${fmt}`);
      });

      it('strips C0 controls (except tab/newline) from degraded fallback', async () => {
        // \x00-\x08, \x0b-\x0c, \x0e-\x1f, \x7f-\x9f
        const controls =
          '\x00\x01\x02\x03\x04\x05\x06\x07\x08\x0b\x0c\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f\x7f\x80\x81\x82\x83\x84\x85\x86\x87\x88\x89\x8a\x8b\x8c\x8d\x8e\x8f\x90\x91\x92\x93\x94\x95\x96\x97\x98\x99\x9a\x9b\x9c\x9d\x9e\x9f';
        const html = buildDegradedHtml(controls);
        const result = await formatOutput(html, 'https://example.com', fmt, {});
        // All control chars should be stripped
        for (const ch of controls) {
          assert(!result.includes(ch), `Control char ${ch.charCodeAt(0)} leaked in ${fmt}`);
        }
      });

      it('normalizes whitespace in degraded fallback (tabs/newlines become spaces)', async () => {
        // Degraded fallback uses replace(/\s+/g, ' ') which normalizes all whitespace
        // why: this fixture IS the H3 case (tiny anchor text + 510K of script padding), so the
        // degraded arm fires for every format and appends the 500K marker. The marker is a tested
        // feature with its own pin, not content — strip it before asserting on whitespace, or the
        // marker's own "\n\n" reads as a preserved newline.
        const MARKER = /\n\n\[Content truncated at 500K[^\]]*\]$/;
        const html = buildDegradedHtml('col1\tcol2\ncol3\tcol4');
        const result = (await formatOutput(html, 'https://example.com', fmt, {})).replace(
          MARKER,
          '',
        );
        // Extract content portion based on format
        let content;
        if (fmt === 'json') {
          // JSON: parse and get content field
          const parsed = JSON.parse(result);
          content = parsed.content || '';
        } else {
          // markdown/citation/html: content is after the first blank line (after title) when the
          // formatter produced anything at all; the degraded arm produces a single unbroken run.
          const lines = result.split('\n');
          // Find first empty line after title, content starts after
          let startIdx = 0;
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].trim() === '' && i > 0) {
              startIdx = i + 1;
              break;
            }
          }
          content = lines.slice(startIdx).join('\n');
        }
        // Whitespace should be normalized to spaces in the content
        assert(
          content.includes('col1 col2 col3 col4'),
          `Whitespace not normalized in ${fmt}: ${content.slice(0, 50)}`,
        );
        // Original tabs and newlines should be gone from content
        assert(!content.includes('\t'), `Tab preserved in ${fmt}`);
        assert(!content.includes('\n'), `Newline preserved in ${fmt}`);
      });

      it('strips CSI sequences from degraded fallback', async () => {
        // CSI: \x1b[31mred\x1b[0m
        const html = buildDegradedHtml('\x1b[31mred text\x1b[0m');
        const result = await formatOutput(html, 'https://example.com', fmt, {});
        assert(!result.includes('\x1b['), `CSI leaked in ${fmt}`);
        // Text content may remain
        assert(result.includes('red text'), `Text lost in ${fmt}`);
      });
    });
  }

  // why: the H3 guard could never fire because `bodyTextLen` was measured on the text AFTER the
  // 57-char marker was appended, making `bodyTextLen < 50` impossible on exactly the >500K pages
  // the guard exists for. Asserting only `includes(marker)` would have passed with AND without the
  // fix — the normal path appends the same marker — so the pin asserts something only the degraded
  // arm produces. Measured 2026-11-15: normal path starts "# Test" and is 76 chars.
  it('H3 degraded guard fires on an oversized page with little extractable text', async () => {
    const out = await formatOutput(
      buildDegradedHtml('<p>hello world</p>'),
      'https://example.com',
      'markdown',
      {},
    );
    assert.ok(out.startsWith('hello world'), 'degraded arm returns raw body text');
    assert.ok(!out.includes('# Test'), 'degraded arm returns raw body text, not formatter output');
    assert.ok(
      out.includes('[Content truncated at 500K'),
      'degraded arm must still carry the marker',
    );
  });

  // why: `.text()` includes <script> bodies, so this arm once emitted 5000 chars of the page's
  // minified JS (and any inline JSON blob) — the very payload cleanHtmlFrom$ exists to strip. The
  // old pin asserted `out.length > 5000`, which only passed BECAUSE of that leak.
  it('H3 degraded arm does not emit <script>/<style> source as content', async () => {
    const html = buildDegradedHtml('<p>hello world</p>').replace(
      '</body>',
      '<style>.a{color:red}</style></body>',
    );
    const out = await formatOutput(html, 'https://example.com', 'markdown', {});
    assert.ok(!/x{100}/.test(out), 'script body leaked into degraded output');
    assert.ok(!out.includes('color:red'), 'style body leaked into degraded output');
  });
});
