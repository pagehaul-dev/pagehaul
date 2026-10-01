// SPDX-License-Identifier: MIT
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, DEFAULTS } from '../lib/config.mjs';
import { PagehaulError, CONFIG_INVALID } from '../lib/errors.mjs';

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-cfg-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Write a config file into the throwaway dir and load from it. */
function withConfig(contents) {
  fs.writeFileSync(path.join(dir, 'scrape.config.json'), contents);
  return () => loadConfig(dir);
}

describe('a malformed config file fails closed', () => {
  // why the WHOLE family and not one reported case: the original defect was a
  // catch-all that warned and returned DEFAULTS, so EVERY broken shape was
  // equally silent. A pin covering only `[]` would pass while `"string"` or a
  // truncated file still downgraded quietly.
  const WRONG_SHAPES = [
    ['an array', '[]'],
    ['a string', '"string"'],
    ['null', 'null'],
    ['a number', '123'],
    ['a boolean', 'true'],
    ['truncated JSON', '{"tier": "light"'],
    ['an empty file', ''],
    ['trailing garbage', '{"tier":"light"} oops'],
  ];

  for (const [name, contents] of WRONG_SHAPES) {
    it(`rejects ${name}`, () => {
      assert.throws(withConfig(contents), (err) => {
        assert.ok(err instanceof PagehaulError, `not a PagehaulError: ${err}`);
        assert.equal(err.code, CONFIG_INVALID, `wrong code: ${err.code}`);
        // the operator must be told WHICH file — a config in cwd vs ~/.scrape
        // is not discoverable from the message otherwise
        assert.match(err.message, /scrape\.config\.json/, `no filename in: ${err.message}`);
        return true;
      });
    });
  }

  // why this arm: a loadConfig that ALWAYS throws satisfies every case above.
  // The regression was silent degradation, so the passing case is the one that
  // actually distinguishes "rejects broken" from "broken".
  it('CONTROL: a valid partial config still merges with DEFAULTS', () => {
    const cfg = withConfig('{"tier":"light"}')();
    assert.equal(cfg.tier, 'light');
    assert.equal(cfg.format, DEFAULTS.format);
    assert.equal(cfg.concurrency, DEFAULTS.concurrency);
  });

  it('CONTROL: a missing file is still normal — ENOENT returns DEFAULTS', () => {
    // scope boundary: "a missing file is normal, a broken file is not". Without
    // this the fix would make every first run without a config file fail.
    assert.deepEqual(loadConfig(dir), { ...DEFAULTS });
  });

  it('still strips prototype-polluting keys from a valid object', () => {
    const cfg = withConfig('{"tier":"light","__proto__":{"polluted":true}}')();
    assert.equal(cfg.tier, 'light');
    assert.equal({}.polluted, undefined, '__proto__ key leaked onto Object.prototype');
  });

  it('does not fall through to the home config when the project one is broken', () => {
    // why: warn-and-continue would have walked to ~/.scrape/config.json and
    // merged THAT over DEFAULTS — still silent, still the original defect.
    const bad = withConfig('[]');
    assert.throws(bad, (err) => err.code === CONFIG_INVALID);
  });
});

// The plan recorded tierCap as dead validation with zero consumers. Verified
// false on the current code: scrape.mjs:231 turns it into maxTierIdx, which
// autoEscalate slices TIER_ORDER with. The pin below proves the chain is live —
// a validator with no consumer cannot fail a behavioural assertion.
describe('tierCap is validated AND consumed', () => {
  it('the validator is reachable — an invalid tierCap is dropped, not merged', () => {
    const cfg = withConfig('{"tier":"light","tierCap":"not-a-tier"}')();
    assert.equal(cfg.tier, 'light');
    assert.ok(
      cfg.tierCap === undefined || cfg.tierCap === null,
      `invalid tierCap survived: ${cfg.tierCap}`,
    );
  });

  it('a valid tierCap survives validation and reaches the caller', () => {
    const cfg = withConfig('{"tier":"auto","tierCap":"light"}')();
    assert.equal(cfg.tierCap, 'light', 'valid tierCap was dropped by the validator');
  });

  it('CONSUMERS: scrape.mjs derives maxTierIdx from tierCap', async () => {
    // The loadConfig half is proven above; this proves the half that makes the
    // validator mean anything — that the value is actually read by the caller.
    const src = fs.readFileSync(new URL('../scrape.mjs', import.meta.url), 'utf8');
    assert.match(
      src,
      /merged\.tierCap\s*\|\|\s*\(process\.env\.PROFILE\s*===\s*'lite'/,
      'scrape.mjs no longer derives tierCap from merged config — the validator is dead again',
    );
    assert.match(
      src,
      /maxTierIdx\s*=\s*tierCap\s*\?\s*TIER_ORDER\.indexOf\(tierCap\)\s*:\s*3/,
      'tierCap is read but never converted into the engine maxTierIdx bound',
    );
  });
});
