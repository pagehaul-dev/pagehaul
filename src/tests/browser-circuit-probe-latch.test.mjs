// SPDX-License-Identifier: MIT
// ─── Circuit Breaker Half-Open Probe Latch Tests ──────────────────────────────
// WHY: checkCircuitBreaker admits a HALF_OPEN probe by setting
// halfOpenProbeInFlight = true, and that latch is cleared only by
// recordBrowserSuccess (which deletes the whole entry) or by the next
// OPEN -> HALF_OPEN transition 60s later. But launchScrape records a failure
// ONLY for infrastructure errors, and records success only on the happy path.
// So a probe that ended in a non-infrastructure error — CONTENT_BLOCKED, a
// navigation refusal, a tier-race abort — or that hit an early `continue`
// (breaker open for a different engine, no persistent-context support)
// recorded neither. The latch stayed set, checkCircuitBreaker returned false
// for that engine forever, and a perfectly healthy browser was reported as
// BROWSER_UNAVAILABLE / "No browser installed".
//
// The symptom is indistinguishable from "no browser installed", which is why
// this failed silently: the operator reinstalls Chromium and nothing changes.

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RUNNER_SRC = readFileSync(join(__dirname, '..', 'lib', 'browser-runner.mjs'), 'utf8');

let breaker;

beforeEach(async () => {
  breaker = await import('../lib/browser-circuit.mjs');
  breaker._resetCircuitBreakers();
});

/** Drive an engine to HALF_OPEN and consume the single probe slot. */
function armHalfOpenProbe(engine = 'chromium') {
  for (let i = 0; i < 3; i++) breaker.recordBrowserFailure(engine); // → OPEN
  // 60s cooldown elapses → next check flips to HALF_OPEN and grants a probe
  const state = breaker._getCircuitBreaker(engine);
  state.lastTrip = Date.now() - 60_001;
  assert.equal(breaker.checkCircuitBreaker(engine), true, 'probe was not admitted');
  return state;
}

describe('a HALF_OPEN probe must not wedge the engine when it records no verdict', () => {
  it('re-releases the latch so a later attempt is admitted', () => {
    armHalfOpenProbe();
    // The probe concluded with a non-infrastructure error: neither
    // recordBrowserSuccess nor recordBrowserFailure ran.
    breaker.releaseHalfOpenProbe('chromium');
    assert.equal(
      breaker.checkCircuitBreaker('chromium'),
      true,
      'engine still refuses to launch after a probe that recorded no verdict — a healthy ' +
        'browser is permanently reported as BROWSER_UNAVAILABLE',
    );
  });

  it('admits exactly ONE probe on the first call after the cooldown', () => {
    // The sibling defect the fix above exposed. The OPEN -> HALF_OPEN branch
    // used to `return true` from inside itself, so the first probe after every
    // 60s cooldown was admitted WITHOUT taking the latch — the latch only
    // guarded the second and later calls. Concurrent scrapes that all arrived
    // after a cooldown therefore all passed and each launched a ~200MB
    // Chromium, breaching the project's 2.7GB memory budget. The latch exists
    // precisely to prevent that, and it did not.
    for (let i = 0; i < 3; i++) breaker.recordBrowserFailure('herd');
    breaker._getCircuitBreaker('herd').lastTrip = Date.now() - 60_001;

    assert.equal(breaker.checkCircuitBreaker('herd'), true, 'the first probe must be admitted');
    assert.equal(
      breaker.checkCircuitBreaker('herd'),
      false,
      'a second concurrent call was admitted too — the cooldown transition does not take ' +
        'the latch, so N concurrent scrapes all launch Chromium after one 60s cooldown',
    );
    assert.equal(
      breaker._getCircuitBreaker('herd').halfOpenProbeInFlight,
      true,
      'the first probe must hold the latch, not just be admitted',
    );
  });

  it('actually clears the latch the breaker reads (not just returns cleanly)', () => {
    // The test above calls releaseHalfOpenProbe and then re-checks admission.
    // Neutering the function body to a no-op still satisfies that call — it
    // returns, nothing throws — so the only way to pin the EFFECT is to read
    // the breaker's own state field. Mutation-proven: making the body a no-op
    // left the admission test green and turned this one red.
    armHalfOpenProbe('effect');
    // Re-read AFTER admission: checkCircuitBreaker mutates the same object the
    // earlier _getCircuitBreaker call returned, but read fresh so the assertion
    // cannot pass or fail on a stale snapshot.
    const state = breaker._getCircuitBreaker('effect');
    assert.equal(state.halfOpenProbeInFlight, true, 'probe slot was not taken — pin is vacuous');
    breaker.releaseHalfOpenProbe('effect');
    assert.equal(
      state.halfOpenProbeInFlight,
      false,
      'releaseHalfOpenProbe returned without clearing the latch the breaker reads',
    );
  });

  it('is a no-op for a CLOSED breaker (must not resurrect or mutate one)', () => {
    breaker.releaseHalfOpenProbe('never-seen');
    assert.equal(breaker._getCircuitBreaker('never-seen'), undefined);
  });

  it('does not clear a latch that was never set', () => {
    const state = armHalfOpenProbe();
    state.halfOpenProbeInFlight = false;
    breaker.releaseHalfOpenProbe('chromium');
    assert.equal(state.halfOpenProbeInFlight, false, 'release must not flip a false latch true');
  });

  it('recordBrowserSuccess still fully resets the breaker', () => {
    // Guard the fix against regressing the path that already worked: a success
    // deletes the entry, so the next check sees no breaker at all and admits.
    armHalfOpenProbe('a');
    breaker.recordBrowserSuccess('a');
    assert.equal(breaker.checkCircuitBreaker('a'), true);
  });

  it('recordBrowserFailure still re-trips a HALF_OPEN probe that genuinely failed', () => {
    // A real infra failure during the probe takes failures past the threshold,
    // so the breaker goes back to OPEN. That is correct and must be preserved —
    // releaseHalfOpenProbe must not make a failing engine look healthy.
    armHalfOpenProbe('b');
    breaker.recordBrowserFailure('b');
    assert.equal(
      breaker._getCircuitBreaker('b').state,
      'OPEN',
      'a failed probe must re-trip the breaker, not silently re-admit the engine',
    );
    assert.equal(breaker.checkCircuitBreaker('b'), false, 'OPEN must refuse immediately');
  });
});

describe('launchScrape releases the probe on every exit path', () => {
  // The release is in the per-iteration `finally`, not the `catch`, because the
  // `continue` paths leave the try block without ever reaching the catch.
  it('calls releaseHalfOpenProbe, and does so in the finally', () => {
    assert.match(
      RUNNER_SRC,
      /releaseHalfOpenProbe\(engine\.name\)/,
      'launchScrape must release the probe latch — nothing else does on a non-infra error',
    );
    const finallyIdx = RUNNER_SRC.indexOf('} finally {');
    assert.ok(finallyIdx > -1, 'the per-iteration finally not found — pin needs updating');
    const finallyEnd = RUNNER_SRC.indexOf('\n    }\n', finallyIdx);
    const finallyBlock = RUNNER_SRC.slice(finallyIdx, finallyEnd);
    assert.match(
      finallyBlock,
      /releaseHalfOpenProbe/,
      'the release must be in the finally, so the `continue` paths are covered too',
    );
  });

  it('imports the release from browser-circuit, not a local copy', () => {
    assert.match(
      RUNNER_SRC,
      /import\s*\{[^}]*releaseHalfOpenProbe[^}]*\}\s*from\s*'\.\/browser-circuit\.mjs'/s,
      'releaseHalfOpenProbe must come from the circuit module — a local reimplementation ' +
        'would not touch the latch the breaker actually reads',
    );
  });
});
