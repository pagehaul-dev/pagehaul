// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml } from '../../lib/format.mjs';

describe('adversarial: injection vectors', () => {
  it('template injection in text content is inert', () => {
    const payloads = [
      '<p>${7*7}</p>',
      '<p>{{constructor.constructor("return this")()}}</p>',
      '<p>#{7*7}</p>',
      '<p>%{7*7}</p>',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      assert.ok(!result.includes('49'), `template not evaluated: ${input}`);
      assert.ok(result.length > 0, `produces output: ${input}`);
    }
  });

  it('SQL-like payloads in text survive as inert text', () => {
    const payloads = [
      "<p>1' OR '1'='1</p>",
      "<p>'; DROP TABLE users; --</p>",
      '<p>1 UNION SELECT * FROM passwords</p>',
      '<p>" OR ""="</p>',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      // SQL in HTML text is inert — just verify no crash and output exists
      assert.ok(typeof result === 'string', `no crash: ${input.slice(0, 30)}`);
      assert.ok(result.length > 0, `non-empty: ${input.slice(0, 30)}`);
    }
  });

  it('no executable script tags in output', () => {
    const inputs = [
      '<script>alert(document.cookie)</script>',
      '<img src=x onerror=alert(1)>',
      '<svg onload=alert(1)>',
      '<body onload=alert(1)>',
      '<iframe src="javascript:alert(1)">',
      '<object data="javascript:alert(1)">',
      '<embed src="javascript:alert(1)">',
      '<input onfocus=alert(1) autofocus>',
      '<marquee onstart=alert(1)>',
      '<video><source onerror=alert(1)>',
      '<details open ontoggle=alert(1)>',
      '<a href="javascript:alert(1)">click</a>',
    ];
    for (const input of inputs) {
      const result = cleanHtml(input);
      assert.ok(!/<script/i.test(result), `no script: ${input.slice(0, 30)}`);
      assert.ok(!/onerror/i.test(result), `no onerror: ${input.slice(0, 30)}`);
      assert.ok(!/onload/i.test(result), `no onload: ${input.slice(0, 30)}`);
      assert.ok(!/javascript:/i.test(result), `no javascript: URI: ${input.slice(0, 30)}`);
    }
  });

  it('prototype pollution via params does not affect cleanHtml', () => {
    const victim = {};
    // Attempt pollution via Object.prototype
    const malicious = '<p><img src=x onerror="Object.prototype.polluted=true"></p>';
    const result = cleanHtml(malicious);
    assert.ok(typeof result === 'string');
    assert.ok(!('polluted' in victim), 'prototype not polluted');
    // Cleanup in case of partial pollution
    delete Object.prototype.polluted;
  });

  it('XSS via attribute injection is stripped', () => {
    const inputs = [
      '<p class="x" onclick="alert(1)">text</p>',
      '<a href="https://safe.com" onclick="evil()">link</a>',
      '<img src="ok.jpg" onerror="steal()" alt="pic">',
      '<div style="background:url(javascript:alert(1))">box</div>',
    ];
    for (const input of inputs) {
      const result = cleanHtml(input);
      assert.ok(!/onclick/i.test(result), `onclick stripped: ${input.slice(0, 40)}`);
      assert.ok(!/onerror/i.test(result), `onerror stripped: ${input.slice(0, 40)}`);
    }
  });

  it('data URI payloads in img src are stripped or sanitized', () => {
    const input = '<img src="data:text/html,<script>alert(1)</script>">';
    const result = cleanHtml(input);
    assert.ok(!result.includes('<script'), 'data URI script removed');
  });

  it('polyglot payloads do not escape sanitization', () => {
    const input =
      'jaVasCript:/*-/*`/*\\`/*\'/*"/**/(/* */oNcliCk=alert() )//</stYle/</titLe/</teXtarEa/</scRipt/--!>\\x3csVg/<sVg/oNloAd=alert()//>\\x3e';
    const result = cleanHtml(input);
    // Executable vectors are removed: Pass 1 strips on* attributes + bad schemes;
    // Pass 3 unwraps non-allowed tags (script, svg, iframe, object, embed...).
    assert.ok(!/<script/i.test(result), 'no script tags');
    assert.ok(!/<svg/i.test(result), 'no svg elements');
    assert.ok(!/<iframe/i.test(result), 'no iframe elements');
    assert.ok(!/onload/i.test(result), 'no onload attribute');
    // Inert text remnants (alert(), oNcliCk=, jaVasCript:) are plain text — not executable.
    // Stripping them from all text nodes (old Pass 0) corrupted ordinary prose about JS;
    // they are harmless outside attribute/tag/URL contexts.
  });
});
