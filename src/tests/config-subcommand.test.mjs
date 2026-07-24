// SPDX-License-Identifier: MIT
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(__dirname, '..', 'scrape.mjs');

// ponytail: spawnSync captures both stdout and stderr on success — execFileSync drops stderr
function runCli(args) {
  const { stdout, stderr, status } = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return {
    stdout: stdout || '',
    stderr: stderr || '',
    exitCode: status ?? 1,
  };
}

describe('pagehaul config', () => {
  test('config shows resolved config with default values', () => {
    const result = runCli(['config']);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /tier\s+auto/);
    assert.match(result.stdout, /format\s+markdown/);
    assert.match(result.stdout, /browser\s+auto/);
  });

  test('config --path prints file path', () => {
    const result = runCli(['config', '--path']);
    assert.equal(result.exitCode, 0);
    assert.ok(result.stdout.includes('config') || result.stderr.includes('No config'));
  });

  test('config --raw shows JSON', () => {
    const result = runCli(['config', '--raw']);
    assert.equal(result.exitCode, 0);
    const output = result.stdout + result.stderr;
    assert.ok(output.includes('{') || output.includes('No config'));
  });
});
