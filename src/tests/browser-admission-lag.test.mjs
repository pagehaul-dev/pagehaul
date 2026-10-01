// SPDX-License-Identifier: MIT
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { canAdmitBrowser, _getMemoryState, _setMemoryState } from '../lib/browser-admission.mjs';

// why this pin: `canAdmitBrowser` ran a hysteresis state machine that lagged by one
// call. From `normal`, a ratio >= 0.95 only set `pressure`, and `pressure -> critical`
// was evaluated on the NEXT call — so the first admission decision taken at critical
// RSS returned `true` (admit). Measured: ratios 0.90 / 0.93 / 0.96 / 1.00 ALL admitted
// on call 1; only call 2 returned `false`. With one browser at ~282MB a single
// overshoot crosses the 0.95 line on its own, and this box has a 2.7GB budget.
//
// THE SINGLE-CALL SHAPE IS THE WHOLE POINT. A pin that "warms" the state with a prior
// call reproduces the original bug and passes green against it — the existing arm in
// browser-admission.test.mjs:213 does exactly that, with a comment saying so. Every arm
// here sets the starting state explicitly and calls ONCE.
//
// Determinism: `rssMB = process.memoryUsage().rss + (active + pending) * 300`, so the
// host's real RSS is an unknown addend. Each arm below uses a ONE-SIDED guarantee that
// holds no matter what the host is doing — an over-critical arm sets a FLOOR above the
// threshold, an admitting arm sets a CEILING far below it. Nothing here measures time or
// depends on the machine being quiet.

const _OVER_TOTAL_MB = 1500; // 5 browsers × 300MB → floor ratio 1.00 ≥ 0.95, before any real RSS
const _UNDER_TOTAL_MB = 100_000_000; // real RSS is noise at this scale

beforeEach(() => {
  // _memoryState is module-global and survives between arms; reset to a known cold start.
  _setMemoryState('normal');
});

describe('canAdmitBrowser judges the call it is making, not the previous one', () => {
  // FAMILY: loop the state/ratio combinations, not the single reported one. A fix that
  // only special-cases the `normal` start would leave every sibling transition lagging.
  const OVER_CRITICAL = [
    { start: 'normal', why: 'the reported defect: cold state, first call at critical RSS' },
    { start: 'pressure', why: 'a sibling transition — pressure at critical RSS' },
    { start: 'critical', why: 'staying critical at critical RSS' },
  ];

  for (const { start, why } of OVER_CRITICAL) {
    it(`refuses on the FIRST call from '${start}' at >=95% RSS`, () => {
      _setMemoryState(start);
      const admitted = canAdmitBrowser(_OVER_TOTAL_MB, { activeBrowsers: 5, pendingLaunches: 0 });
      assert.equal(
        admitted,
        false,
        `${why}: the guard lagged, so a critical-RSS scrape was ADMITTED — state is now '${_getMemoryState()}'`,
      );
      assert.equal(
        _getMemoryState(),
        'critical',
        `${why}: admitted but the state was not recorded as critical`,
      );
    });
  }

  // Control: a healthy machine must still admit. Without this the fix would be a guard
  // that refuses every browser, which is a worse failure than the one it fixed.
  it('CONTROL: admits on a cold state at a low ratio', () => {
    _setMemoryState('normal');
    assert.equal(
      canAdmitBrowser(_UNDER_TOTAL_MB, { activeBrowsers: 0, pendingLaunches: 0 }),
      true,
      'a healthy machine was refused — the fix over-corrected into refusing everything',
    );
    assert.equal(_getMemoryState(), 'normal', 'state drifted on a healthy machine');
  });

  // Control: the hysteresis the task's scope boundary forbids changing must survive —
  // recover at <=85% means a machine that was critical and freed memory admits again.
  it('CONTROL: recovers from critical and admits again once memory is freed', () => {
    _setMemoryState('critical');
    assert.equal(
      canAdmitBrowser(_UNDER_TOTAL_MB, { activeBrowsers: 0, pendingLaunches: 0 }),
      true,
      'recovery hysteresis is gone — a freed machine stays blocked forever',
    );
    assert.equal(_getMemoryState(), 'normal', 'recovery did not clear the critical state');
  });
});
