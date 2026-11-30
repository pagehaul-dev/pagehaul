// SPDX-License-Identifier: MIT
// ─── `pagehaul init` must work in the PACKED layout ───────────────────────────
// Regression: `handleInit` located `scrape.config.json.example` by counting three
// `dirname` levels up from its own module URL. That is wrong in every layout that
// matters:
//
//   dev tree   src/lib/admin-commands.mjs  -> 3 up = repo root  (accidentally right;
//              the repo root also carries a copy, so CI and local runs stayed green)
//   packed     <proj>/node_modules/pagehaul/lib/admin-commands.mjs
//                           -> 3 up = <proj>/node_modules  (no such file — EVER)
//
// The example IS shipped: `src/package.json` `files[]` lists
// `scrape.config.json.example`, so it sits at the package root one level up. The
// shipped file is present and unreadable-by-3-levels in the same breath.
//
// This is the FIRST command a new user runs (README `--help`, Quickstart). It failed
// on 100% of real installs.
//
// WHY THIS HARNESS PACKS A REAL TARBALL rather than faking a directory layout: the
// defect is precisely about what npm actually ships. `npm pack` enforces `files[]`,
// so the tarball IS the shipped artifact — a hand-built fixture can assert anything.
//
// WHY IT DOES NOT RUN `npm install`: that would fetch 8 runtime deps from the registry
// and make a UNIT test depend on the network — the exact defect Task 50 files for four
// other files in this suite. Instead the tarball is extracted over a symlink to the
// already-installed `src/node_modules`, so dependency resolution works with no network.
// The tarball is still the real artifact; only the dependency fetch is replaced.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = 'scrape.mjs';

/**
 * Pack, install-into-tmp, and run `init`. Returns { status, stdout }.
 * @returns {{ status: number, output: string }}
 */
function runInitFromPackedLayout() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-pack-'));
  try {
    // shell: true — npm is npm.cmd on Windows, which execFileSync cannot
    // launch directly; cmd.exe shims it. The pack destination is mkdtemp-made,
    // so no user input reaches the shell.
    execFileSync('npm', ['pack', '--pack-destination', tmp], {
      cwd: SRC,
      stdio: 'pipe',
      shell: true,
    });
    const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'));
    assert.ok(tgz, 'npm pack produced no tarball');

    const pkgRoot = path.join(tmp, 'proj', 'node_modules', 'pagehaul');
    fs.mkdirSync(pkgRoot, { recursive: true });
    execFileSync('tar', ['-xzf', path.join(tmp, tgz), '-C', pkgRoot, '--strip-components=1'], {
      stdio: 'pipe',
    });
    // dependency resolution without a network fetch — see the header
    fs.symlinkSync(path.join(SRC, 'node_modules'), path.join(pkgRoot, 'node_modules'), 'dir');

    // why spawnSync rather than execFileSync: `init` is EXPECTED to fail before the
    // fix, and execFileSync throws on non-zero — which would make the regression
    // indistinguishable from a broken harness.
    const r = spawnSync(process.execPath, [path.join(pkgRoot, ENTRY), 'init'], {
      cwd: path.join(tmp, 'proj'),
      encoding: 'utf8',
      timeout: 60_000,
    });
    return {
      status: r.status,
      output: `${r.stdout ?? ''}${r.stderr ?? ''}`,
      configWritten: fs.existsSync(path.join(tmp, 'proj', 'scrape.config.json')),
    };
  } finally {
    // why the plan insists on this: the cleanup must run even when an assert above
    // throws, or a RED run leaks a full dependency tree into tmp on every attempt.
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

describe('T6 — `pagehaul init` in the packed layout', () => {
  it('resolves the example config from the shipped package root', () => {
    // why: assert the SHIPPED artifact contains the file first. Without this, a green
    // run could mean the example was dropped from `files[]` and the resolver became
    // correct only because there was nothing to find — a fix that breaks the package
    // would pass.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-pack-probe-'));
    try {
      // shell: true — npm is npm.cmd on Windows, which execFileSync cannot
      // launch directly; cmd.exe shims it. The pack destination is mkdtemp-made,
      // so no user input reaches the shell.
      execFileSync('npm', ['pack', '--pack-destination', tmp], {
        cwd: SRC,
        stdio: 'pipe',
        shell: true,
      });
      const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'));
      const names = execFileSync('tar', ['-tzf', path.join(tmp, tgz)], { encoding: 'utf8' })
        .split('\n')
        .map((l) => l.replace(/^package\//, '').trim())
        .filter(Boolean);
      assert.ok(
        names.includes('scrape.config.json.example'),
        'the example config is not in the tarball — this pin would be vacuous',
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('exits 0 and writes a config from an installed package', () => {
    const { status, output, configWritten } = runInitFromPackedLayout();
    assert.equal(status, 0, `pagehaul init exited ${status} in the packed layout.\n${output}`);
    assert.ok(configWritten, `init exited 0 but wrote no scrape.config.json.\n${output}`);
    assert.doesNotMatch(output, /Example config not found/);
  });
});
