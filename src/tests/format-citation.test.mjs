// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';

const URL = 'https://example.com';

const link = (text, href) => `<a href="${href}">${text}</a>`;

describe('formatOutput — citation format', () => {
  it('rewrites markdown links to text⟨n⟩', async () => {
    const html = `<p>see ${link('first', 'https://a.com/1')} here</p>`;
    const out = await formatOutput(html, URL, 'citation');
    const body = out.slice(0, out.indexOf('## References'));
    assert.match(body, /first⟨1⟩/);
    // body link rewritten — only the References footer keeps raw markdown
    assert.doesNotMatch(body, /\[first\]\(https:\/\/a\.com\/1\)/);
  });

  it('deduplicates identical URLs to the same ref number', async () => {
    const html = `<p>${link('one', 'https://a.com/x')} and ${link('two', 'https://a.com/x')}</p>`;
    const out = await formatOutput(html, URL, 'citation');
    assert.match(out, /one⟨1⟩/);
    assert.match(out, /two⟨1⟩/);
  });

  it('omits References section when there are no links', async () => {
    const out = await formatOutput('<p>no links at all</p>', URL, 'citation');
    assert.doesNotMatch(out, /## References/);
  });

  it('numbers multiple distinct URLs sequentially', async () => {
    const html = `<p>${link('a', 'https://a.com/1')} ${link('b', 'https://b.com/2')} ${link('c', 'https://c.com/3')}</p>`;
    const out = await formatOutput(html, URL, 'citation');
    assert.match(out, /a⟨1⟩/);
    assert.match(out, /b⟨2⟩/);
    assert.match(out, /c⟨3⟩/);
  });

  it('builds a References footer listing each unique URL once', async () => {
    const html = `<p>${link('a', 'https://a.com/1')} ${link('b', 'https://b.com/2')}</p>`;
    const out = await formatOutput(html, URL, 'citation');
    const refs = out.slice(out.indexOf('## References'));
    assert.match(refs, /1\. \[a\]\(https:\/\/a\.com\/1\)/);
    assert.match(refs, /2\. \[b\]\(https:\/\/b\.com\/2\)/);
  });

  it('does not rewrite bare URLs in the body', async () => {
    const html = `<p>see https://y.com/bare now</p>`;
    const out = await formatOutput(html, URL, 'citation');
    assert.match(out, /https:\/\/y\.com\/bare/);
  });

  it('does not rewrite links inside code blocks', async () => {
    const html = `<p>see ${link('first', 'https://a.com/1')}</p>
<pre><code>Check https://example.com/code here</code></pre>`;
    const out = await formatOutput(html, URL, 'citation');
    // Prose link rewritten
    assert.match(out, /first⟨1⟩/);
    // Code block URL preserved as raw text
    assert.ok(
      out.includes('https://example.com/code'),
      'code block URL should not be citation-rewritten',
    );
  });

  it('does not rewrite links inside inline code', async () => {
    const html = `<p>use <code>[text](https://example.com/inline)</code> here and ${link('real', 'https://a.com/2')}</p>`;
    const out = await formatOutput(html, URL, 'citation');
    assert.match(out, /real⟨1⟩/);
    assert.ok(
      out.includes('[text](https://example.com/inline)'),
      'inline code link should be preserved',
    );
  });
});
