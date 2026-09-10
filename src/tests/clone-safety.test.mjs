// SPDX-License-Identifier: MIT
// Pin: public-clone safety of the vault tooling.
// why: on 2026-09-10 a fresh clone was proven broken two ways —
//   (1) `npm test` failed: docs-drift canary crashed without .vault/
//   (2) EVERY commit was blocked: pre-commit hook ran sync-docs --check
//       which exited 1 ("Vault file not found") → "Root shadows are stale".
// Both must stay green on a repo checkout that has no .vault/ directory.
// The simulation copies tracked files to a temp dir (like a real clone),
// then runs the real scripts there via subprocess.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');

describe('public-clone safety (no .vault/ present)', () => {
  const cloneDir = join(REPO_ROOT, 'src', 'tests', '.clone-sim-tmp');

  it('sync-docs --check exits 0 without .vault/ (pre-commit hook depends on this)', () => {
    rmSync(cloneDir, { recursive: true, force: true });
    try {
      mkdirSync(cloneDir, { recursive: true });
      cpSync(join(REPO_ROOT, 'scripts', 'sync-docs.mjs'), join(cloneDir, 'sync-docs.mjs'));
      // Minimal tree the script resolves against: ROOT = cloneDir.
      // No .vault/ — exactly a public clone.
      const out = execFileSync('node', ['sync-docs.mjs', '--check'], {
        cwd: cloneDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).toString();
      assert.ok(/no vault/i.test(out), `expected no-op message, got: ${out}`);
    } finally {
      rmSync(cloneDir, { recursive: true, force: true });
    }
  });

  it('docs-drift canary skips (not fails) without .vault/', () => {
    // Behavioral: run the real canary file with --test in a vault-less cwd
    // is not possible (the file resolves REPO_ROOT from its own location),
    // so pin the guard contract the canary must keep: hasVault → it.skip.
    // If someone removes the guard, public clones fail npm test again.
    const src = execFileSync(
      'node',
      [
        '-e',
        "const {readFileSync}=require('node:fs');" +
          "const s=readFileSync(process.argv[1],'utf8');" +
          "if(!/hasVault[\\s\\S]*it\\.skip/.test(s) || !s.includes('SKIPPED')) {" +
          "console.error('guard missing'); process.exit(1);}" +
          "console.log('guard intact')",
        join(__dirname, 'docs-drift.test.mjs'),
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).toString();
    assert.match(src, /guard intact/);
  });
});
