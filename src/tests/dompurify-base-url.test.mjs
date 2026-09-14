// SPDX-License-Identifier: MIT
// why: F17 (v4 campaign, 2026-09-14) — getDomPurify() built its happy-dom Window with
// no `url` option, so every sanitizer document based at about:blank (non-hierarchical);
// relative-href resolution anywhere in the parse/sanitize pipeline threw ERR_INVALID_URL
// (recorded stack: DOMPurify._initDocument → happy-dom HTMLParser:213, input
// '/static/css/….chunk.css', base 'about:blank'). The exact internal trigger is not
// synthetically reproducible (real 77K page HTML unrecorded), so the source-shape
// assert pins the class fix and the behavior/fidelity asserts pin the observable
// contract. Mock-free on purpose: real happy-dom + dompurify, real fixture.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getDomPurify } from '../lib/lazy-deps.mjs';

const fixture = readFileSync(new URL('./fixtures/relative-css.html', import.meta.url), 'utf8');

describe('DOMPurify sanitizer Window base URL (F17)', () => {
  it('builds the sanitizer Window with a hierarchical base, never about:blank', () => {
    const src = readFileSync(new URL('../lib/lazy-deps.mjs', import.meta.url), 'utf8');
    assert.ok(
      src.includes("new Window({ url: 'https://pagehaul.invalid/' })"),
      'a bare Window bases sanitizer documents at about:blank — relative-href resolution then throws ERR_INVALID_URL (F17)',
    );
  });

  it('sanitizes the relative-css fixture (recorded F17 crash shape) without throwing', () => {
    const out = getDomPurify().sanitize(fixture);
    assert.equal(typeof out, 'string');
    assert.ok(out.length > 0);
  });

  it('preserves relative href attribute values verbatim — no absolute rewrite', () => {
    const out = getDomPurify().sanitize(fixture);
    assert.ok(
      out.includes('href="/stories/articles"'),
      'relative href must survive sanitize as a literal attribute value',
    );
    assert.ok(
      !out.includes('pagehaul.invalid'),
      'the synthetic base URL must never leak into sanitized output',
    );
  });
});
