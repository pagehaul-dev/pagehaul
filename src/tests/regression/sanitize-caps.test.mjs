// SPDX-License-Identifier: MIT
// Regression pin for the DOM caps (PR 2): depth, node count, and pre-clean HTML size.
// These guard against DoS from adversarial HTML without throwing.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadHtml } from '../../lib/lazy-deps.mjs';
import { cleanHtml } from '../../lib/format-pipeline.mjs';
import { formatOutput } from '../../lib/format-pipeline.mjs';
import { MAX_DOM_NODES, MAX_CLEAN_HTML_CHARS } from '../../lib/constants.mjs';

// cheerio wraps content in <html><body>, adding 2 wrapper levels before real content,
// so content div N sits at helper-depth N + 2. Depth 128 = 126 nested content divs,
// depth 129 = 127 nested content divs (leaf lives in the innermost div).
const nestedDivs = (n) => '<div>'.repeat(n) + 'leaf' + '</div>'.repeat(n);

describe('DOM depth cap (MAX_DOM_DEPTH = 128)', () => {
  it('mixed-tag nesting depth 200 completes without RangeError and quickly', () => {
    // Mixed tags used to bypass the old per-tag counter (each tag stayed under 50
    // while total depth reached 800). Single combined counter caps total depth.
    const start = performance.now();
    const tags = ['<div>', '<p>', '<section>', '<article>'];
    const closes = ['</article>', '</section>', '</p>', '</div>'];
    let html = '';
    for (let i = 0; i < 200; i++) html += tags.join('');
    html += 'leaf';
    for (let i = 0; i < 200; i++) html += closes.join('');

    assert.doesNotThrow(() => cleanHtml(html));
    assert.ok(performance.now() - start < 15_000, `mixed depth-200 took too long`);
  });

  it('boundary: depth 128 preserves leaf, depth 129 caps it without throwing', () => {
    assert.doesNotThrow(() => cleanHtml(nestedDivs(126)));
    assert.ok(cleanHtml(nestedDivs(126)).includes('leaf'), 'depth 128 must preserve leaf');

    assert.doesNotThrow(() => cleanHtml(nestedDivs(127)));
    assert.ok(!cleanHtml(nestedDivs(127)).includes('leaf'), 'depth 129 must cap leaf out');
  });

  it('deep unclosed div nesting x 3000 degrades instead of overflowing', () => {
    const deep = '<div>'.repeat(3_000) + 'leaf';
    assert.doesNotThrow(() => cleanHtml(deep));
    assert.ok(typeof cleanHtml(deep) === 'string');
  });

  it('deep svg/g nesting x 3000 degrades instead of overflowing', () => {
    const deep = '<svg><g>'.repeat(3_000) + 'leaf';
    assert.doesNotThrow(() => cleanHtml(deep));
    assert.ok(typeof cleanHtml(deep) === 'string');
  });

  it('positive control: a normal article preserves its content', () => {
    assert.ok(cleanHtml('<article>leaf</article>').includes('leaf'));
  });
});

describe('DOM node-count cap (MAX_DOM_NODES = 25_000)', () => {
  it('under-cap node flood is preserved intact', () => {
    // <span>z</span> survives sanitizeHtml$ (allowed tag with text), unlike empty <div>.
    const few = '<span>z</span>'.repeat(1_000);
    assert.strictEqual(loadHtml(cleanHtml(few))('span').length, 1_000);
  });

  it('over-cap node flood is capped at MAX_DOM_NODES and reduced', () => {
    const many = '<span>z</span>'.repeat(30_000);
    const kept = loadHtml(cleanHtml(many))('span').length;
    assert.ok(kept <= MAX_DOM_NODES, `capped at ${kept} spans`);
    assert.ok(kept < 30_000, 'over-limit input must be reduced');
  });
});

describe('pre-clean HTML size gate (MAX_CLEAN_HTML_CHARS = 1_000_000)', () => {
  it('input at exactly the gate is not sliced (large output preserved)', () => {
    const at = 'a'.repeat(MAX_CLEAN_HTML_CHARS);
    assert.doesNotThrow(() => cleanHtml(at));
    assert.ok(cleanHtml(at).length >= MAX_CLEAN_HTML_CHARS, 'at-gate input should not be sliced');
  });

  it('input one byte over the gate is sliced to the gate (identical output)', () => {
    const at = 'a'.repeat(MAX_CLEAN_HTML_CHARS);
    const over = 'a'.repeat(MAX_CLEAN_HTML_CHARS + 1);
    assert.doesNotThrow(() => cleanHtml(over));
    // Both feed the same 1MB to cheerio, so output is identical.
    assert.strictEqual(cleanHtml(over), cleanHtml(at));
  });

  it('input far over the gate does not crash', () => {
    const over = 'a'.repeat(5_000_000);
    assert.doesNotThrow(() => cleanHtml(over));
    assert.ok(typeof cleanHtml(over) === 'string');
  });
});

describe('formatOutput smoke (markdown / html / json)', () => {
  const page = '<article>hello world</article>';

  it('markdown format returns a string', async () => {
    const out = await formatOutput(page, 'https://example.com', 'markdown');
    assert.ok(typeof out === 'string' && out.includes('hello world'));
  });

  it('html format returns a string', async () => {
    const out = await formatOutput(page, 'https://example.com', 'html');
    assert.ok(typeof out === 'string' && out.includes('hello world'));
  });

  it('json format returns parseable JSON', async () => {
    const out = await formatOutput(page, 'https://example.com', 'json');
    assert.ok(typeof out === 'string');
    assert.doesNotThrow(() => JSON.parse(out));
  });
});

describe('template + surrogate edge cases', () => {
  it('nested <template><template> depth hits MAX_DOM_DEPTH without throwing', () => {
    const tpl = '<template>'.repeat(129) + 'x' + '</template>'.repeat(129);
    assert.doesNotThrow(() => cleanHtml(tpl));
    assert.ok(typeof cleanHtml(tpl) === 'string');
  });

  it('comment inside <template> is stripped', () => {
    assert.doesNotThrow(() => cleanHtml('<template><!-- secret -->ok</template>'));
    assert.ok(!cleanHtml('<template><!-- secret -->ok</template>').includes('secret'));
  });

  it('node-count cap boundary: input at cap never exceeds it; input over cap is reduced', () => {
    const at = '<span>z</span>'.repeat(MAX_DOM_NODES);
    const keptAt = loadHtml(cleanHtml(at))('span').length;
    assert.ok(keptAt <= MAX_DOM_NODES, `at cap kept ${keptAt} spans (cap=${MAX_DOM_NODES})`);
    const over = '<span>z</span>'.repeat(MAX_DOM_NODES + 1);
    const keptOver = loadHtml(cleanHtml(over))('span').length;
    assert.ok(keptOver <= MAX_DOM_NODES, `over cap kept ${keptOver} spans`);
    assert.ok(keptOver < MAX_DOM_NODES + 1, 'over-limit input reduced below input count');
  });

  it('surrogate-pair-safe slice: high surrogate at cap-1 is not left lone', () => {
    const pair = 'a'.repeat(MAX_CLEAN_HTML_CHARS - 1) + '\ud83d\udc00'; // length cap+1
    const out = cleanHtml(pair);
    assert.ok(typeof out === 'string');
    for (let i = 0; i < out.length; i++) {
      const c = out.charCodeAt(i);
      assert.ok(!(c >= 0xd800 && c <= 0xdfff), `lone surrogate at index ${i}`);
    }
  });
});
