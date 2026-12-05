// SPDX-License-Identifier: MIT
// ─── HTML Table Extraction ─────────────────────────────────────────────────────
// Extracts <table> elements into { headers, rows, csv } objects. Split out of
// format-pipeline.mjs (835 → ~750 lines) under the 800-line soft ceiling, zero
// API change: extractTables is re-exported through the format.mjs barrel.
//
// Acyclic: format-tables ← lazy-deps only.

import { getCheerio } from './lazy-deps.mjs';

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
  return extractTablesFrom$({ $: getCheerio().load(html) });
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

export function extractTablesFrom$({ $ }) {
  const tables = [];
  $('table').each((_, table) => {
    if (_tableNestingDepth(table) > MAX_TABLE_DEPTH) return; // skip deeply nested tables (DoS guard)
    const $table = $(table);
    const headers = [];
    const hasThead = $table.find('thead').length > 0;
    const hasTbody = $table.find('tbody').length > 0;

    if (hasThead) {
      $table.find('thead th, thead td').each((_, cell) => {
        headers.push($(cell).text().trim());
      });
    } else {
      // No thead — first row with th elements is the header
      const firstRow = $table.find('tr').first();
      if (firstRow.find('th').length > 0) {
        firstRow.find('th').each((_, cell) => {
          headers.push($(cell).text().trim());
        });
      }
    }

    const rows = [];
    if (hasTbody) {
      // ponytail: direct children only — nested tables' rows belong to their own
      // table entry (bounded by MAX_TABLE_DEPTH), not flattened into the parent.
      // $table.find('tbody tr') rescued every descendant tr, so a 300-deep nest
      // extracted ~300 rows × nested cell text = O(n^2) DoS (~5s+ per table).
      $table
        .children('tbody')
        .children('tr')
        .each((_, row) => {
          const cells = [];
          $(row)
            .find('td')
            .each((_, cell) => {
              cells.push($(cell).text().trim());
            });
          if (cells.length) rows.push(cells);
        });
    } else {
      const allRows = $table.children('tr');
      allRows.each((i, row) => {
        // Skip the header row we already captured
        if (headers.length > 0 && i === 0 && $(row).find('th').length > 0) return;
        const cells = [];
        $(row)
          .find('td, th')
          .each((_, cell) => {
            cells.push($(cell).text().trim());
          });
        if (cells.length) rows.push(cells);
      });
    }

    const csvRows = [headers, ...rows].map((r) =>
      r
        .map((c) => {
          let cell = c.replace(/[\r\n]+/g, ' '); // strip newlines
          cell = cell.replace(/^([=+\-@\t\r])/, "'$1"); // neutralize formula prefix
          return `"${cell.replace(/"/g, '""')}"`;
        })
        .join(','),
    );
    tables.push({ headers, rows, csv: csvRows.join('\n') });
  });
  return tables;
}
