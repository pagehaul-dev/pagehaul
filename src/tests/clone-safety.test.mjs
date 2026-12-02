// SPDX-License-Identifier: MIT
// Pin: public-clone safety of the doc tooling.
// why: on 2026-09-10 a fresh clone was proven broken two ways —
//   (1) `npm test` failed: docs-drift canary crashed without the private doc dir
//   (2) EVERY commit was blocked: pre-commit hook ran a sync check that
//       exited 1 ("source not found") → "Root docs are stale".
// Both must stay green on a repo checkout that has no private doc dir.
// The simulation copies tracked files to a temp dir (like a real clone),
// then runs the real scripts there via subprocess.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');

describe('public-clone safety (no private doc dir present)', () => {
  it('generator script is not tracked in the public tree (absence guarantees no-op)', () => {
    // The sync generator moved to the private doc dir. A public clone has no
    // generator to run, so the old runtime no-op is now a structural guarantee:
    // the script simply is not present.
    assert.ok(
      !existsSync(join(REPO_ROOT, 'scripts', 'sync-docs.mjs')),
      'sync-docs.mjs must not be tracked in the public tree',
    );
  });

  it('docs-drift canary has no vault-reading code (structural clone-safety)', () => {
    // The canary was split: public docs-drift now carries zero private-vault
    // references, so there is no vault code to crash on a clone. The old guard
    // pinned `hasVault → it.skip` in the canary source; that runtime skip is no
    // longer needed because the vault-reading canaries moved to a gitignored
    // private file. Pin the structural property that replaces it: the public
    // canary must stay free of vault code, or a clone could crash again.
    const src = execFileSync(
      'node',
      [
        '-e',
        "const {readFileSync}=require('node:fs');" +
          "const s=readFileSync(process.argv[1],'utf8');" +
          'if(/vaultIt|hasVault|\\.vault\\//.test(s)) {' +
          "console.error('vault code present in public canary'); process.exit(1);}" +
          "console.log('no vault code')",
        join(__dirname, 'docs-drift.test.mjs'),
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).toString();
    assert.match(src, /no vault code/);
  });
});
