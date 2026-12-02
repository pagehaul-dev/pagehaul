// SPDX-License-Identifier: MIT
// Clone-safe harness test: asserts the public artifact ships NO private
// workspace state. Runs on a fresh clone too (plain `it`) because clone-safety
// is a publish property that must hold on the public artifact.
//
// What it guards:
//   - the private doc dir (local source of truth) is not tracked and not shipped
//   - .claude/ (local agent config) is not tracked and not shipped
//   - local agent/editor/scratch state dirs are not tracked
//   - root CLAUDE.md/AGENTS.md carry the GENERATED banner (they are generated
//     root docs, not hand-edited private mirrors)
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
  // `src/<path>` and pass for the wrong reason, so the root itself is pinned. The root is
  // identified structurally (holds src/ + .gitignore), never by directory name — a fork
  // cloned into any other path must pass.
  it('REPO_ROOT resolves to the repository root, not the src/ cwd', () => {
    assert.ok(existsSync(join(REPO_ROOT, 'src')), `REPO_ROOT has no src/: ${REPO_ROOT}`);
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

  it('root docs carry no GENERATED banner or private-doc advertisement', () => {
    // why: root docs are the editable artifact for forks (which have no
    // sync-docs.mjs). A "GENERATED — regenerate with…" banner is a broken
    // reference in the public tree. The vault→root relationship is documented
    // in the vault source, where local agents read it — not in public.
    const BANNER = /GENERATED|sync-docs|do not edit directly/i;
    const ADVERTISING = /private|vault|confidential/i;
    for (const name of ['CLAUDE.md', 'AGENTS.md']) {
      const doc = join(REPO_ROOT, name);
      if (!existsSync(doc)) continue;
      const firstLine = readFileSync(doc, 'utf8').split('\n')[0];
      assert.ok(
        !BANNER.test(firstLine),
        `${name} first line carries a generated/banner marker (unprofessional for public): ${firstLine.slice(0, 160)}`,
      );
      assert.ok(
        !ADVERTISING.test(firstLine),
        `${name} first line advertises private-doc internals: ${firstLine.slice(0, 160)}`,
      );
    }
  });

  it('private doc dir paths are not referenced in tracked markdown', () => {
    // why: functional guard — names the private doc dir path by design to
    // detect leakage in tracked markdown. The literal is the detection target,
    // not an advertisement.
    const md = tracked.filter((f) => f.endsWith('.md'));
    const leaking = [];
    for (const f of md) {
      const text = readFileSync(join(REPO_ROOT, f), 'utf8');
      // Root docs are fully clean: the generator strips every private-dir
      // reference. Any such subdir path in tracked markdown is leakage; the
      // regex below is the detection surface (root docs naming a bare private
      // doc file are additionally caught by the detect-private backstop).
      for (const line of text.split('\n')) {
        if (/\.vault\//.test(line)) {
          leaking.push(`${f}: ${line.trim().slice(0, 120)}`);
        }
      }
    }
    assert.deepStrictEqual(
      leaking,
      [],
      `tracked markdown names private doc subdirs:\n${leaking.join('\n')}`,
    );
  });
});
