// SPDX-License-Identifier: MIT
// Pin: detect-private --at-commit/--since flag-value parsing.
// why: commit 3e186c3 filtered `--`-prefixed args into `options`, so
// options[idx + 1] read the *next flag* (e.g. "--since") instead of the
// oid, making git ls-tree receive "--since" and crash on every pre-push
// scan. Values must be read from the full args array while `--` end-of-
// options semantics for positionals stay intact.
// Mutation-verified: restore the old flags-only options array → RED → fix → GREEN.
//
// Family rule (not one call site):
//   --at-commit <oid> --since <oid>        hook's exact shape
//   --since <oid> --at-commit <oid>        reversed order
//   all-zero --since                       new-branch shape
//   --at-commit <oid> --since <oid> -- f   values parsed before `--`, file after

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const DETECT_PRIVATE = join(REPO_ROOT, 'scripts', 'detect-private.mjs');

const ALLZERO = '0000000000000000000000000000000000000000';

function runDetectPrivate(...args) {
  const res = spawnSync('node', [DETECT_PRIVATE, ...args], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
  });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

describe('detect-private --at-commit/--since args pin', () => {
  it('--at-commit <oid> --since <oid> exits 0, no git error', () => {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).stdout.trim();
    const result = runDetectPrivate('--at-commit', head, '--since', ALLZERO);
    assert.strictEqual(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    assert.ok(!/error:|usage:|unknown option/i.test(result.stderr), 'no git error in stderr');
  });

  it('--since <oid> --at-commit <oid> (reversed order) exits 0', () => {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).stdout.trim();
    const result = runDetectPrivate('--since', ALLZERO, '--at-commit', head);
    assert.strictEqual(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    assert.ok(!/error:|usage:|unknown option/i.test(result.stderr), 'no git error in stderr');
  });

  it('all-zero --since (new-branch shape) exits 0', () => {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).stdout.trim();
    const result = runDetectPrivate('--at-commit', head, '--since', ALLZERO);
    assert.strictEqual(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
  });

  it('--at-commit <oid> --since <oid> -- <file> parses values before `--`, treats file as positional', () => {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).stdout.trim();
    const result = runDetectPrivate(
      '--at-commit',
      head,
      '--since',
      ALLZERO,
      '--',
      'scripts/detect-private.mjs',
    );
    assert.strictEqual(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    assert.ok(!/error:|usage:|unknown option/i.test(result.stderr), 'no git error in stderr');
  });
});
