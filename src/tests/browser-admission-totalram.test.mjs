// SPDX-License-Identifier: MIT
// ─── Browser admission: totalMB defaults to os.totalmem() ──────────────────────
// Task 7: canAdmitBrowser() must default totalMB from os.totalmem() instead of
// the hardcoded 2765 (2.7GB), which OOMed 1GB hosts by admitting browsers at
// 90% of 2765MB = 2488MB. The mock is registered BEFORE the dynamic import so
// browser-admission.mjs's `import * as os from 'node:os'` sees the stub.
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockExternal } from './helpers/module-mock.mjs';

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
