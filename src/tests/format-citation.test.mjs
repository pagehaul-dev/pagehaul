// SPDX-License-Identifier: MIT
// ─── Citation Format Pin ───────────────────────────────────────────────────────
// Loop 3 D6: citation output must survive the link shapes real pages use.
//
// Four defects this pins, each found by probing formatOutput rather than reading
// the regex (all four predate the D6 change):
//   1. `![img](url)` → `!pic⟨1⟩` — orphaned `!`, broken markdown.
//   2. `[fn](#fn1)` → `fn⟨1⟩` — a same-page fragment is not a source, but it
//      became a References entry.
//   3. `[mail](mailto:…)` → References entry for a non-fetchable scheme.
//   4. `[A](u "T1")` and `[B](u "T2")` → two references for the same URL.
//
// Note on angle autolinks: `<a href="X">X</a>` is normalized by turndown into
// `[X](X)` BEFORE formatCitation runs, so it is covered by case 4's matcher.
// The angle form that survives turndown is escaped prose `&lt;https://…&gt;`
// (see the autolink case below) — that is what _AUTOLINK_RE exists for.
//
// Mock-free: formatOutput is a real import, HTML goes through cheerio +
// turndown. No network, no browser, no mock.module.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';

/** citation output with the `# \n\n` title heading and turndown's ## Links list stripped. */
async function cite(body) {
  const out = await formatOutput(body, 'https://example.com/a', 'citation');
  return out.replace(/^# \n\n/, '').split('\n\n---\n\n')[0];
}

/** just the ## References footer, or '' when there is none */
async function refs(body) {
  const out = await formatOutput(body, 'https://example.com/a', 'citation');
  const i = out.indexOf('## References');
  return i === -1 ? '' : out.slice(i);
}

describe('formatCitation', () => {
  it('numbers a plain markdown link and adds a References footer', async () => {
    const out = await cite('<p>See <a href="https://ex.com/x">the spec</a>.</p>');
    assert.match(out, /the spec⟨1⟩/);
    assert.match(await refs('<p>See <a href="https://ex.com/x">the spec</a>.</p>'), /the spec/);
  });

  it('leaves images intact — no orphaned `!`', async () => {
    const out = await cite('<p><img src="https://ex.com/i.png" alt="pic"></p>');
    assert.ok(out.includes('![pic](https://ex.com/i.png)'), `image broken: ${out}`);
    assert.ok(!out.includes('!pic⟨'), 'the `!` must stay attached to the alt text');
  });

  it('does not number same-page fragments — they are not sources', async () => {
    const out = await cite('<p>See <a href="#fn1">fn</a> for details.</p>');
    assert.ok(out.includes('[fn](#fn1)'), `fragment link mangled: ${out}`);
    assert.equal(await refs('<p>See <a href="#fn1">fn</a> for details.</p>'), '');
  });

  it('does not number non-http schemes like mailto:', async () => {
    const out = await cite('<p><a href="mailto:a@b.com">mail</a></p>');
    assert.ok(out.includes('[mail](mailto:a@b.com)'), `mailto mangled: ${out}`);
  });

  it('collapses title variants to a single reference', async () => {
    const body =
      '<p><a href="https://ex.com/d" title="Docs">Doc</a> and ' +
      '<a href="https://ex.com/d" title="Other">Other</a></p>';
    const footer = await refs(body);
    assert.equal(footer.match(/https:\/\/ex\.com\/d/g).length, 1, 'same URL, one reference');
  });

  it('numbers an escaped angle autolink', async () => {
    const out = await cite('<p>Mail &lt;https://ex.com/d&gt; now.</p>');
    assert.match(out, /https:\/\/ex\.com\/d⟨1⟩/, `autolink not numbered: ${out}`);
  });

  it('dedups the same URL reached twice', async () => {
    const body =
      '<p><a href="https://ex.com/d">Doc</a> and <a href="https://ex.com/d">Doc again</a></p>';
    const footer = await refs(body);
    assert.equal(footer.match(/https:\/\/ex\.com\/d/g).length, 1, 'one footer entry, not two');
  });

  it('leaves code blocks and inline code untouched', async () => {
    const out = await cite(
      '<p>Real <a href="https://ex.com/a">link</a></p>' +
        '<pre><code>const u = "https://ex.com/a";</code></pre>' +
        '<p><code>&lt;https://ex.com/a&gt;</code></p>',
    );
    assert.match(out, /link⟨1⟩/);
    assert.ok(out.includes('const u = "https://ex.com/a";'), 'code block preserved verbatim');
  });

  it('emits no footer when the page has no source links', async () => {
    assert.equal(await refs('<p>Plain prose, no links at all.</p>'), '');
  });
});
