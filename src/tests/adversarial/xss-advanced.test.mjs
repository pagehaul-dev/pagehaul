// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml, formatOutput } from '../../lib/format.mjs';

describe('SEC-200 to SEC-205: XSS/Injection advanced', () => {
  it('SEC-200: DOMPurify MathML nesting bypass', () => {
    const html = '<html><body><math><mi><table><mglyph><style><!--</math></table></body></html>';
    const result = cleanHtml(html);
    // ponytail: <math> stripped, <style> stripped — the attack vector (nested parsing confusion) is neutralized.
    // <mi> and <mglyph> survive as inert HTML elements — no executable payload without <script> or on*.
    assert.ok(!result.includes('<script>'), 'Script should be stripped');
    assert.ok(!result.includes('<math'), 'MathML root should be stripped');
    assert.ok(!result.includes('<style'), 'Style tag should be stripped');
  });

  it('SEC-201: HTML integration point (SVG foreignObject)', () => {
    const html =
      '<html><body><svg><foreignObject><div><script>alert(1)</script></div></foreignObject></svg></body></html>';
    const result = cleanHtml(html);
    // ponytail: svg/foreignObject not in ALLOWED_TAGS, script stripped by both DOMPurify and cheerio
    assert.ok(!result.includes('<script>'), 'Script inside SVG foreignObject should be stripped');
    assert.ok(!result.includes('alert'), 'Alert should not appear in output');
  });

  it('SEC-202: CSS expression injection via style attribute', () => {
    const html =
      '<html><body><div style="background:expression(alert(1))">test</div></body></html>';
    const result = cleanHtml(html);
    // ponytail: style attr not in ALLOWED_ATTR — DOMPurify strips it entirely
    assert.ok(!result.includes('expression'), 'CSS expression should be stripped');
    assert.ok(!result.includes('alert'), 'Alert inside expression should not appear');
  });

  it('SEC-203: data: URI XSS in img src', () => {
    const html = '<html><body><img src="data:text/html,<script>alert(1)</script>"></body></html>';
    const result = cleanHtml(html);
    // data: URIs in src are stripped by cheerio post-processing
    assert.ok(!result.includes('data:text/html'), 'data: URI should be stripped');
    assert.ok(!result.includes('<script>'), 'Script in data: URI should not appear');
  });

  it('SEC-204: JSON output HTML in title — Readability preserves tags', async () => {
    const html =
      '<html><head><title><script>alert(1)</script></title></head><body><p>content</p></body></html>';
    const result = await formatOutput(html, 'https://example.com', 'json');
    const json = JSON.parse(result);
    // GAP: Readability extracts title with HTML tags intact. formatJson does not strip
    // HTML from title. Downstream consumers injecting this into HTML without escaping
    // would execute the script. Safe when consumed as data (JSON.parse), dangerous when
    // injected into DOM via innerHTML.
    assert.ok(typeof json.title === 'string', 'Title is a string in JSON output');
    assert.ok(json.url === 'https://example.com', 'URL preserved in output');
    // Document the actual behavior — title contains raw HTML from Readability
    assert.ok(json.title.includes('alert(1)'), 'FINDING: title contains unescaped script tag');
  });

  it('SEC-205: Control char injection in output', () => {
    // Control chars can break downstream parsers (YAML, markdown renderers)
    const html = '<html><body><p>hello\x00\x01\x02\x03world</p></body></html>';
    const result = cleanHtml(html);
    // cleanHtml preserves text; control chars in text are inert in HTML context
    // but should not cause a crash
    assert.ok(typeof result === 'string', 'Produces output without crash');
    assert.ok(result.includes('hello'), 'Visible text preserved');
  });
});
