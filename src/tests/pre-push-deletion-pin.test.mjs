// SPDX-License-Identifier: MIT
// Pin: pre-push is deletion-safe (D13).
// why: --at-commit crashes on branch-deletion pushes (all-zero local_oid), and the
// deletion path must not skip the main/master deletion ref check (Security HIGH #7).
// Mutation-verified: plant the old crashy/skipping behavior → RED → restore → GREEN.
// Family rule: tests deletion of main, deletion of master, and a normal push line.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const PRE_PUSH = join(REPO_ROOT, '.githooks', 'pre-push');

const ALLZERO = '0000000000000000000000000000000000000000';

function runPrePush(stdin) {
  const res = spawnSync('sh', [PRE_PUSH], {
    input: stdin,
    encoding: 'utf8',
    cwd: REPO_ROOT,
  });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

function deletionLine(branch) {
  return `refs/heads/${branch} ${ALLZERO} refs/heads/${branch} ${ALLZERO}\n`;
}

describe('pre-push deletion-safe pin (D13)', () => {
  // .githooks/pre-push is a POSIX shell script — `sh` is not available natively
  // on Windows, so the hook cannot run there. Skip cleanly on win32.
  const skipWin = () => process.platform === 'win32';

  it('deletion of main is blocked (exit 1 + blocked message)', () => {
    if (skipWin()) return;
    const result = runPrePush(deletionLine('main'));
    assert.strictEqual(result.status, 1, 'main deletion must exit 1');
    assert.ok(/blocked/i.test(result.stderr + result.stdout), 'main deletion must mention blocked');
  });

  it('deletion of master is blocked (exit 1 + blocked message)', () => {
    if (skipWin()) return;
    const result = runPrePush(deletionLine('master'));
    assert.strictEqual(result.status, 1, 'master deletion must exit 1');
    assert.ok(
      /blocked/i.test(result.stderr + result.stdout),
      'master deletion must mention blocked',
    );
  });

  it('normal push line on clean tree exits 0 (no crash)', () => {
    if (skipWin()) return;
    const { stdout } = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    const headOid = stdout.trim();
    const result = runPrePush(`refs/heads/feat/foo ${headOid} refs/heads/feat/foo ${ALLZERO}\n`);
    assert.strictEqual(result.status, 0, 'clean push must exit 0');
  });

  it('all-zero remote_oid (new branch) does not crash', () => {
    if (skipWin()) return;
    const { stdout } = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    const headOid = stdout.trim();
    const result = runPrePush(`refs/heads/feat/new ${headOid} refs/heads/feat/new ${ALLZERO}\n`);
    assert.strictEqual(result.status, 0, 'new-branch push must exit 0');
  });
});
