// SPDX-License-Identifier: MIT
// FU-SEC-5 pin: the root-sweep guard in lib/session.mjs has no coverage anywhere.
//
// why: `sweepSessions()` recursively DELETES session directories. Its precondition
// `if (_isRoot && !SESSION_SWEEP_ALLOW_ROOT) throw SESSION_SWEEP_ROOT` is the only
// thing stopping a root-run sweep from removing directories it must not. The guard
// was imported by tests/session.test.mjs and never asserted against — `rg "_isRoot"
// tests/` returns only the import line. A regression here is silent: the sweep still
// runs, still logs, still returns plausible counts. It just deletes the wrong thing.
//
// Both inputs (`_isRoot`, `SESSION_SWEEP_ALLOW_ROOT`) are MODULE-LOAD CONSTANTS, so
// they cannot be varied in-process — an in-file import would freeze them at this
// box's real uid (1000) and every assertion below would pass VACUOUSLY. Each case
// therefore runs in a child process that overrides `process.getuid` BEFORE importing
// session.mjs. `process.getuid` is a plain writable property, which is what makes
// this possible at all; if that ever stops being true this file fails loudly rather
// than going quietly green.
//
// The family is looped (CASES), not spot-checked: the guard has two independent
// inputs and both branches of each must hold, or a "fix" that inverts one can pass
// a single-case test.
//
// TWO defects in this file were found by mutation-proving it, both of which made it
// green for the wrong reason — recorded at each fix site.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SESSION_MJS = resolve(__dirname, '..', 'lib', 'session.mjs');

// Each case rewrites getuid BEFORE the import, because the module snapshots uid at
// load. `uid: null` deletes the property, exercising the
// `typeof process.getuid === 'function'` guard — a platform without getuid must be
// treated as NOT root, or the guard would throw on Windows and macOS.
const CASES = [
  {
    name: 'root without allow-root: throws SESSION_SWEEP_ROOT',
    uid: 0,
    allowRoot: null,
    expectThrow: true,
  },
  {
    name: 'root WITH allow-root: proceeds',
    uid: 0,
    allowRoot: '1',
    expectThrow: false,
  },
  {
    name: 'non-root without allow-root: proceeds (guard must not over-block)',
    uid: 1000,
    allowRoot: null,
    expectThrow: false,
  },
  {
    name: 'non-root WITH allow-root: proceeds',
    uid: 1000,
    allowRoot: '1',
    expectThrow: false,
  },
  {
    name: 'no getuid on platform: treated as non-root, proceeds',
    uid: null,
    allowRoot: null,
    expectThrow: false,
  },
];

// The session must be OLDER than the TTL, or it is never a deletion candidate
// (`ageMs > ttlMs`, session.mjs:283) and the sweep deletes nothing regardless of
// where the guard sits. MUTATION-PROVEN: with a freshly-created fixture, moving the
// guard to AFTER the rmSync loop left this file GREEN — the assertion passed because
// nothing was ever at risk, not because the guard ran first.
const DAY_MS = 24 * 3600_000;

function makeFixture(name = 'aaaa1111') {
  const dir = mkdtempSync(join(tmpdir(), 'root-guard-'));
  const sess = join(dir, name);
  mkdirSync(sess, { recursive: true });
  writeFileSync(join(sess, 'meta.json'), '{}');
  const old = new Date(Date.now() - 30 * DAY_MS); // default TTL is 24h
  utimesSync(sess, old, old);
  return { dir, marker: join(sess, 'meta.json') };
}

// Runs sweepSessions in a child with a faked uid, against a private fixture.
// A per-case fixture is required, not a convenience: the sweep DELETES what it
// finds, so a shared fixture is destroyed by the first case that proceeds and every
// later assertion about "still there" passes vacuously.
function runSweep({ uid, allowRoot }) {
  const fixture = makeFixture();
  try {
    const script = `
      ${uid === null ? 'delete process.getuid;' : `process.getuid = () => ${uid};`}
      const { sweepSessions, _isRoot, SESSION_SWEEP_ALLOW_ROOT } = await import(${JSON.stringify(pathToFileURL(SESSION_MJS).href)});
      const fs = await import('node:fs');
      let threw = null;
      try {
        sweepSessions({ dir: ${JSON.stringify(fixture.dir)}, log: () => {} });
        threw = null;
      } catch (err) {
        threw = err.code || err.message;
      }
      process.stdout.write(JSON.stringify({
        threw, _isRoot, SESSION_SWEEP_ALLOW_ROOT,
        markerStillExists: fs.existsSync(${JSON.stringify(fixture.marker)}) ? 1 : 0,
      }));
    `;
    const env = { ...process.env };
    // Explicitly clear both so an ambient value in the developer's shell cannot
    // decide the outcome — otherwise this pin passes or fails for reasons outside
    // the code under test.
    delete env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT;
    delete env.PAGEHAUL_SESSION_SWEEP_DISABLE;
    delete env.PAGEHAUL_SESSION_TTL_HOURS;
    if (allowRoot !== null) env.PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT = allowRoot;

    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env,
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.equal(r.status, 0, `child failed (uid=${uid}, allow=${allowRoot}):\n${r.stderr}`);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

describe('FU-SEC-5: sweepSessions root guard', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const { threw } = runSweep(c);
      if (c.expectThrow) {
        assert.equal(threw, 'SESSION_SWEEP_ROOT', 'root sweep without allow-root must be refused');
      } else {
        assert.equal(threw, null, `sweep must proceed here, but threw ${threw}`);
      }
    });
  }

  // The guard must fire BEFORE anything is deleted. A throw that happens after the
  // recursive delete has already run leaves the damage done while the error message
  // still looks like a successful refusal.
  //
  // The control matters as much as the assertion: `markerStillExists` proves the
  // fixture was a genuine deletion candidate, without which "still exists" would
  // pass even if the guard were removed entirely.
  it('refuses BEFORE deleting anything (guard fires first, fixture really was at risk)', () => {
    const blocked = runSweep({ uid: 0, allowRoot: null });
    assert.equal(blocked.threw, 'SESSION_SWEEP_ROOT');
    assert.equal(
      blocked.markerStillExists,
      1,
      'session dir was deleted despite the guard throwing — guard runs too late',
    );

    // Control: the same fixture under a non-root uid IS swept. If this ever fails,
    // the assertion above is vacuous and the ordering test proves nothing.
    const control = runSweep({ uid: 1000, allowRoot: null });
    assert.equal(control.threw, null, 'control sweep should proceed');
    assert.equal(
      control.markerStillExists,
      0,
      'control sweep did NOT delete the expired session — fixture is not a real ' +
        'deletion candidate, so the "refuses before deleting" assertion is vacuous',
    );
  });

  // Constants are the guard's inputs. If either is computed wrong the behavioural
  // cases above can still pass while the wiring is broken.
  it('_isRoot reflects the platform uid', () => {
    assert.equal(runSweep({ uid: 0, allowRoot: null })._isRoot, true);
    assert.equal(runSweep({ uid: 1000, allowRoot: null })._isRoot, false);
    // No getuid at all must read as non-root, never as root.
    assert.equal(runSweep({ uid: null, allowRoot: null })._isRoot, false);
  });

  it('SESSION_SWEEP_ALLOW_ROOT reads the env var', () => {
    assert.equal(runSweep({ uid: 0, allowRoot: null }).SESSION_SWEEP_ALLOW_ROOT, false);
    assert.equal(runSweep({ uid: 0, allowRoot: '1' }).SESSION_SWEEP_ALLOW_ROOT, true);
  });
});
