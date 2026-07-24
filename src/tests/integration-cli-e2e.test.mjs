// SPDX-License-Identifier: MIT
// CLI entry point E2E tests — full pipeline validation.
// SSRF blocks localhost, so full-pipeline tests are gated behind PAGEHAUL_E2E=1.
// Non-network tests (SSRF, --help, error handling) run unconditionally.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const exec = promisify(execFile);
const CLI = path.join(import.meta.dirname, '..', 'scrape.mjs');

// ─── Helpers ────────────────────────────────────────────────────────────────

async function runCli(...args) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [CLI, ...args], {
      timeout: 30_000,
      encoding: 'utf8',
    });
    return { stdout, stderr, code: 0 };
  } catch (err) {
    return { stdout: err.stdout || '', stderr: err.stderr || '', code: err.code || 1 };
  }
}

// why: PAGEHAUL_E2E=1 gate — httpbin.org may be unavailable; tests must not break CI
const itIfE2E = process.env.PAGEHAUL_E2E === '1' ? it : it.skip;

// ─── INT-001: SSRF blocks localhost URLs ─────────────────────────────────────

describe('INT-001: SSRF integration', () => {
  it('rejects localhost URLs with SSRF error and non-zero exit', async () => {
    const { code, stderr } = await runCli(
      'scrape',
      'http://127.0.0.1:9999/html',
      '--format=markdown',
      '--tier=ultralight',
    );
    assert.notEqual(code, 0, 'should exit non-zero on SSRF block');
    assert.ok(
      stderr.includes('SSRF') || stderr.includes('blocked'),
      `stderr should mention SSRF block, got: ${stderr}`,
    );
  });

  it('rejects localhost hostname', async () => {
    const { code, stderr } = await runCli(
      'scrape',
      'http://localhost:9999/html',
      '--tier=ultralight',
    );
    assert.notEqual(code, 0, 'should exit non-zero on SSRF block');
    assert.ok(
      stderr.includes('SSRF') || stderr.includes('blocked'),
      `stderr should mention SSRF block, got: ${stderr}`,
    );
  });
});

// ─── INT-002: --help output ─────────────────────────────────────────────────

describe('INT-002: --help output', () => {
  it('shows subcommand structure', async () => {
    const { stdout, code } = await runCli('--help');
    assert.equal(code, 0);
    assert.ok(stdout.includes('scrape'), 'should list scrape subcommand');
    assert.ok(stdout.includes('crawl'), 'should list crawl subcommand');
    assert.ok(stdout.includes('extract'), 'should list extract subcommand');
    assert.ok(stdout.includes('map'), 'should list map subcommand');
    assert.match(stdout, /doctor/);
    assert.match(stdout, /config/);
    assert.match(stdout, /completion/);
    assert.match(stdout, /init/);
  });
});

// ─── INT-003: Unknown flag handling ──────────────────────────────────────────

describe('INT-003: error handling', () => {
  it('exits non-zero on invalid URL', async () => {
    const { code } = await runCli('not-a-url');
    assert.notEqual(code, 0, 'should fail on invalid URL');
  });

  it('warns on unknown flag without crashing', async () => {
    const { stderr } = await runCli('scrape', 'https://example.com', '--tiem=ultralight');
    assert.ok(
      stderr.includes('tiem') || stderr.includes('Unknown flag'),
      `should warn about unknown flag, got: ${stderr}`,
    );
  });
});

// ─── INT-004/005: Full pipeline (network-gated) ─────────────────────────────

describe('INT-004 to INT-005: full pipeline (gated by PAGEHAUL_E2E=1)', () => {
  itIfE2E('scrape markdown produces valid markdown output', async () => {
    const { stdout, code } = await runCli(
      'scrape',
      'https://httpbin.org/html',
      '--format=markdown',
      '--tier=ultralight',
    );
    assert.equal(code, 0);
    assert.ok(stdout.includes('#'), 'markdown should contain headings');
    assert.ok(stdout.length > 100, 'markdown should have substantial content');
    assert.ok(!stdout.includes('<html'), 'markdown should not contain raw HTML');
  });

  itIfE2E('scrape JSON produces valid JSON schema', async () => {
    const { stdout, code } = await runCli(
      'scrape',
      'https://httpbin.org/html',
      '--format=json',
      '--tier=ultralight',
    );
    assert.equal(code, 0);
    const json = JSON.parse(stdout);
    assert.ok('content' in json, 'JSON should have content');
    assert.ok('url' in json, 'JSON should have url');
  });

  itIfE2E('scrape HTML output contains tags but no scripts', async () => {
    const { stdout, code } = await runCli(
      'scrape',
      'https://httpbin.org/html',
      '--format=html',
      '--tier=ultralight',
    );
    assert.equal(code, 0);
    assert.ok(stdout.includes('<'), 'HTML output should contain tags');
    assert.ok(!stdout.includes('<script>'), 'HTML should not contain script tags');
  });
});
