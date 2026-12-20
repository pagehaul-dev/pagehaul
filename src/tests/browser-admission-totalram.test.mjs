// SPDX-License-Identifier: MIT
// ─── Browser admission: totalMB defaults to os.totalmem() ──────────────────────
// Task 7: canAdmitBrowser() must default totalMB from os.totalmem() instead of
// the hardcoded 2765 (2.7GB), which OOMed 1GB hosts by admitting browsers at
// 90% of 2765MB = 2488MB. The mock is registered BEFORE the dynamic import so
// browser-admission.mjs's `import * as os from 'node:os'` sees the stub.
import { describe, it, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockExternal } from './helpers/module-mock.mjs';
import * as os from 'node:os';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

let canAdmitBrowser, _setMemoryState, _getMemoryState;

describe(
  'canAdmitBrowser defaults totalMB from os.totalmem()',
  { skip: !hasMockModule && 'requires --experimental-test-module-mocks' },
  () => {
    before(async () => {
      // Stub os.totalmem() to 1GB BEFORE importing browser-admission.mjs so its
      // `import * as os from 'node:os'` binds to the mock, not the real module.
      await mockExternal('node:os', {
        totalmem: () => 1024 * 1024 * 1024, // 1GB
      });
      const mod = await import('../lib/browser-admission.mjs');
      canAdmitBrowser = mod.canAdmitBrowser;
      _setMemoryState = mod._setMemoryState;
      _getMemoryState = mod._getMemoryState;
    });

    beforeEach(() => {
      _setMemoryState('normal');
    });

    it('refuses admission at ~122% RSS on a 1GB host (hardcoded 2765 would admit)', () => {
      // 4 browsers x 300MB = 1200MB estimate + real RSS -> ratio ~122% >= 95%
      // -> critical -> false. With hardcoded 2765MB: ratio ~45% -> normal -> true.
      const admitted = canAdmitBrowser(undefined, { activeBrowsers: 4, pendingLaunches: 0 });
      assert.strictEqual(
        admitted,
        false,
        '1GB host must not admit browsers at critical RSS estimate',
      );
      assert.strictEqual(_getMemoryState(), 'critical');
    });

    it('explicit totalMB still wins over os.totalmem() default', () => {
      assert.strictEqual(
        canAdmitBrowser(1_000_000, { activeBrowsers: 0, pendingLaunches: 0 }),
        true,
        'explicit totalMB must win over os.totalmem() default',
      );
    });

    it('source no longer contains the hardcoded 2765 literal', () => {
      const src = readFileSync(join(TEST_DIR, '..', 'lib', 'browser-admission.mjs'), 'utf8');
      assert.ok(!src.includes('2765'), 'hardcoded 2765 default must be removed');
    });
  },
);

// ─── bounded constrainedMemory() fallback pins ────────────────────────────────
// process.constrainedMemory() is a read-only Node global reading kernel cgroup v2
// memory.max — not importable, so pins stub/restore it directly:
//   unconstrained        -> returns 0
//   constrained+limited  -> returns the cgroup limit
//   constrained+unlimited-> returns a sentinel > os.totalmem() (e.g. UINT64_MAX)
// The fix picks the cgroup limit only when strictly below physical RAM; otherwise
// physical RAM is the ceiling. os.totalmem() is mocked to 1GB (1024 MB) in this
// file's describe before(), so all expectations below use that mocked value — the
// same value canAdmitBrowser() sees (module cached from the shared before()).
describe('canAdmitBrowser bounded constrainedMemory() fallback', () => {
  let canAdmitBrowser, _setMemoryState, _getMemoryState;
  let origConstrainedMemory;

  before(async () => {
    const mod = await import('../lib/browser-admission.mjs');
    canAdmitBrowser = mod.canAdmitBrowser;
    _setMemoryState = mod._setMemoryState;
    _getMemoryState = mod._getMemoryState;
  });

  beforeEach(() => {
    _setMemoryState('normal');
    origConstrainedMemory = globalThis.process.constrainedMemory;
  });

  afterEach(() => {
    globalThis.process.constrainedMemory = origConstrainedMemory;
  });

  it('PIN: constrained cgroup below physical RAM refuses admission (the cgroup bug)', () => {
    // mocked osTotal = 1024 MB; constrained = 500 MB (< osTotal) -> effective 500 MB
    globalThis.process.constrainedMemory = () => 500 * 1048576;
    const effectiveTotalMB = Math.round((500 * 1048576) / 1048576); // 500
    const realRssMB = process.memoryUsage().rss / 1048576;
    const browsersNeeded = Math.max(0, Math.ceil((0.95 * effectiveTotalMB - realRssMB) / 300)) + 1;
    const admitted = canAdmitBrowser(undefined, {
      activeBrowsers: browsersNeeded,
      pendingLaunches: 0,
    });
    assert.strictEqual(
      admitted,
      false,
      'admission must be capped by the cgroup limit, not physical RAM (pre-fix: 0 MB refused every launch)',
    );
    assert.strictEqual(_getMemoryState(), 'critical');
  });

  it('PIN: constrained === 0 falls back to os.totalmem(), never to 0 MB', () => {
    // mocked osTotal = 1024 MB; constrained = 0 -> effective must be 1024 MB, not 0
    globalThis.process.constrainedMemory = () => 0;
    const admitted = canAdmitBrowser(undefined, { activeBrowsers: 0, pendingLaunches: 0 });
    assert.strictEqual(
      admitted,
      true,
      'constrained===0 must fall back to osTotal — a 0-MB effective budget would refuse every launch',
    );
    assert.strictEqual(_getMemoryState(), 'normal');
  });

  it('PIN: constrained above os.totalmem() falls back to os.totalmem() (no sentinel inflation)', () => {
    // mocked osTotal = 1024 MB; constrained = sentinel > osTotal -> effective 1024 MB
    globalThis.process.constrainedMemory = () => 1024 * 1048576 * 2 + 1;
    const effectiveTotalMB = Math.round((1024 * 1048576) / 1048576); // 1024
    const realRssMB = process.memoryUsage().rss / 1048576;
    const browsersNeeded = Math.max(0, Math.ceil((0.95 * effectiveTotalMB - realRssMB) / 300)) + 1;
    const admitted = canAdmitBrowser(undefined, {
      activeBrowsers: browsersNeeded,
      pendingLaunches: 0,
    });
    assert.strictEqual(
      admitted,
      false,
      'sentinel constrained>osTotal must not inflate the budget past physical RAM',
    );
    assert.strictEqual(_getMemoryState(), 'critical');
  });

  it('PIN: explicit totalMB overrides constrainedMemory() and os.totalmem() both', () => {
    globalThis.process.constrainedMemory = () => 0;
    const admitted = canAdmitBrowser(1_000_000, { activeBrowsers: 0, pendingLaunches: 0 });
    assert.strictEqual(admitted, true, 'explicit totalMB must win over both fallbacks');
  });
});
