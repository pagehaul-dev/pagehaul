// SPDX-License-Identifier: MIT
// Pin: detect-private.mjs catches planted private content (RED) and passes
// clean trees (GREEN), across all scanner entry points.
// why: scanner blind spots (D1/D2/D3) let real secrets slip through; this pin
// mutation-verifies the fix: plant a secret → RED → remove → GREEN.
// Family rule: loops file-args, --staged, and default entry points against the
// same fixture so no sibling path escapes coverage.
// NOTE: no secret-shaped literals appear in this source. The scanner self-scans
// every tracked file, including this test, so a planted literal here would
// false-positive on itself. The secret lives only in the untracked fixture,
// created and destroyed within each test.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const SCANNER = join(REPO_ROOT, 'scripts', 'detect-private.mjs');
const FIXTURE = join(REPO_ROOT, 'src', 'tests', 'fixtures', 'private-pin.envrc');

// Provider-prefix secret built at runtime so no secret-shaped literal lives in
// this source file. `sk_live_` + 24 chars matches the provider-prefix pattern.
function plantedSecret() {
  const prefix = 'sk_live_';
  const body = 'a'.repeat(24);
  return `${prefix}${body}\n`;
}

function runScanner(args) {
  const res = spawnSync(process.execPath, [SCANNER, ...args], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
  });
  return { status: res.status, stderr: res.stderr || '' };
}

function setFixture(content) {
  const dir = dirname(FIXTURE);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(FIXTURE, content);
}

function removeFixture() {
  if (existsSync(FIXTURE)) unlinkSync(FIXTURE);
}

function gitAdd(path) {
  execFileSync('git', ['add', '--', path], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
  });
}

function gitUnstage(path) {
  execFileSync('git', ['rm', '--cached', '--', path], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
  });
}

describe('detect-private pin (D1/D2/D3)', () => {
  // Entry points exercised against the same fixture (family rule).
  const ENTRY_POINTS = [
    ['file-args', [FIXTURE]],
    ['--staged', ['--staged']],
    ['default', []],
  ];

  for (const [label, args] of ENTRY_POINTS) {
    it(`${label}: RED on planted secret, GREEN after removal`, () => {
      let staged = false;
      try {
        // Plant secret → expect RED
        setFixture(plantedSecret());
        if (label !== 'file-args') {
          gitAdd(FIXTURE);
          staged = true;
        }
        const red = runScanner(args);
        assert.equal(red.status, 1, `${label}: expected RED (exit 1) on planted secret`);

        // Remove secret → expect GREEN
        setFixture('');
        if (staged) gitAdd(FIXTURE); // refresh index to empty content
        const green = runScanner(args);
        assert.equal(green.status, 0, `${label}: expected GREEN (exit 0) after secret removed`);
      } finally {
        // Restore: unstage + delete fixture so the tree is left clean
        if (staged) {
          try {
            gitUnstage(FIXTURE);
          } catch {
            /* ignore if already not staged */
          }
        }
        removeFixture();
      }
    });
  }

  it('--staged: staged secret with clean worktree still RED (index, not worktree)', () => {
    let staged = false;
    try {
      // Stage the secret, then clean the worktree: the index holds the secret
      // while the worktree no longer contains it. --staged scans `git show :<path>`
      // index blobs, so it must still be RED — no TOCTOU bypass via worktree rewrite.
      setFixture(plantedSecret());
      gitAdd(FIXTURE);
      staged = true;
      setFixture(''); // worktree clean of the secret; index untouched
      const red = runScanner(['--staged']);
      assert.equal(red.status, 1, '--staged: expected RED on staged secret with clean worktree');
    } finally {
      if (staged) {
        try {
          gitUnstage(FIXTURE);
        } catch {
          /* ignore if already not staged */
        }
      }
      removeFixture();
    }
  });
});
