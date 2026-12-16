// SPDX-License-Identifier: MIT
// UBV-006/012: Real-user behavior P0 scenarios
// — Dev CLI scrape in all formats against live httpbin.org
// — User-friendly error messages for invalid input

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const CLI = fileURLToPath(new URL('../../scrape.mjs', import.meta.url));

// why: PAGEHAUL_E2E=1 gate — httpbin.org may be unavailable; tests must not break CI
const itIfE2E = process.env.PAGEHAUL_E2E === '1' ? it : it.skip;

// ─── UBV-006: Dev CLI scrape all formats ───────────────────────────────────
// Hits live httpbin.org — gated behind PAGEHAUL_E2E=1

describe('UBV-006: Dev CLI scrape all formats', () => {
  itIfE2E('markdown format produces valid output', async () => {
    const { stdout } = await exec(
      process.execPath,
      [CLI, 'scrape', 'https://httpbin.org/html', '--format=markdown', '--tier=ultralight'],
      { timeout: 30_000, encoding: 'utf8' },
    );
    assert.ok(stdout.length > 50, 'Markdown output should be substantial');
    assert.ok(
      stdout.includes('#') || stdout.includes('Herman Melville'),
      'Should contain page content',
    );
  });

  itIfE2E('JSON format produces valid schema', async () => {
    const { stdout } = await exec(
      process.execPath,
      [CLI, 'scrape', 'https://httpbin.org/html', '--format=json', '--tier=ultralight'],
      { timeout: 30_000, encoding: 'utf8' },
    );
    const json = JSON.parse(stdout);
    assert.ok(typeof json.title === 'string', 'title should be string');
    assert.ok(typeof json.content === 'string', 'content should be string');
    assert.ok(Array.isArray(json.links), 'links should be array');
  });

  itIfE2E('HTML format is sanitized', async () => {
    const { stdout } = await exec(
      process.execPath,
      [CLI, 'scrape', 'https://httpbin.org/html', '--format=html', '--tier=ultralight'],
      { timeout: 30_000, encoding: 'utf8' },
    );
    assert.ok(!stdout.includes('<script>'), 'HTML should not contain script tags');
    assert.ok(!stdout.includes('onerror='), 'HTML should not contain event handlers');
  });
});

// ─── UBV-012: Error messages user-friendly ─────────────────────────────────
// These tests fail before any network request — no E2E gate needed

describe('UBV-012: Error messages user-friendly', () => {
  it('invalid URL produces clear error', async () => {
    try {
      await exec(process.execPath, [CLI, 'scrape', 'not-a-url', '--tier=ultralight'], {
        timeout: 10_000,
        encoding: 'utf8',
      });
      assert.fail('Should have thrown');
    } catch (err) {
      const combined = `${err.message} ${err.stderr}`;
      assert.ok(
        combined.includes('valid URL') ||
          combined.includes('DNS') ||
          combined.includes('fetch failed'),
        'Error should mention valid URL or network failure',
      );
    }
  });

  it('invalid format produces clear error', async () => {
    try {
      await exec(process.execPath, [CLI, 'scrape', 'https://httpbin.org/html', '--format=csv'], {
        timeout: 10_000,
        encoding: 'utf8',
      });
      assert.fail('Should have thrown');
    } catch (err) {
      assert.ok(
        err.message.includes('format') || err.stderr.includes('format'),
        'Error should mention format',
      );
    }
  });
});
