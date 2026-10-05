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

  it('SEC-202: CSS expression injection via style attribute', async () => {
    // why NESTED: this payload used to sit at depth 1 (body > div) and passed for the
    // wrong reason. Under happy-dom, DOMPurify enforces NEITHER ALLOWED_TAGS NOR
    // ALLOWED_ATTR — it unwraps a LONE top-level node to its text (depth 1) and
    // returns anything nested >=2 deep completely untouched. So a depth-1 payload is
    // discarded by happy-dom, not sanitized, and the assertion below was green while
    // proving nothing about the shape a real page has. Real scraped pages are always
    // nested; this is depth 3. Verified 2026-10-05: at depth 1 the assertion passed,
    // at depth 3 the identical vector shipped `style="background:expression(...)"`
    // intact through the real formatOutput() path.
    //
    // The loop is the SIBLING FAMILY, not this one call-site: every vector that only
    // the (previously inert) allowlist could have removed, at production depth.
    const wrap = (payload) =>
      `<html><head><title>t</title></head><body><div id="content"><main>${payload}</main></div></body></html>`;
    const CASES = [
      [
        '<base> retargets every relative URL (the live defect)',
        '<base href="https://evil.example/">',
        /<base/i,
      ],
      ['style attribute', '<p style="background:expression(alert(1))">t</p>', /style=/i],
      ['CSS expression() payload', '<p style="width:expression(alert(1))">t</p>', /expression/i],
      ['ping= beacon', '<a href="/x" ping="https://track.example/">t</a>', /ping=/i],
      ['data-* attribute (ALLOW_DATA_ATTR:false)', '<p data-x="1">t</p>', /data-x/i],
      ['non-allowlisted tag <marquee>', '<marquee>t</marquee>', /<marquee/i],
      ['non-allowlisted tag <blink>', '<blink>t</blink>', /<blink/i],
    ];
    for (const [label, payload, forbidden] of CASES) {
      const result = await formatOutput(wrap(payload), 'https://example.com', 'html');
      assert.ok(
        !forbidden.test(result),
        `${label}: ${forbidden} survived --format=html output at production depth.\n  output: ${result}`,
      );
    }
  });

  it('SEC-202b: allowlist enforcement must PRESERVE content, not delete it', async () => {
    // why this arm exists: the first implementation of the fix removed every element not
    // in ALLOWED_TAGS — and <html>/<head>/<body>/<title> are NOT in that list, so it
    // returned the EMPTY STRING for every realistic page. A security fix that silently
    // destroys all scraped content is worse than the defect it closes. Enforcement must
    // UNWRAP a non-allowed element (keep its children), never remove the subtree.
    //
    // This is the control arm for SEC-202: if the forbidden-token assertions pass because
    // output is empty, they pass for the wrong reason.
    const html =
      '<html><head><title>t</title></head><body><div id="content"><main>' +
      '<h1>Head</h1><p>Body <a href="/rel">link</a></p>' +
      '<marquee>inner text</marquee><base href="https://evil.example/">' +
      '<p style="color:red" ping="https://track.example/">styled</p>' +
      '</main></div></body></html>';
    const result = await formatOutput(html, 'https://example.com', 'html');

    // content preserved
    assert.ok(result.includes('Head'), 'heading text must survive');
    assert.ok(result.includes('Body'), 'paragraph text must survive');
    assert.ok(result.includes('link'), 'anchor text must survive');
    assert.ok(
      /<a[^>]*href="\/rel"/.test(result),
      'relative href must survive — this is what <base> would hijack',
    );
    assert.ok(
      result.includes('inner text'),
      'text inside a non-allowed tag must survive via unwrap',
    );
    assert.ok(result.includes('styled'), 'text inside an attribute-stripped tag must survive');
    // structure preserved
    assert.ok(result.includes('<h1>'), 'allowlisted structural tags must survive');
    assert.ok(result.includes('<p>'), 'allowlisted <p> must survive');
    assert.ok(result.includes('<main'), '<main> is structural and must survive');
    // vectors gone
    assert.ok(!/<base/i.test(result), '<base> must be removed');
    assert.ok(!/style=/i.test(result), 'style= must be removed');
    assert.ok(!/ping=/i.test(result), 'ping= must be removed');
    assert.ok(!/<marquee/i.test(result), '<marquee> must be unwrapped');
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
