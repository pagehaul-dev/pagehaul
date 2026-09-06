// SPDX-License-Identifier: MIT
// Tests SCRAPER_MAX_TOKENS truncation (lines 480-481 in format.mjs).
// MAX_TOKENS is read at module load time via process.env.SCRAPER_MAX_TOKENS.
// ES module import hoisting prevents setting env var before import in the same file,
// so we use a subprocess with the env var pre-set.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, '..');

describe('extractReadable — 1MB size-gate truncation marker', () => {
  it('appends truncation marker when input exceeds 1MB', async () => {
    const { extractReadable } = await import('../lib/format.mjs');
    // Build HTML just over 1MB — pad a small valid article
    const pad = 'x'.repeat(1_000_050);
    const html = `<html><body><article><h1>Title</h1><p>${pad}</p></article></body></html>`;
    const result = await extractReadable(html, 'https://example.com');
    assert.ok(result, 'extractReadable should return a result');
    assert.ok(
      result.textContent.includes('[Content truncated at 1MB'),
      `expected truncation marker in textContent, got: ${result.textContent?.slice(-100)}`,
    );
    assert.ok(
      result.content.includes('[Content truncated at 1MB'),
      'expected truncation marker in content (HTML)',
    );
  });

  it('does NOT add truncation marker when input is under 1MB', async () => {
    const { extractReadable } = await import('../lib/format.mjs');
    const html =
      '<html><body><article><h1>Short</h1><p>Normal content.</p></article></body></html>';
    const result = await extractReadable(html, 'https://example.com');
    assert.ok(result, 'extractReadable should return a result');
    assert.ok(
      !result.textContent.includes('[Content truncated'),
      'should NOT have truncation marker for small input',
    );
  });
});

describe('formatMarkdown — token budget truncation (lines 480-481)', () => {
  it('truncates markdown when SCRAPER_MAX_TOKENS is set', () => {
    const script = `
import { formatOutput } from './lib/format.mjs';
const html = '<html><body><article><h1>Long</h1><p>' + 'Word '.repeat(20) + '</p></article></body></html>';
const out = await formatOutput(html, 'https://example.com', 'markdown');
if (!out.includes('[truncated to token budget]')) {
  process.stderr.write('NO_TRUNCATION_MARKER\\n');
  process.exit(1);
}
process.stdout.write('OK:' + out.length);
`;
    const result = execFileSync('node', ['--input-type=module', '-e', script], {
      cwd: srcDir,
      env: { ...process.env, SCRAPER_MAX_TOKENS: '5' },
      timeout: 30000,
    });
    const output = result.toString();
    assert.ok(output.startsWith('OK:'), `expected OK: output, got: ${output}`);
    const len = parseInt(output.slice(3), 10);
    assert.ok(len > 0, 'output should have content');
  });
});
