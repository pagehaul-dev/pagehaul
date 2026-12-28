// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format-pipeline.mjs';

// Regression: formatMarkdown's pruning fallback returned a pruned "stub"
// (content present but under 50 text chars) instead of re-deriving from the
// full HTML, so real content living in a pruned-only selector such as
// [role="contentinfo"] was silently lost.
const HTML = `<html><body>
  <span id="stub">x</span>
  <div role="contentinfo"><h1>Title</h1><p>Real content here that is definitely more than fifty characters long and meaningful.</p></div>
</body></html>`;

describe('formatOutput markdown — pruning stub fallback (regression)', () => {
  it('re-derives from full HTML when pruning leaves a stub', async () => {
    const output = await formatOutput(HTML, 'https://example.com/page', 'markdown');
    assert.ok(
      output.includes('Real content here'),
      'real content in a pruned-only selector must survive pruning fallback',
    );
    assert.ok(output.includes('Title'), 'article title must survive pruning fallback');
  });
});
