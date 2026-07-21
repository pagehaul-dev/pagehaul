// SPDX-License-Identifier: MIT
// ─── E2E SMOKE TEST ─────────────────────────────────────────────────────────
// Full pipeline test against live httpbin.org. Gated behind PAGEHAUL_E2E=1.
// why: zero E2E coverage — this verifies CLI → engine → format → stdout end-to-end.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const exec = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(__dirname, '..', 'scrape.mjs');

// why: PAGEHAUL_E2E=1 gate — httpbin.org may be unavailable; tests must not break CI
const itIfE2E = process.env.PAGEHAUL_E2E === '1' ? it : it.skip;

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

describe('E2E smoke (gated by PAGEHAUL_E2E=1)', () => {
  itIfE2E(
    'scrapes httpbin.org/html and returns markdown (backward compat, no subcommand)',
    async () => {
      const { stdout, code } = await runCli('https://httpbin.org/html', '--tier=ultralight');
      assert.equal(code, 0);
      assert.ok(stdout.length > 100, 'output should have content');
      assert.ok(!stdout.includes('<html'), 'markdown output should not contain raw HTML tags');
    },
  );

  itIfE2E('scrapes with explicit scrape subcommand', async () => {
    const { stdout, code } = await runCli(
      'scrape',
      'https://httpbin.org/html',
      '--tier=ultralight',
    );
    assert.equal(code, 0);
    assert.ok(stdout.length > 100, 'output should have content');
  });

  itIfE2E('returns JSON output format', async () => {
    const { stdout, code } = await runCli(
      'https://httpbin.org/html',
      '--tier=ultralight',
      '--format=json',
    );
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout);
    assert.ok(parsed.content, 'JSON should have content field');
    assert.ok(parsed.url, 'JSON should have url field');
  });

  itIfE2E('--help shows subcommand structure', async () => {
    const { stdout, code } = await runCli('--help');
    assert.equal(code, 0);
    assert.ok(stdout.includes('pagehaul'), 'help should mention pagehaul');
    assert.ok(stdout.includes('scrape'), 'help should list scrape subcommand');
    assert.ok(stdout.includes('crawl'), 'help should list crawl subcommand');
    assert.ok(stdout.includes('extract'), 'help should list extract subcommand');
    assert.ok(stdout.includes('map'), 'help should list map subcommand');
    assert.ok(stdout.includes('serve'), 'help should list serve subcommand');
  });

  itIfE2E('exits non-zero on invalid URL', async () => {
    const { code } = await runCli('not-a-url');
    assert.notEqual(code, 0, 'should fail on invalid URL');
  });
});
