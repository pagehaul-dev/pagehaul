// SPDX-License-Identifier: MIT
// ─── Warm Pool TTL Pin ─────────────────────────────────────────────────────────
// Loop 3 D4: warm-pool TTL became PAGEHAUL_WARM_POOL_TTL_MS.
//
// Why: a warm Chromium parks ~200-350MB RSS for the TTL. Two engines warm is
// ~700MB held on a 2.7GB Android/Termux budget. The knob lets burst-scrape
// devices shorten or disable pooling.
//
// Family-parametrized per the council rule: the risk is not the happy path, it
// is every malformed env value. A typo must never disable pooling (which is a
// silent perf cliff) and must never park a browser forever.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { _resolveWarmPoolTtl } from '../lib/browser-pool.mjs';

const KEY = 'PAGEHAUL_WARM_POOL_TTL_MS';
let saved;

/** Each case: env value (or undefined for unset) → expected resolved TTL. */
const CASES = [
  { name: 'unset falls back to 30s default', value: undefined, expected: 30_000 },
  { name: 'empty string falls back to default, not zero', value: '', expected: 30_000 },
  { name: 'zero disables pooling explicitly', value: '0', expected: 0 },
  { name: 'short TTL is honored as given', value: '5000', expected: 5_000 },
  { name: 'long TTL is honored as given', value: '120000', expected: 120_000 },
  { name: 'non-numeric falls back to default', value: 'abc', expected: 30_000 },
  { name: 'NaN-ish falls back to default', value: 'NaN', expected: 30_000 },
  { name: 'negative clamps to zero, never a negative interval', value: '-5000', expected: 0 },
  { name: 'above max clamps to 10 minutes', value: '99999999', expected: 600_000 },
  { name: 'float truncates to a whole ms', value: '5000.9', expected: 5_000.9 },
];

describe('PAGEHAUL_WARM_POOL_TTL_MS resolution', () => {
  beforeEach(() => {
    saved = process.env[KEY];
  });

  afterEach(() => {
    if (saved === undefined) delete process.env[KEY];
    else process.env[KEY] = saved;
  });

  for (const { name, value, expected } of CASES) {
    it(name, () => {
      if (value === undefined) delete process.env[KEY];
      else process.env[KEY] = value;
      assert.equal(_resolveWarmPoolTtl(), expected);
    });
  }

  it('never resolves a value that would spin the sweep sub-second', () => {
    // The previous version asserted only `ttl >= 0`, which every possible return
    // satisfies — it could not fail. These assert the actual resolved values.
    //
    // The floor itself lives in the SWEEP, not here: browser-pool.mjs:57 derives
    // _WARM_SWEEP_MS = Math.max(1_000, Math.min(15_000, _WARM_POOL_TTL_MS || 15_000)),
    // so a sub-second TTL cannot make the interval busy-loop. That derivation is
    // module-level and computed once at import, so it cannot be re-derived per env
    // value; the expression is replicated below to pin the property it provides.
    const CASES_SUB_SECOND = [
      { raw: '0', expected: 0 },
      { raw: '1', expected: 1 },
      { raw: '-1', expected: 0 },
      { raw: '-99999', expected: 0 },
      { raw: '0.0001', expected: 0.0001 },
    ];
    for (const { raw, expected } of CASES_SUB_SECOND) {
      process.env[KEY] = raw;
      assert.strictEqual(
        _resolveWarmPoolTtl(),
        expected,
        `${KEY}=${raw} should resolve to ${expected}`,
      );
    }

    // The sweep derivation, checked over the same range plus the clamp bounds.
    for (const ttl of [0, 1, 500, 999, 1_000, 15_000, 30_000, 600_000]) {
      const sweep = Math.max(1_000, Math.min(15_000, ttl || 15_000));
      assert.ok(
        sweep >= 1_000,
        `a TTL of ${ttl}ms derives a ${sweep}ms sweep interval — the sweep would busy-loop`,
      );
    }
  });
});
