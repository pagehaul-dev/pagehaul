// SPDX-License-Identifier: MIT
// why: PAGEHAUL_RATE_MAX knob — 09-12 soak proved the hardcoded 30/min/IP limit
// starves multi-client HTTP deployments (76/112 throttled). Family-parametrized
// over valid + every invalid shape so the knob can never silently disable
// rate limiting (fail-safe default 30 on anything out of range).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const SRC = resolve(fileURLToPath(new URL('../', import.meta.url)));

const CASES = [
  { env: undefined, blockedAt: 31 }, // default 30
  { env: '3', blockedAt: 4 },
  { env: '100', blockedAt: 101 },
  { env: 'abc', blockedAt: 31 }, // NaN → default
  { env: '', blockedAt: 31 }, // empty → default
  { env: '0', blockedAt: 31 }, // below floor → default
  { env: '-5', blockedAt: 31 },
  { env: '2.5', blockedAt: 31 }, // non-integer → default
  { env: '999999', blockedAt: 31 }, // above ceiling → default
];

for (const c of CASES) {
  test(`PAGEHAUL_RATE_MAX=${JSON.stringify(c.env)} blocks at request ${c.blockedAt}`, () => {
    const env = { ...process.env };
    delete env.PAGEHAUL_RATE_MAX;
    if (c.env !== undefined) env.PAGEHAUL_RATE_MAX = c.env;
    const r = spawnSync(
      process.execPath,
      [
        '-e',
        `import('./lib/serve-helpers.mjs').then(({ checkRateLimit }) => {
          let blockedAt = -1;
          for (let i = 1; i <= 200; i++) {
            if (!checkRateLimit('10.9.8.7')) { blockedAt = i; break; }
          }
          console.log(blockedAt);
        })`,
      ],
      { cwd: SRC, env, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, `child failed: ${r.stderr}`);
    assert.equal(Number(r.stdout.trim()), c.blockedAt);
  });
}
