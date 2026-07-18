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
});
