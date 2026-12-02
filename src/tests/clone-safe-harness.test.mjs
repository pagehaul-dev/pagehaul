// SPDX-License-Identifier: MIT
// Clone-safe harness test: asserts the public artifact ships NO private
// workspace state. Runs on a fresh clone too (plain `it`, not vaultIt) because
// clone-safety is a publish property that must hold on the public artifact.
//
// What it guards:
//   - .vault/ (private source of truth) is not tracked and not shipped
//   - .claude/ (local agent config) is not tracked and not shipped
//   - .kilo/, .agents/, .superpowers/, .execution/, CLAUDE-SESSION.md,
//     security-audit-plan.md, docs/superpowers/ are not tracked
//   - root CLAUDE.md/AGENTS.md carry the GENERATED banner (they are shadows,
//     not hand-edited private mirrors)
//
// All checks are live-derived from git (ls-files / check-ignore), so they hold
// on any clone regardless of what the maintainer's local machine has on disk.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// why: process.cwd() is `src/` under `npm test`, so a root-anchored ignore pattern was
// probed as `src/docs/superpowers/` and never matched — the test passed for the wrong reason.
// Resolve from this module's own location; matches container.test.mjs:28.
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Paths that must never be tracked in the public artifact. Mirrors the .gitignore
// private-workspace block so the test fails if .gitignore is loosened.
const PRIVATE_PATHS = [
  '.vault/',
  '.claude/',
  '.kilo/',
  '.agents/',
  '.superpowers/',
  '.execution/',
  'CLAUDE-SESSION.md',
  'security-audit-plan.md',
  'docs/superpowers/',
];

// git ls-files over every tracked file (the public artifact's file set).
function trackedFiles() {
  return execFileSync('git', ['ls-files'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).split('\n');
}

// git check-ignore exits 0 when the path is ignored, 1 when it is not.
// A missing path on a clone still reports its ignore status via the gitignore
// rules themselves, so this check is clone-safe.
function isIgnored(p) {
  try {
    execFileSync('git', ['check-ignore', p], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

describe('clone-safe harness: public artifact ships no private workspace state', () => {
  const tracked = trackedFiles();

  // why: every assertion below is root-anchored. Resolving the root wrong makes them probe
  // `src/<path>` and pass for the wrong reason, so the root itself is pinned.
  it('REPO_ROOT resolves to the repository root, not the src/ cwd', () => {
    assert.ok(REPO_ROOT.endsWith('pagehaul/'), `REPO_ROOT resolved to ${REPO_ROOT}`);
    assert.ok(existsSync(join(REPO_ROOT, '.gitignore')), 'root must carry .gitignore');
  });

  it('every private workspace path is gitignored', () => {
    const leaking = [];
    for (const p of PRIVATE_PATHS) {
      if (!isIgnored(p)) leaking.push(p);
    }
    assert.deepStrictEqual(
      leaking,
      [],
      `private workspace paths NOT gitignored (would ship to clones):\n${leaking.join('\n')}`,
    );
  });

  it('no private workspace path is tracked by git', () => {
    const leaking = [];
    for (const p of PRIVATE_PATHS) {
      const prefix = p.endsWith('/') ? p : `${p}/`;
      for (const f of tracked) {
        if (f === p || f.startsWith(prefix)) {
          leaking.push(f);
          break;
        }
      }
    }
    assert.deepStrictEqual(
      leaking,
      [],
      `private workspace paths tracked by git (leak into clones):\n${leaking.join('\n')}`,
    );
  });

  it('root shadows carry the exact neutral GENERATED banner (not a private-vault advertisement)', () => {
    const GENERATED_BANNER =
      '<!-- GENERATED — do not edit directly. Regenerate with: node scripts/sync-docs.mjs -->';
    const VAULT_ADVERTISING = /private|vault|source|confidential/i;
    for (const name of ['CLAUDE.md', 'AGENTS.md']) {
      const doc = join(REPO_ROOT, name);
      if (!existsSync(doc)) continue;
      const firstLine = readFileSync(doc, 'utf8').split('\n')[0];
      assert.strictEqual(
        firstLine,
        GENERATED_BANNER,
        `${name} banner is not the exact neutral GENERATED banner: ${firstLine.slice(0, 160)}`,
      );
      assert.ok(
        !VAULT_ADVERTISING.test(firstLine),
        `${name} banner advertises private-vault internals: ${firstLine.slice(0, 160)}`,
      );
    }
  });

  it('.vault/ is not referenced as a tracked path anywhere in tracked markdown', () => {
    const md = tracked.filter((f) => f.endsWith('.md'));
    const leaking = [];
    for (const f of md) {
      const text = readFileSync(join(REPO_ROOT, f), 'utf8');
      // Root shadows are now fully clean: sync-docs strips every .vault/
      // reference, so the former "sanctioned .vault/CLAUDE.md + .vault/AGENTS.md"
      // set is empty. Any .vault/ subdir path in tracked markdown is leakage;
      // the regex below is the detection surface (root shadows naming a bare
      // .vault/ file are additionally caught by the detect-private backstop).
      for (const line of text.split('\n')) {
        if (/\.vault\//.test(line)) {
          leaking.push(`${f}: ${line.trim().slice(0, 120)}`);
        }
      }
    }
    assert.deepStrictEqual(
      leaking,
      [],
      `tracked markdown names private .vault/ subdirs:\n${leaking.join('\n')}`,
    );
  });
});
