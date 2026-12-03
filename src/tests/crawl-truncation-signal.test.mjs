// SPDX-License-Identifier: MIT
// why: crawl() cut each page's html at 500KB to keep memory inside the 2.7GB budget and said
// nothing about it. Every consumer — CLI JSONL, HTTP NDJSON, MCP crawl — reads the yielded object
// as-is after stripping only `html`, so a partial page was indistinguishable from a short one.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { crawl } from '../lib/crawl.mjs';

const MAX_HTML_SIZE = 500 * 1024;

function pageOf(size, marker) {
  const body = `<p>${marker}</p>`;
  return `<html><body>${body}${'<span>pad</span>'.repeat(Math.ceil(size / 15))}</body></html>`;
}

// The family: the flag must be present when the slice happened and absent when it did not. A
// field that is always true is as useless as no field — it stops meaning anything.
const cases = [
  { name: 'oversized page', size: MAX_HTML_SIZE + 5000, expected: true },
  { name: 'small page', size: 5000, expected: false },
];

describe('crawl reports whether the yielded html was truncated', () => {
  for (const { name, size, expected } of cases) {
    it(`${name}: truncated === ${expected}`, async () => {
      const html = pageOf(size, name);
      assert.equal(
        html.length > MAX_HTML_SIZE,
        expected,
        'fixture must sit on the intended side of the 500KB gate',
      );
      const gen = crawl('https://example.com/big', {
        _autoEscalate: async () => html,
        maxPages: 1,
        // why: hermetic — crawl's robots check would otherwise make a REAL
        // fetch to example.com and flake on DNS under suite load.
        checkRobots: false,
      });
      const { value } = await gen.next();
      assert.equal(value.html.length <= MAX_HTML_SIZE, true, 'html is capped at 500KB');
      if (expected) {
        assert.equal(value.truncated, true, 'a sliced page must say so');
      } else {
        assert.ok(!('truncated' in value), 'a page that fits must not claim truncation');
      }
    });
  }
});
