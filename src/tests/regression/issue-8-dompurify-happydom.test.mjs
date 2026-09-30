// SPDX-License-Identifier: MIT

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml } from '../../lib/format.mjs';

describe('Issue #8 — cheerio cleanHtml strips dangerous tags (happy-dom limitation)', () => {
  it('strips <script> tags', () => {
    const result = cleanHtml('<p>Safe</p><script>alert(1)</script>');
    assert.ok(!result.includes('<script>'), 'script tag not stripped');
  });

  it('strips <style> tags', () => {
    const result = cleanHtml('<p>Safe</p><style>body{}</style>');
    assert.ok(!result.includes('<style>'), 'style tag not stripped');
  });

  it('strips onerror event handler', () => {
    const result = cleanHtml('<img src="x" onerror="alert(1)">');
    assert.ok(!result.includes('onerror'), 'onerror handler not stripped');
  });

  it('strips javascript: URIs', () => {
    const result = cleanHtml('<a href="javascript:alert(1)">Click</a>');
    assert.ok(!result.includes('javascript:'), 'javascript: URI not stripped');
  });

  // ─── Adversarial vectors (extended coverage) ────────────────────────────────

  it('strips SVG foreignObject script injection', () => {
    const result = cleanHtml(
      '<div><svg><foreignObject><body><script>alert(1)</script></body></foreignObject></svg></div>',
    );
    assert.ok(!result.includes('<script>'), 'SVG foreignObject script not stripped');
  });

  it('strips iframe srcdoc injection', () => {
    const result = cleanHtml('<div><iframe srcdoc="<script>alert(1)</script>"></iframe></div>');
    assert.ok(!result.includes('<iframe>'), 'iframe not stripped');
    assert.ok(!result.includes('srcdoc'), 'srcdoc attribute not stripped');
  });

  it('strips object tag injection', () => {
    const result = cleanHtml('<div><object data="javascript:alert(1)"></object></div>');
    assert.ok(!result.includes('<object>'), 'object tag not stripped');
  });

  it('strips form action injection', () => {
    const result = cleanHtml(
      '<div><form><button formaction="javascript:alert(1)">click</button></form></div>',
    );
    assert.ok(!result.includes('formaction'), 'formaction attribute not stripped');
  });

  it('strips CSS javascript: URI injection', () => {
    const result = cleanHtml('<div style="background:url(javascript:alert(1))">text</div>');
    assert.ok(!result.includes('javascript:'), 'CSS javascript: URI not stripped');
  });

  it('strips HTML comment bypass vectors', () => {
    const result = cleanHtml('<!--><script>alert(1)</script>-->');
    assert.ok(!result.includes('<script>'), 'comment bypass script not stripped');
  });

  it('strips MathML injection', () => {
    const result = cleanHtml(
      '<div><math><maction actiontype="statusline" xlink:href="javascript:alert(1)">click</maction></math></div>',
    );
    assert.ok(!result.includes('javascript:'), 'MathML javascript: URI not stripped');
    assert.ok(!result.includes('xlink:href'), 'xlink:href not stripped');
  });

  it('strips data: URI in img src', () => {
    const result = cleanHtml('<div><img src="data:text/html,<script>alert(1)</script>"></div>');
    assert.ok(!result.includes('data:'), 'data: URI in img not stripped');
  });

  it('strips data: URI in link href', () => {
    const result = cleanHtml(
      '<div><a href="data:text/html,<script>alert(1)</script>">click</a></div>',
    );
    assert.ok(!result.includes('data:'), 'data: URI in link not stripped');
  });

  it('strips CSS data: URI background-image', () => {
    const result = cleanHtml(
      '<div style="background-image: url(data:text/html,<script>alert(1)</script>)">text</div>',
    );
    assert.ok(!result.includes('data:'), 'CSS data: URI not stripped');
  });
});
