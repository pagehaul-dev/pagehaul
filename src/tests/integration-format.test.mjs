// SPDX-License-Identifier: MIT
// Integration tests for the format pipeline — HTML → clean → Markdown/JSON/HTML output.
// ponytail: uses FIXTURES from mock-server, no network required.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatOutput, cleanHtml, extractMetadata, extractTables } from '../lib/format.mjs';
import { FIXTURES } from './helpers/mock-server.mjs';

describe('integration: format pipeline', () => {
  it('converts static HTML to Markdown', async () => {
    const result = await formatOutput(FIXTURES.staticHtml, 'http://example.com', 'markdown');
    assert.ok(typeof result === 'string');
    assert.ok(result.includes('Hello World'), 'preserves heading');
    assert.ok(result.includes('formatted'), 'preserves inline formatting');
    assert.ok(result.includes('Item 1'), 'preserves list items');
    assert.ok(!result.includes('<h1>'), 'no raw HTML tags in markdown');
  });

  it('converts static HTML to HTML (sanitized)', async () => {
    const result = await formatOutput(FIXTURES.staticHtml, 'http://example.com', 'html');
    assert.ok(typeof result === 'string');
    assert.ok(result.includes('Hello World'), 'preserves heading');
    assert.ok(!result.includes('<script>'), 'scripts stripped');
    assert.ok(!result.includes('<style>'), 'styles stripped');
  });

  it('converts static HTML to JSON with metadata', async () => {
    const result = await formatOutput(FIXTURES.metadataHtml, 'http://example.com', 'json');
    assert.ok(typeof result === 'string');
    const parsed = JSON.parse(result);
    assert.ok(parsed.title, 'has title');
    assert.ok(parsed.content, 'has content');
  });

  it('strips dangerous tags from HTML output', async () => {
    const result = await formatOutput(FIXTURES.dangerousHtml, 'http://example.com', 'html');
    assert.ok(!result.includes('<script>'), 'script tags stripped');
    assert.ok(!result.includes('<style>'), 'style tags stripped');
    assert.ok(!result.includes('<iframe'), 'iframe tags stripped');
    assert.ok(!result.includes('alert('), 'inline JS stripped');
    assert.ok(result.includes('Safe Content'), 'safe content preserved');
  });

  it('handles empty HTML gracefully', async () => {
    const result = await formatOutput('', 'http://example.com', 'markdown');
    assert.ok(typeof result === 'string', 'returns a string');
  });

  it('extracts tables from table HTML', async () => {
    const tables = extractTables(FIXTURES.tableHtml);
    assert.ok(Array.isArray(tables));
    assert.ok(tables.length > 0, 'found at least one table');
    assert.ok(tables[0].headers.includes('Name'), 'table has header');
    assert.ok(tables[0].rows[0].includes('Alpha'), 'table has row data');
  });

  it('extracts metadata from metadata-rich HTML', async () => {
    const meta = extractMetadata(FIXTURES.metadataHtml);
    assert.ok(meta, 'returns metadata object');
    assert.ok(meta.openGraph?.title === 'OG Title', 'has og:title');
    assert.ok(meta.jsonLd.length > 0, 'has JSON-LD data');
  });

  it('cleans deeply nested HTML without stack overflow', async () => {
    const deep = FIXTURES.deepHtml(50);
    const result = cleanHtml(deep);
    assert.ok(typeof result === 'string');
    assert.ok(result.includes('Innermost'), 'innermost content preserved');
  });
});
