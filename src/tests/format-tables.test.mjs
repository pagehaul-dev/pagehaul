// SPDX-License-Identifier: MIT
// ─── NEW-4a: format-tables extraction safety ─────────────────────────────────
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractTables } from '../lib/format-tables.mjs';

describe('extractTables — CSV formula neutralization', () => {
  it('neutralizes =cmd with leading space', () => {
    const tables = extractTables('<table><tr><td> =cmd|calc</td></tr></table>');
    assert.equal(tables[0].rows[0][0], "'=cmd|calc");
  });

  it('neutralizes =cmd with leading tab', () => {
    const tables = extractTables(`<table><tr><td>\t=cmd|calc</td></tr></table>`);
    assert.equal(tables[0].rows[0][0], "'=cmd|calc");
  });

  it('neutralizes =cmd with leading newline', () => {
    const tables = extractTables('<table><tr><td>\n=cmd|calc</td></tr></table>');
    assert.equal(tables[0].rows[0][0], "'=cmd|calc");
  });

  it('neutralizes +cmd, -cmd and @cmd prefixes', () => {
    const tables = extractTables('<table><tr><td>+cmd</td><td>-cmd</td><td>@cmd</td></tr></table>');
    assert.deepEqual(tables[0].rows[0], ["'+cmd", "'-cmd", "'@cmd"]);
  });
});

describe('extractTables — nested table isolation', () => {
  it('does not leak nested table headers/cells into parent rows', () => {
    const html = `<table>
      <thead><tr><th>Parent</th></tr></thead>
      <tbody>
        <tr><td>Parent cell <table><tr><td>Nested cell</td></tr></table></td></tr>
      </tbody>
    </table>`;
    const tables = extractTables(html);
    assert.equal(tables.length, 2, 'parent table + nested table each get an entry');
    assert.deepEqual(tables[0].headers, ['Parent'], 'parent headers exclude nested content');
    assert.equal(tables[0].rows.length, 1, 'parent row count not inflated by nested rows');
    assert.deepEqual(tables[0].rows[0], ['Parent cell Nested cell']);
    assert.deepEqual(tables[1].headers, [], 'nested table gets its own entry');
    assert.deepEqual(tables[1].rows, [['Nested cell']]);
  });

  it('keeps parent row when nested table has tbody but parent has none (:42)', () => {
    const html = `<table><tr><td>outer<table><tbody><tr><td>inner</td></tr></tbody></table></td></tr></table>`;
    const tables = extractTables(html);
    assert.equal(tables.length, 2, 'parent table + nested table = 2 entries');
    assert.equal(tables[0].rows.length, 1, 'parent row must not be dropped by nested tbody');
    assert.deepEqual(tables[0].rows[0], ['outerinner']);
    assert.deepEqual(tables[1].rows[0], ['inner']);
  });
});

describe('extractTables — normal parity', () => {
  it('extracts multi-row table with thead and tbody', () => {
    const html = `<table><thead><tr><th>Name</th><th>Age</th></tr></thead>
      <tbody><tr><td>Alice</td><td>30</td></tr><tr><td>Bob</td><td>25</td></tr></tbody></table>`;
    const tables = extractTables(html);
    assert.equal(tables.length, 1);
    assert.deepEqual(tables[0].headers, ['Name', 'Age']);
    assert.deepEqual(tables[0].rows, [
      ['Alice', '30'],
      ['Bob', '25'],
    ]);
  });

  it('uses first row as header when no thead', () => {
    const html = `<table><tr><th>X</th><th>Y</th></tr><tr><td>1</td><td>2</td></tr></table>`;
    const tables = extractTables(html);
    assert.deepEqual(tables[0].headers, ['X', 'Y']);
    assert.deepEqual(tables[0].rows, [['1', '2']]);
  });

  it('treats flat td rows as data with no headers', () => {
    const tables = extractTables(
      '<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>',
    );
    assert.equal(tables[0].headers.length, 0, 'no thead means no headers');
    assert.deepEqual(tables[0].rows, [
      ['A', 'B'],
      ['1', '2'],
    ]);
  });
});

describe('extractTables — <th> row-header cells', () => {
  it('keeps th cells in data rows when the table has a tbody', () => {
    const tables = extractTables(
      '<table><tbody><tr><th>Header</th><td>Value</td></tr><tr><th>Row 2</th><td>Value 2</td></tr></tbody></table>',
    );
    assert.equal(tables.length, 1);
    // first row's th cells become the header (pre-existing behavior); only the
    // data-row reading changed: th cells in data rows must no longer be dropped.
    assert.deepEqual(tables[0].headers, ['Header']);
    assert.deepEqual(tables[0].rows, [['Row 2', 'Value 2']]);
    assert.equal(
      tables[0].csv,
      '"Header"\n"Row 2","Value 2"',
      'data-row th cell must survive into rows and csv',
    );
  });

  it('keeps th cells when thead exists too', () => {
    const tables = extractTables(
      '<table><thead><tr><th>Col 1</th></tr></thead><tbody><tr><th>Row 1</th><td>v1</td></tr></tbody></table>',
    );
    assert.equal(tables.length, 1);
    assert.deepEqual(tables[0].headers, ['Col 1']);
    assert.deepEqual(tables[0].rows, [['Row 1', 'v1']]);
  });

  it('does not emit a leading blank line in csv when headers are empty', () => {
    const tables = extractTables(
      '<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>',
    );
    assert.deepEqual(tables[0].headers, []);
    assert.ok(!tables[0].csv.startsWith('\n'), 'csv must not start with a blank line');
    assert.equal(tables[0].csv, '"A","B"\n"1","2"');
  });
});
