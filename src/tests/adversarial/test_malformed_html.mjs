// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml } from '../../lib/format.mjs';

describe('adversarial: malformed HTML', () => {
  it('handles broken/nested tags without crashing', () => {
    const input = '<p>unclosed<div>nested</p></div>';
    const result = cleanHtml(input);
    assert.ok(typeof result === 'string', 'returns a string');
    assert.ok(result.length > 0, 'not empty');
  });

  it('strips nested script tags', () => {
    const input = '<script><script>alert(1)</script></script>';
    const result = cleanHtml(input);
    assert.ok(!result.includes('<script'), 'no script tags in output');
    assert.ok(!result.includes('alert'), 'no alert in output');
  });

  it('strips script tags with varying content', () => {
    const payloads = [
      '<script>document.cookie</script>',
      '<ScRiPt>alert(1)</ScRiPt>',
      '<script src="https://evil.com/xss.js"></script>',
      '<SCRIPT><!--\nalert(1)\n--></SCRIPT>',
    ];
    for (const input of payloads) {
      const result = cleanHtml(input);
      assert.ok(!/<script/i.test(result), `stripped: ${input.slice(0, 40)}`);
    }
  });

  it('handles null bytes without crashing', () => {
    const input = 'Hello\x00World\x00\x00Test';
    const result = cleanHtml(input);
    assert.ok(typeof result === 'string');
  });

  it('handles null bytes embedded in tags', () => {
    const input = '<p>line1\x00line2</p><div\x00>content</div>';
    const result = cleanHtml(input);
    assert.ok(typeof result === 'string');
  });

  it('decodes HTML entities properly', () => {
    const input = '<p>&amp; &lt; &gt; &quot; &#39; &#x41;</p>';
    const result = cleanHtml(input);
    assert.ok(result.includes('&'), 'ampersand decoded');
    assert.ok(result.includes('<'), 'less-than decoded');
    assert.ok(result.includes('>'), 'greater-than decoded');
    assert.ok(result.includes('"'), 'quote decoded');
    assert.ok(result.includes("'"), 'apostrophe decoded');
    assert.ok(result.includes('A'), 'hex entity decoded');
  });

  it('handles partial/malformed tags', () => {
    const inputs = [
      '<',
      '>',
      '<>',
      '</',
      '<//>',
      '<img',
      '</img',
      '<<>>',
    ];
    for (const input of inputs) {
      const result = cleanHtml(input);
      assert.ok(typeof result === 'string', `no crash on: ${input}`);
    }
  });

  it('handles tag soup without crashing', () => {
    const input = 'a<<b<c>><<d>>e</d></c></b>';
    const result = cleanHtml(input);
    assert.ok(typeof result === 'string');
  });

  it('handles CDATA sections', () => {
    const input = '<p>before</p><![CDATA[<script>alert(1)</script>]]><p>after</p>';
    const result = cleanHtml(input);
    assert.ok(!result.includes('<script'), 'CDATA script stripped');
    assert.ok(result.includes('before'), 'content preserved');
    assert.ok(result.includes('after'), 'content preserved');
  });

  it('handles conditional comments (IE hacks)', () => {
    const input = '<!--[if IE]><script>alert(1)</script><![endif]--><p>Normal content</p>';
    const result = cleanHtml(input);
    assert.ok(!result.includes('<script'), 'IE conditional script stripped');
    assert.ok(result.includes('Normal content'), 'content preserved');
  });

  it('handles malformed DOCTYPE', () => {
    const inputs = [
      '<!DOCTYPE>',
      '<!doctype html',
      '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN">',
    ];
    for (const input of inputs) {
      const result = cleanHtml(input);
      assert.ok(typeof result === 'string', `no crash on: ${input.slice(0, 30)}`);
    }
  });
});
