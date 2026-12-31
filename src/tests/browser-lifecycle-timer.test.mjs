// SPDX-License-Identifier: MIT
// ─── forceKillChromium Close-Timer Tests ───────────────────────────────────────
// WHY: the close timeout in forceKillChromium is a Promise.race. The losing
// side of a race is NOT cancelled by winning — so when browser.close() wins
// (the normal case, a few ms), a live 5s setTimeout stayed pending. A pending
// ref'd timer holds the event loop open, so the process could not exit until it
// fired: every CLI scrape paid the full timeoutMs after its last browser died.
//
// These tests are mock-free by design: they drive forceKillChromium with a fake
// browser object and read the process's own timer table. (mock.module IS available
// under the sanctioned runner — the mock-free choice here is about avoiding a
// module mock for a plain function call, not a capability limit.)

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(join(__dirname, '..', 'lib', 'browser-lifecycle.mjs'), 'utf8');

/** Fake Playwright browser: close() resolves after `ms`, or never if ms is null.
 *  A hanging close is expressed as a never-resolving promise, NOT a long timer —
 *  an armed timer in the fake would itself hold the event loop open and add
 *  `ms` to the suite's runtime, which is the very defect under test. */
function fakeBrowser(ms = 0) {
  return {
    close() {
      if (ms === null) return new Promise(() => {}); // never settles
      return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
    },
    process: () => null, // no pid → the SIGKILL fallback is a no-op
  };
}

/** Pending ref'd timers Node currently holds, from its own accounting. */
function pendingTimers() {
  return process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
}

describe('forceKillChromium must not leave the close timeout armed', () => {
  let forceKillChromium;

  beforeEach(async () => {
    ({ forceKillChromium } = await import('../lib/browser-lifecycle.mjs'));
  });

  it('leaves no pending timer after a close that resolves immediately', async () => {
    const before = pendingTimers();
    // timeoutMs far exceeds the close duration, so the race is won by close()
    // and under the bug the 60s timer is STILL ARMED when this returns — the
    // count goes up by one and never comes back down. A strict equality against
    // the baseline is what distinguishes "cleared" from "fired eventually".
    await forceKillChromium(fakeBrowser(0), 60_000);
    assert.equal(
      pendingTimers(),
      before,
      `a ${60_000}ms close timer is still armed after the race was won — the process ` +
        'cannot exit until it fires, which is the whole defect',
    );
  });

  it('a second forceKillChromium does not accumulate timers', async () => {
    // The sibling: N closes leave N armed timers. Pins the count is flat across
    // repeated use, not just zero on the first call.
    const before = pendingTimers();
    for (let i = 0; i < 5; i++) await forceKillChromium(fakeBrowser(0), 60_000);
    assert.equal(
      pendingTimers(),
      before,
      'each forceKillChromium left a close timer armed — 5 closes means 5 armed timers',
    );
  });

  it('still takes the SIGKILL path when close hangs (fix must not disarm it)', async () => {
    // A hanging close must still fall through to the catch branch. With
    // timeoutMs=20 the race rejects and the (pid-less) fallback is a no-op,
    // but the function must return rather than hang.
    // why performance.now(): Date.now() is not monotonic and steps ±10s on this box across an
    // awaited timer — and the 5000ms ceiling here sits UNDER one full step, so a forward jump
    // reads as a broken close race that never broke. Measured; see tests/retry.test.mjs.
    const started = performance.now();
    await forceKillChromium(fakeBrowser(null), 20);
    const elapsed = performance.now() - started;
    assert.ok(
      elapsed < 5_000,
      `a hanging close did not fall through to the timeout — the race is broken (took ${elapsed.toFixed(1)}ms)`,
    );
  });

  it('forceKillChromium(null/undefined) is a no-op before reading browser.process', async () => {
    // Regression pin for the null guard: pool.close() and triggerShutdown() may call
    // forceKillChromium with a null browser in race windows. It must return immediately
    // instead of throwing on `browser.process?.()`.
    const before = pendingTimers();
    await forceKillChromium(null);
    await forceKillChromium(undefined);
    assert.equal(
      pendingTimers(),
      before,
      'forceKillChromium with no browser must not arm a timer or throw',
    );
  });
});

describe('the close timer is cleared, not merely fired', () => {
  // Behavioral tests above can be satisfied by an implementation that never arms
  // the timer at all. This pins the mechanism: armed AND cleared.
  it('captures the timer handle and clears it in a finally', () => {
    assert.match(
      SRC,
      /closeTimer\s*=\s*setTimeout\(/,
      'the close timeout must be captured into a handle so it can be cleared',
    );
    assert.match(
      SRC,
      /finally\s*\{[\s\S]{0,200}?clearTimeout\(closeTimer\)/,
      'the captured timer must be cleared in a finally, so the fast path releases it',
    );
  });

  it('does not arm a bare inline setTimeout inside Promise.race', () => {
    // The original bug's exact shape. A bare inline setTimeout has no handle to
    // clear, so this cannot be satisfied by the fix above.
    assert.doesNotMatch(
      SRC,
      /new Promise\(\([^)]*\)\s*=>\s*setTimeout\(/,
      'an inline setTimeout in the close race cannot be cleared — capture the handle',
    );
  });
});
