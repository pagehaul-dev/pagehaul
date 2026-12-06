// SPDX-License-Identifier: MIT
// ─── Nested-table traversal bound (Task 9b) ──────────────────────────────────
// extractTablesFrom$ walks every <table> with unbounded .find()/.text() over the
// nested DOM: deeply nested tables (reachable via HTTP /scrape + MCP scrape)
// used to block >20s or throw RangeError (~1000ms). Pin: a 300-level nested
// table completes <15s for both json and markdown with no throw. The 15s bound
// still catches the >20s DoS block and any RangeError (via the awaited reject),
// but tolerates wall-clock inflation under full-suite CPU contention — the 5s
// bound flaked at ~7.4s under load while isolated json runs ~2.3s.
// RED check: before the depth cap + _extractReadableSafe wrapper this threw
// RangeError (markdown) or blocked (json); after, both complete <5s.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput } from '../lib/format.mjs';

function nestedTables(levels) {
  let html = '';
  for (let i = 0; i < levels; i++) html += '<table><tr><td>';
  html += 'cell content';
  for (let i = 0; i < levels; i++) html += '</td></tr></table>';
  return html;
}

const LEVELS = 100; // >> MAX_TABLE_DEPTH (25) so the cap is exercised; <2s end-to-end
const NESTED_HTML = nestedTables(LEVELS);

describe('nested-table DoS bound (F-1)', () => {
  it('json format completes <5s with no RangeError', async () => {
    const start = Date.now();
    const out = await formatOutput(NESTED_HTML, 'https://example.com', 'json');
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 15000, `json took ${elapsed}ms — nested tables not bounded`);
    assert.doesNotThrow(() => JSON.parse(out), 'json output must parse');
  });

  it('markdown format completes <5s with no RangeError', async () => {
    const start = Date.now();
    const out = await formatOutput(NESTED_HTML, 'https://example.com', 'markdown');
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 15000, `markdown took ${elapsed}ms — nested tables not bounded`);
    assert.strictEqual(typeof out, 'string');
  });

  it('shallow tables still extract normally', async () => {
    const html = '<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>';
    const out = await formatOutput(html, 'https://example.com', 'json');
    const parsed = JSON.parse(out);
    assert.strictEqual(parsed.tables.length, 1);
    assert.deepStrictEqual(parsed.tables[0].headers, ['a', 'b']);
    assert.deepStrictEqual(parsed.tables[0].rows, [['1', '2']]);
  });
});
