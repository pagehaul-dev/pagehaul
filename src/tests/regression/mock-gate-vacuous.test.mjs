// SPDX-License-Identifier: MIT
// ─── A closed mock gate must fail, not report a vacuous green ─────────────────
// Regression: `tests/helpers/skip-no-mock-module.mjs` returns `hasMockModule =
// false` quietly when `mock.module` is unavailable, and every gated test body
// opens with `if (!hasMockModule) return`. On a new-enough Node run WITHOUT
// --experimental-test-module-mocks that is every one of them — so the file
// registers its tests, asserts nothing, and exits 0.
//
// Measured across the 30 mock-gated files before the fix: 337 tests registered
// bare against 403 through the runner. 66 silently absent, exit code 0. Six files
// registered ZERO tests and still exited 0, printing a summary with no test names
// under it — `node --test tests/serve-handlers.test.mjs` looked like a clean run.
//
// WHY EVERY SPAWN HERE IS `node <file>` AND NEVER `node --test <file>`.
// `node --test` cannot be nested: on Node 25 a `--test` process that spawns
// another `node --test` prints
//   "Warning: node:test run() is being called recursively within a test file.
//    skipping running files."
// and EXITS 0 without running anything. That is a second vacuous green, and it
// aims squarely at a pin of this shape — the first draft of this file used
// `node --test` and 7 of its 10 cases went RED on it. Executing the file directly
// reaches the same `process.exit(1)` in the helper with no runner in the way, so
// the contract is testable from inside a test at all. The hazard itself is pinned
// at the bottom of this file rather than left as folklore.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const TESTS = join(HERE, '..');
const SRC = join(TESTS, '..');
const RUNNER = join(SRC, 'scripts', 'test-runner.mjs');
const HELPER = 'skip-no-mock-module.mjs';
const MARKER = 'PAGEHAUL_TEST_RUNNER';
const GUARD_MESSAGE = /mock\.module is unavailable/;

/**
 * Execute a child with the marker STRIPPED, then apply the caller's overrides.
 *
 * why the delete: this file runs under the sanctioned runner, so `process.env`
 * already carries the marker and every child inherits it — which silently turns
 * every "bare" case below into a sanctioned one. That is not hypothetical: it is
 * what made the first run of this pin report 7 RED for the wrong reason. Bare is
 * the default here; the marker is opt-in per case.
 */
function run(args, env) {
  const childEnv = { ...process.env };
  delete childEnv[MARKER];
  const r = spawnSync('node', args, {
    cwd: SRC,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...childEnv, ...env },
    timeout: 120_000,
  });
  return { status: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// ─── The family ─────────────────────────────────────────────────────────────

// why a family and not the one flagship file: the class is "a gated file reached
// by the wrong entry point", and each of the 30 gated files is an independent
// instance of it. The guard lives in the shared helper, so pinning one file would
// leave the other 29 unpinned against the same regression.
const GATED_CASES = [
  { file: 'tests/serve-handlers.test.mjs', note: 'registered ZERO tests bare — 40 lost' },
  { file: 'tests/engine.test.mjs', note: 'the file Task 48 was filed against' },
  { file: 'tests/browser-admission.test.mjs', note: 'registered ZERO tests bare — 5 lost' },
  { file: 'tests/extract-cache-caller.test.mjs', note: 'added at T46 class 4' },
];

// A file that never imports the helper. The guard must not become a blanket ban:
// this has real assertions and must keep working unaided.
const UNGATED_CASE = 'tests/url-utils.test.mjs';

describe('T48 — a closed mock gate fails instead of reporting a vacuous green', () => {
  for (const c of GATED_CASES) {
    it(`fails an unsanctioned run of ${c.file} (${c.note})`, () => {
      const { status, out } = run([c.file]);
      assert.notEqual(
        status,
        0,
        `${c.file} exited 0 off the sanctioned runner. That is the vacuous green: every ` +
          `mock-gated body returned without asserting and the run reported success.`,
      );
      assert.match(
        out,
        GUARD_MESSAGE,
        `${c.file} failed, but not with the guard's message — it may be failing for an ` +
          `unrelated reason, which would make this case pass for the wrong reason.`,
      );
    });
  }

  it('the exit carries the command that would have worked', () => {
    // why: a bare non-zero exit with no guidance is the failure mode this fix was
    // chosen over — an agent or contributor meets a wall and has to go find out why.
    // The guard is only useful if it says what to type instead.
    const { out } = run([GATED_CASES[0].file]);
    assert.match(
      out,
      /scripts\/test-runner\.mjs/,
      'the guard must name the sanctioned entry point',
    );
    assert.match(out, /npm test/, 'the guard must name the full-suite entry point too');
  });

  it('does not fail when the sanctioned runner is the entry point', () => {
    // why: this is the branch that keeps Node 20-24.16 supported. Underneath the
    // marker, mock.module is STILL unavailable on this box — this run is as gated as
    // the ones above, and must still exit 0. A guard written to fail on
    // `!hasMockModule` rather than on the missing marker would break every old-Node
    // suite run, which is a supported configuration.
    const { status, out } = run([GATED_CASES[0].file], { [MARKER]: '1' });
    assert.equal(
      status,
      0,
      'the MARKER must be what suppresses the hard-fail, not mock.module being present',
    );
    assert.doesNotMatch(out, GUARD_MESSAGE);
  });

  it('leaves a file that never imports the helper working unaided', () => {
    // why: the guard is scoped to the mock gate on purpose. A blanket "no direct
    // node run in this repo" would be contributor-hostile, aimed at a 30-file
    // problem, and would break this very file.
    const { status, out } = run([UNGATED_CASE]);
    assert.equal(status, 0, `${UNGATED_CASE} must still run unaided`);
    assert.doesNotMatch(out, GUARD_MESSAGE);
    assert.match(out, /duration_ms/, `${UNGATED_CASE} produced no summary — not a real control`);
  });

  it('the runner passes the marker to the child it spawns', () => {
    // why: end-to-end coverage of this branch is the SUITE GATE ITSELF — if the
    // marker were not set, the 66 tests behind 6 files would fail `npm test` and
    // the gate would go red immediately, with a far louder signal than this. What
    // this case adds is the diagnosis: it names the cause instead of leaving the
    // next person to bisect six files. A narrow source read, scoped to the one
    // spawn call, is the honest way to do that — `node --test` cannot be nested
    // (see the header), so the behavior cannot be observed from in here directly.
    const src = readFileSync(RUNNER, 'utf8');
    assert.match(
      src,
      new RegExp(`execFileSync\\([\\s\\S]{0,200}env:`),
      'the runner must pass an explicit env to execFileSync',
    );
    assert.match(
      src,
      new RegExp(`${MARKER}:\\s*'1'`),
      `the runner must set ${MARKER} on the child env — without it every mock-gated ` +
        `file hard-fails under npm test`,
    );
  });

  it('no product file imports the helper, so the hard-fail cannot reach the CLI', () => {
    // why: THIS is the assertion that makes a process.exit in a shared test helper
    // safe. Nothing in lib/, serve.mjs, or scrape.mjs may import it — reached from
    // product code it would take down `npm start` and the MCP server. The scope was
    // agreed on exactly that basis, so the pin has to hold the line.
    const productFiles = [
      ...readdirSync(join(SRC, 'lib'))
        .filter((f) => f.endsWith('.mjs'))
        .map((f) => `lib/${f}`),
      'serve.mjs',
      'scrape.mjs',
    ];
    const offenders = productFiles.filter((f) =>
      readFileSync(join(SRC, f), 'utf8').includes(HELPER),
    );
    assert.deepEqual(
      offenders,
      [],
      `product files must not import ${HELPER} — it calls process.exit(1): ${offenders.join(', ')}`,
    );
    assert.ok(productFiles.length > 20, 'the scan is not vacuous — it found too few files');
  });

  it('the family still reaches the gate', () => {
    // why: if every gated file were migrated off mock.module, the cases above would
    // be asserting against files that no longer import the helper, and would pass
    // for the wrong reason — the guard would simply never run.
    const reachable = GATED_CASES.filter((c) =>
      readFileSync(join(SRC, c.file), 'utf8').includes(HELPER),
    );
    assert.deepEqual(
      reachable.map((c) => c.file),
      GATED_CASES.map((c) => c.file),
      'a family member no longer imports the helper — the pin covers a file that no ' +
        'longer reaches the gate',
    );
  });

  it('pin: `node --test` cannot be nested, and a nested run reports success', () => {
    // why: this is why every spawn above is `node <file>`. Pinned so the next person
    // does not spend an afternoon on a pin that "fails" because nothing ran.
    //
    // Conditional on the warning actually appearing, NOT on the skip persisting: if
    // Node ever allows nested runs, this stays green rather than reporting a defect
    // that no longer exists. What it asserts is only the pairing — when Node says it
    // skipped, nothing ran, and the exit code says success anyway.
    const { status, out } = run(['--test', UNGATED_CASE]);
    if (!/recursively within a test file/i.test(out)) {
      return; // Node allows nested runs now — nothing to assert, and nothing wrong.
    }
    assert.equal(
      status,
      0,
      'if Node skips a nested --test run it must not also report success, or any pin ' +
        'built on spawning one is measuring nothing',
    );
    assert.doesNotMatch(
      out,
      /duration_ms/,
      'a skipped nested run must not print a summary — the summary is what makes it ' +
        'read as a clean run',
    );
  });
});
