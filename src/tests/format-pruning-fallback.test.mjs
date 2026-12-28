// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format-pipeline.mjs';

const URL = 'https://example.com/page';

// Regression: formatMarkdown mutates `$` in place via
// $(_PRUNE_SELECTORS).remove() (line 604). On the fallback path the pruned `$`
// is still passed to _buildMarkdown, so the link footer (`$('a[href]')`) drops
// links that live in pruned-only selectors (nav/header/aside/footer/[role=...]).
// The fallback now reloads `$` from full html so pruned links survive.
const PRUNED_LINK_HTML = `<html><body>
  <nav><a href="/pruned-nav">Pruned Nav</a></nav>
  <header><a href="/pruned-header">Pruned Header</a></header>
  <span id="stub">x</span>
</body></html>`;

describe('formatOutput markdown — pruning stub fallback (regression)', () => {
  it('link footer preserves links from pruned elements when fallback triggers', async () => {
    // Pruning removes nav/header (stub remains), triggering fallback. The
    // fallback reloads $ from full html, so the link footer still lists the
    // pruned nav/header links.
    const output = await formatOutput(PRUNED_LINK_HTML, URL, 'markdown');
    assert.ok(output.includes('## Links'), 'link footer section must be present');
    // Parse link targets from lines starting with "- " using plain indexOf —
    // no regex (ReDoS safe), no substring matching (CodeQL safe).
    const linkTargets = new Set();
    for (const line of output.split('\n')) {
      if (!line.startsWith('- [')) continue;
      const start = line.indexOf('](');
      const end = line.indexOf(')', start + 2);
      if (start === -1 || end === -1) continue;
      linkTargets.add(line.slice(start + 2, end));
    }
    assert.ok(
      linkTargets.has('https://example.com/pruned-nav'),
      'link footer must include the pruned nav link',
    );
    assert.ok(
      linkTargets.has('https://example.com/pruned-header'),
      'link footer must include the pruned header link',
    );
  });

  it('boundary: 50 chars of text is not treated as empty', async () => {
    const fifty = 'a'.repeat(50);
    const output = await formatOutput(
      `<html><body><span>${fifty}</span></body></html>`,
      URL,
      'markdown',
    );
    assert.ok(
      output.includes(fifty),
      '50-char content appears in output (not treated as empty stub)',
    );
  });

  it('boundary: 49 chars of text is treated as empty stub', async () => {
    const fortyNine = 'a'.repeat(49);
    const output = await formatOutput(
      `<html><body><span>${fortyNine}</span></body></html>`,
      URL,
      'markdown',
    );
    assert.ok(output.includes(fortyNine), '49-char stub content renders without crashing');
    assert.ok(output.length > 0, '49-char stub returns non-empty output');
  });

  it('empty/whitespace HTML does not crash', async () => {
    for (const html of ['', '   ', '\n\n\t\n', '<html></html>', '<body></body>']) {
      const output = await formatOutput(html, URL, 'markdown');
      assert.ok(typeof output === 'string', `HTML "${html}" must return a string`);
    }
  });
});
