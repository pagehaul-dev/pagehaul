// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';

// SEC-AUDIT: mXSS regression tests — validate the full formatOutput pipeline
// (DOMPurify → cleanHtml → turndown) catches known mXSS vectors.
// These are regression tests, not new defenses — they lock down the current clean state.
// Important: cleanHtml-only vectors are already covered in format.test.mjs:432-525.
// This file focuses on vectors through the full formatOutput pipeline.

const URL = 'http://test.example.com';

// Helper: assert no dangerous content survived the pipeline
function assertClean(output, label) {
  const lower = output.toLowerCase();
  assert.ok(!lower.includes('alert('), `${label}: output contains alert()`);
  assert.ok(!lower.includes('javascript:'), `${label}: output contains javascript: URI`);
  assert.ok(!lower.includes('<script'), `${label}: output contains <script tag`);
  assert.ok(!lower.includes('<iframe'), `${label}: output contains <iframe tag`);
  assert.ok(!lower.includes('onerror='), `${label}: output contains onerror handler`);
  assert.ok(!lower.includes('onload='), `${label}: output contains onload handler`);
}

describe('mXSS regression — full formatOutput pipeline', () => {
  it('strips SVG onload handler', async () => {
    const out = await formatOutput(
      '<html><body><svg/onload=alert(1)></body></html>',
      URL,
      'markdown',
    );
    assertClean(out, 'svg/onload');
  });

  it('strips img onerror handler', async () => {
    const out = await formatOutput(
      '<html><body><img src=x onerror=alert(1)></body></html>',
      URL,
      'markdown',
    );
    assertClean(out, 'img onerror');
  });

  it('strips javascript: href', async () => {
    const out = await formatOutput(
      '<html><body><a href="javascript:alert(1)">click</a></body></html>',
      URL,
      'markdown',
    );
    assertClean(out, 'javascript: href');
    // Should still contain the link text
    assert.ok(out.includes('click'), 'link text preserved');
  });

  it('strips body onload handler', async () => {
    const out = await formatOutput(
      '<html><body onload=alert(1)><p>safe</p></body></html>',
      URL,
      'markdown',
    );
    assertClean(out, 'body onload');
    assert.ok(out.includes('safe'), 'content preserved');
  });

  it('strips iframe with javascript: src', async () => {
    const out = await formatOutput(
      '<html><body><iframe src="javascript:alert(1)"></iframe></body></html>',
      URL,
      'markdown',
    );
    assertClean(out, 'iframe js: src');
  });

  it('strips nested mXSS vector (math/svg/textarea chain)', async () => {
    // Known nested mXSS vector from DOMPurify test suite
    const mxss =
      '<math><mtext><table><mglyph><svg><mtext>' +
      '<textarea><a href="javascript:alert(1)">x</a></textarea></mtext>' +
      '</svg></mglyph></table></mtext></math>';
    const out = await formatOutput(`<html><body>${mxss}</body></html>`, URL, 'markdown');
    assertClean(out, 'nested mXSS');
  });

  it('strips data URI in img src', async () => {
    const out = await formatOutput(
      '<html><body><img src="data:text/html,<script>alert(1)</script>"></body></html>',
      URL,
      'markdown',
    );
    assertClean(out, 'data URI img');
  });

  // SEC-AUDIT: SITES×CHARS family loop for FL-01 + FL-33
  // Tests the tab/LF/CR scheme-probe bypass across all 4 guard sites:
  // 1. sanitize-html.mjs:149  (sanitizeHtml$ pass 1)
  // 2. format.mjs:_getTurndownInstance() stripDangerousUri for A.href
  // 3. format.mjs:_getTurndownInstance() stripDangerousUri for IMG.src
  // 4. format.mjs:formatJson() line 513
  // 5. format.mjs:_buildMarkdown() line 618
  // Each format output path exercises a different subset of these guards.
  const SCHEME_PROBE_CHARS = ['\t', '\n', '\r'];
  const SITES = [
    {
      name: 'A.href in markdown',
      html: '<a href="java{char}script:alert(1)">click</a>',
      check: (out) => out.includes('click') && !out.toLowerCase().includes('javascript:'),
    },
    {
      name: 'IMG.src in markdown',
      html: '<img src="java{char}script:alert(1)">',
      check: (out) => !out.toLowerCase().includes('javascript:'),
    },
    {
      name: 'A.href in JSON',
      html: '<a href="java{char}script:alert(1)">click</a>',
      format: 'json',
      check: (out) => out.includes('click') && !out.toLowerCase().includes('javascript:'),
    },
    {
      name: 'IMG.src in JSON',
      html: '<img src="java{char}script:alert(1)">',
      format: 'json',
      check: (out) => !out.toLowerCase().includes('javascript:'),
    },
    {
      name: 'A.href in HTML',
      html: '<a href="java{char}script:alert(1)">click</a>',
      format: 'html',
      check: (out) => out.includes('click') && !out.toLowerCase().includes('javascript:'),
    },
    {
      name: 'IMG.src in HTML',
      html: '<img src="java{char}script:alert(1)">',
      format: 'html',
      check: (out) => !out.toLowerCase().includes('javascript:'),
    },
    {
      name: 'A.href in citation',
      html: '<a href="java{char}script:alert(1)">click</a>',
      format: 'citation',
      check: (out) => out.includes('click') && !out.toLowerCase().includes('javascript:'),
    },
    {
      name: 'IMG.src in citation',
      html: '<img src="java{char}script:alert(1)">',
      format: 'citation',
      check: (out) => !out.toLowerCase().includes('javascript:'),
    },
  ];

  describe('SITES×CHARS family loop: scheme-probe tab/LF/CR bypass (FL-01 + FL-33)', () => {
    for (const site of SITES) {
      for (const char of SCHEME_PROBE_CHARS) {
        const charLabel = char === '\t' ? 'TAB' : char === '\n' ? 'LF' : 'CR';
        it(`strips javascript: with ${charLabel} in ${site.name}`, async () => {
          const html = `<html><body>${site.html.replace('{char}', char)}</body></html>`;
          const out = await formatOutput(html, URL, site.format || 'markdown');
          assert.ok(
            site.check(out),
            `${site.name} with ${charLabel}: dangerous scheme not stripped`,
          );
        });
      }
    }
  });
});
