// SPDX-License-Identifier: MIT
// Validates index.d.ts declares all public API exports from index.mjs.
// why: pagehaul is pure JS — no tsc in devDeps. This test ensures every
// index.mjs export has a matching declaration in index.d.ts.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LIB = join(__dirname, '..', 'lib');

const dts = readFileSync(join(LIB, 'index.d.ts'), 'utf8');
const mjs = readFileSync(join(LIB, 'index.mjs'), 'utf8');

// Extract exported names from index.mjs (handles multi-line export blocks)
function getMjsExports(src) {
  const names = new Set();
  // Match: export { name1, name2, ... } from '...'  (single and multi-line)
  for (const m of src.matchAll(/export\s*\{([^}]+)\}\s*from/g)) {
    for (const n of m[1].split(',')) {
      const trimmed = n.trim();
      if (trimmed) names.add(trimmed);
    }
  }
  // Match: export const/function NAME = ...
  for (const m of src.matchAll(/export\s+(?:const|function|class)\s+(\w+)/g)) {
    names.add(m[1]);
  }
  return names;
}

// Extract declared names from index.d.ts
function getDtsExports(src) {
  const names = new Set();
  // Match: export (const|function|class|interface|type) NAME
  for (const m of src.matchAll(/export\s+(?:const|function|class|interface|type)\s+(\w+)/g)) {
    names.add(m[1]);
  }
  return names;
}

const mjsExports = getMjsExports(mjs);
const dtsExports = getDtsExports(dts);

describe('index.d.ts completeness', () => {
  it('declares every index.mjs export', () => {
    const missing = [...mjsExports].filter((n) => !dtsExports.has(n));
    assert.deepEqual(missing, [], 'index.mjs exports missing from index.d.ts');
  });

  it('has no orphaned declarations not in index.mjs', () => {
    // type-only declarations (interface/type) have NO runtime export BY DESIGN —
    // only runtime-value declarations must pair up (this is what the empty body meant:
    // the file's own comment says "Orphaned type-only declarations are fine").
    const typeOnly = new Set(
      [...dts.matchAll(/export\s+(?:interface|type)\s+(\w+)/g)].map((m) => m[1]),
    );
    const orphans = [...dtsExports].filter((n) => !typeOnly.has(n) && !mjsExports.has(n));
    const untyped = [...mjsExports].filter((n) => !dtsExports.has(n));
    assert.deepEqual(orphans, [], 'index.d.ts must not declare unexported runtime values');
    assert.deepEqual(untyped, [], 'index.mjs must not export undeclared codes');
  });

  it('declares Tier type alias', () => {
    assert.ok(dts.includes('export type Tier'), 'Missing Tier type alias');
  });

  it('declares Format type alias', () => {
    assert.ok(dts.includes('export type Format'), 'Missing Format type alias');
  });

  it('declares ScrapeResult interface', () => {
    assert.ok(dts.includes('export interface ScrapeResult'), 'Missing ScrapeResult interface');
  });

  it('declares BulkScrapeResult interface', () => {
    assert.ok(
      dts.includes('export interface BulkScrapeResult'),
      'Missing BulkScrapeResult interface',
    );
  });

  it('declares PagehaulError class', () => {
    assert.ok(dts.includes('export class PagehaulError'), 'Missing PagehaulError class');
  });

  it('declares scrapeUrl with 4 params (url, tier, format, opts?)', () => {
    assert.ok(dts.includes('url: string'), 'scrapeUrl missing url param');
    assert.ok(dts.includes('tier: Tier'), 'scrapeUrl missing tier param');
    assert.ok(dts.includes('format: Format'), 'scrapeUrl missing format param');
    assert.ok(dts.includes('opts?: ScrapeOpts'), 'scrapeUrl missing opts param');
  });

  it('declares bulkScrape with (urls, opts?)', () => {
    // why a regex, not a literal: the literal `'urls: string[],\n  opts?: ...'` asserted
    // a whitespace layout, not a signature. Prettier does not own .d.ts (format:check
    // globs *.mjs only), so any editor or hook that rewraps the declaration broke this
    // pin while the type contract was unchanged.
    assert.ok(
      /urls: string\[\],\s*opts\?: BulkScrapeOpts/.test(dts),
      'bulkScrape signature mismatch',
    );
  });

  it('declares crawl as AsyncGenerator', () => {
    assert.ok(
      dts.includes('AsyncGenerator<CrawlResult>'),
      'crawl must return AsyncGenerator<CrawlResult>',
    );
  });

  it('declares all 19 public error codes', () => {
    const errorCodes = [
      'SSRF_BLOCKED',
      'INVALID_URL',
      'INVALID_TIER',
      'TIER_EXCEEDED',
      'BROWSER_TIMEOUT',
      'BROWSER_CRASH',
      'BROWSER_UNAVAILABLE',
      'CRAWL_ABORTED',
      'FETCH_FAILED',
      'UPSTREAM_ERROR',
      'WAF_BLOCKED',
      'NOT_FOUND',
      'MEMORY_LIMIT',
      'EXTRACTION_FAILED',
      'PATH_TRAVERSAL',
      'BULK_LIMIT',
      'TIMEOUT_ERROR',
      'CONTENT_BLOCKED',
      'CONTENT_TOO_SHORT',
    ];
    for (const code of errorCodes) {
      assert.ok(dts.includes(`export const ${code}: string`), `Missing error code: ${code}`);
    }
  });
});
