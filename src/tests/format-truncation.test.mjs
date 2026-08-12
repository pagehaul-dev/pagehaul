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
