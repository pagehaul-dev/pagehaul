// SPDX-License-Identifier: MIT
// Preflight runner test — stubs the check registry through the
// PREFLIGHT_TEST_CHECKS=1 seam so the battery itself is tested without
// running npm test, lint, or the release gate.
// TDD: this file fails RED until scripts/preflight.mjs implements the runner.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const PREFLIGHT = join(REPO_ROOT, 'scripts', 'preflight.mjs');

// A temp dir holding the stubbed check list (and, for the flaky test, the
// state-backed helper script). Recursively removed after each test.
function tmpDir() {
  return mkdtempSync(join(tmpdir(), 'preflight-test-'));
}

function writeList(dir, entries) {
  const list = join(dir, 'checks.json');
  writeFileSync(list, JSON.stringify(entries));
  return list;
}

function runPreflight(args, list) {
  return spawnSync(process.execPath, [PREFLIGHT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    env: {
      ...process.env,
      PREFLIGHT_TEST_CHECKS: '1',
      PREFLIGHT_TEST_CHECKS_LIST: list,
    },
  });
}

describe('preflight-runner (stubbed registry seam)', () => {
  it('runs every check on failure, reports all FAILs, exits 1', () => {
    const dir = tmpDir();
    try {
      const list = writeList(dir, [
        { name: 'alpha', cmd: [process.execPath, '-e', 'process.exit(1)'], fast: false },
        { name: 'beta', cmd: [process.execPath, '-e', 'process.exit(0)'], fast: false },
        { name: 'gamma', cmd: [process.execPath, '-e', 'process.exit(1)'], fast: false },
      ]);
      const res = runPreflight([], list);
      assert.strictEqual(res.status, 1);
      assert.ok(res.stderr.includes('FAIL alpha'), 'missing FAIL alpha');
      assert.ok(res.stderr.includes('PASS beta'), 'missing PASS beta');
      assert.ok(res.stderr.includes('FAIL gamma'), 'missing FAIL gamma');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 0 when all checks pass', () => {
    const dir = tmpDir();
    try {
      const list = writeList(dir, [
        { name: 'alpha', cmd: [process.execPath, '-e', 'process.exit(0)'], fast: false },
        { name: 'beta', cmd: [process.execPath, '-e', 'process.exit(0)'], fast: false },
      ]);
      const res = runPreflight([], list);
      assert.strictEqual(res.status, 0);
      assert.ok(res.stderr.includes('PASS alpha'));
      assert.ok(res.stderr.includes('PASS beta'));
      assert.ok(!res.stderr.includes('FAIL'));
      assert.ok(!res.stderr.includes('preflight passed'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--fast skips fast checks and prints quick check passed', () => {
    const dir = tmpDir();
    try {
      const list = writeList(dir, [
        { name: 'alpha', cmd: [process.execPath, '-e', 'process.exit(0)'], fast: false },
        { name: 'tests', cmd: [process.execPath, '-e', 'process.exit(1)'], fast: true },
      ]);
      const fastRes = runPreflight(['--fast'], list);
      assert.strictEqual(fastRes.status, 0);
      assert.ok(fastRes.stderr.includes('PASS alpha'));
      assert.ok(fastRes.stderr.includes('quick check passed'));
      assert.ok(!fastRes.stderr.includes('FAIL'));
      assert.ok(!fastRes.stderr.includes('tests'));

      const fullRes = runPreflight([], list);
      assert.strictEqual(fullRes.status, 1);
      assert.ok(fullRes.stderr.includes('FAIL tests'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('one-shot failure reruns once, passes on retry with flaky warning, exits 0', () => {
    const dir = tmpDir();
    const helper = join(dir, 'flaky-helper.mjs');
    const state = join(dir, 'flaky.state');
    // First invocation exits 1 (fail), second exits 0 (pass).
    writeFileSync(
      helper,
      "import { readFileSync, writeFileSync } from 'node:fs';\n" +
        'const state = process.argv[2];\n' +
        'let n = 0;\n' +
        "try { n = Number(readFileSync(state, 'utf8') || 0); } catch {}\n" +
        'writeFileSync(state, String(n + 1));\n' +
        'process.exit(n === 0 ? 1 : 0);\n',
    );
    try {
      const list = writeList(dir, [
        { name: 'flaky', cmd: [process.execPath, helper, state], fast: false },
      ]);
      const res = runPreflight([], list);
      assert.strictEqual(res.status, 0);
      assert.ok(/flaky/i.test(res.stderr), 'missing flaky warning');
      assert.ok(res.stderr.includes('PASS flaky'), 'missing PASS flaky');
      assert.strictEqual(
        Number(readFileSync(state, 'utf8')),
        2,
        'helper must be invoked exactly twice',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
