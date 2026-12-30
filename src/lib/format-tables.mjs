// SPDX-License-Identifier: MIT
// ─── HTML Table Extraction ─────────────────────────────────────────────────────
// Extracts <table> elements into { headers, rows, csv } objects. Split out of
// format-pipeline.mjs (835 → ~750 lines) under the 800-line soft ceiling, zero
// API change: extractTables is re-exported through the format.mjs barrel.
//
// Acyclic: format-tables ← lazy-deps only.

import { loadHtml } from './lazy-deps.mjs';

// DoS guard: skip tables nested deeper than this (turndown `.parents('table')`
// and deep cheerio walks are quadratic on hostile nesting).
export const MAX_TABLE_DEPTH = 25;

/**
 * Extract all tables from HTML.
 * @param {string} html - Raw HTML content
 * @returns {Array<Object>} Array of table objects: { headers: string[], rows: string[][], csv: string }
 */
// ponytail: backward-compat wrapper — tests and external callers pass raw HTML
export function extractTables(html) {
  return extractTablesFrom$({ $: loadHtml(html) });
}

// Count TABLE ancestors with raw DOM (no cheerio collection building — cheerio's
// `.parents('table')` is quadratic on deep nesting and is the DoS vector itself).
export function _tableNestingDepth(el) {
  let depth = 0;
  for (let p = el.parentNode; p && p.tagName; p = p.parentNode) {
    if (p.tagName === 'table') depth++; // htmlparser2 tag names are lowercase
  }
  return depth;
}

// Normalize a cell value: collapse newlines, trim leading whitespace/control
// chars (cheerio `.trim()` misses some control chars such as \v/\f), and
// neutralize a leading CSV formula prefix (=, +, -, @) so spreadsheet
// consumers can't execute formulas embedded in cell text. Applied once at
// extraction so both `rows` and `csv` carry the safe value.
function _safeCell(text) {
  let cell = String(text).replace(/[\r\n]+/g, ' ');
  // eslint-disable-next-line no-control-regex
  cell = cell.replace(/^[\s\u0000-\u001f]+/, '');
  cell = cell.replace(/^([=+\-@])/, "'$1");
  return cell;
}

export function extractTablesFrom$({ $ }) {
  const tables = [];
  $('table').each((_, table) => {
    if (_tableNestingDepth(table) > MAX_TABLE_DEPTH) return; // skip deeply nested tables (DoS guard)
    const $table = $(table);
    const headers = [];
    const rows = [];
    const $thead = $table.children('thead');
    const hasThead = $thead.length > 0;
    const $tbody = $table.children('tbody');
    const hasTbody = $tbody.length > 0;

    // Headers — explicit thead wins; otherwise the first row is the header iff
    // it has th cells. Direct children only: nested tables' theads/rows belong
    // to their own table entry, never the parent's.
    if (hasThead) {
      $thead.children('tr').each((_, tr) => {
        $(tr)
          .children('th, td')
          .each((_, cell) => {
            headers.push(_safeCell($(cell).text()));
          });
      });
    } else {
      const $firstRow = hasTbody ? $tbody.children('tr').first() : $table.children('tr').first();
      if ($firstRow.length && $firstRow.children('th').length > 0) {
        $firstRow.children('th').each((_, cell) => {
          headers.push(_safeCell($(cell).text()));
        });
      }
    }

    // Rows — read from tbody when present (cheerio auto-wraps bare <tr> in
    // <tbody>), else from direct <tr> children. Skip the first row when it was
    // used as the header (no-thead case). Never descend into nested tables.
    if (hasTbody) {
      const skipFirst = !hasThead && $tbody.children('tr').first().children('th').length > 0;
      $tbody.children('tr').each((i, row) => {
        if (i === 0 && skipFirst) return;
        const cells = [];
        $(row)
          .children('td, th')
          .each((_, cell) => {
            cells.push(_safeCell($(cell).text()));
          });
        if (cells.length) rows.push(cells);
      });
    } else {
      const skipFirst = $table.children('tr').first().children('th').length > 0;
      $table.children('tr').each((i, row) => {
        if (i === 0 && skipFirst) return;
        const cells = [];
        $(row)
          .children('td, th')
          .each((_, cell) => {
            cells.push(_safeCell($(cell).text()));
          });
        if (cells.length) rows.push(cells);
      });
    }

    const csvRows = (headers.length ? [headers, ...rows] : rows).map((r) =>
      r.map((c) => `"${c.replace(/"/g, '""')}"`).join(','),
    );
    tables.push({ headers, rows, csv: csvRows.join('\n') });
  });
  return tables;
}
