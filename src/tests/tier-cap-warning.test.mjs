// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIER_ORDER } from '../lib/constants.mjs';
import { PagehaulError, TIER_EXCEEDED } from '../lib/errors.mjs';
import { parseArgs } from '../lib/args.mjs';

// why this pin: `PROFILE=lite` caps tiers at `light`. For an EXPLICIT `--tier=balanced` that
// already threw TIER_EXCEEDED loudly. But `auto` — the very tier the error message tells users
// to switch to — escalated silently and returned light-tier results with nothing in the output
// explaining why. A benchmark or support repro is then wrong for a reason no one can see.
//
// The pin loops the SIBLING FAMILY on both axes the fix spans, because the defect class here is
// "one cap, one message, many callers" — the same shape the vault records for `fetchLight` vs
// `fetchUltraLight`. Both knobs that can set a cap are exercised (PROFILE=lite and tierCap), and
// every tier above the cap is exercised, so a fix that hard-codes 'light' or names only one knob
// still fails here.

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRAPE_MJS = join(__dirname, '..', 'scrape.mjs');

// Two targets, both chosen so NO arm touches the network:
//
// AUTO_TARGET — a closed loopback port. The cap warning is emitted before the fetch, and the
// fetch then fails instantly (SSRF refuses loopback at ~250ms). Pointing these arms at
// example.com instead cost 5.3s of real network per arm and made the pin depend on a third
// party being up. The SSRF error that follows the warning is irrelevant — the pin asserts on
// the warning's presence, not on what happens after it.
const AUTO_TARGET = 'http://127.0.0.1:1/';
// CAP_TARGET — the over-cap paths THROW before any fetch, so no connection is ever made.
// If a future refactor moved the check after the request, this target would take seconds and
// the TIER_EXCEEDED assertion would fail, so the timing is self-guarding.
const CAP_TARGET = 'https://example.com';

function runCli(args, { env = {}, cwd } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRAPE_MJS, ...args], {
      // NOTE: env is spread explicitly rather than inheriting process.env, so a PROFILE=lite
      // set in the developer's shell cannot silently disable half these arms.
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      err += d;
    });
    p.on('close', (code) => resolve({ status: code, stdout: out, stderr: err }));
  });
}

/** A scratch cwd carrying a scrape.config.json with the given tierCap. */
async function withTierCapConfig(tierCap, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pagehaul-t19-'));
  try {
    writeFileSync(join(dir, 'scrape.config.json'), JSON.stringify({ tierCap }));
    // ponytail: await here, not `return fn(dir)` — the finally would otherwise delete the
    // directory the moment the promise was CREATED, not resolved, and every child process
    // died with ENOENT uv_cwd.
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A scratch cwd with NO config file — for the PROFILE-only and no-cap arms. */
async function inEmptyDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pagehaul-t19-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('a tier cap is announced when it would silently downgrade auto', () => {
  // Family loop over the knobs. PROFILE=lite is installer-set; tierCap is the user-facing one
  // (KNOWN_FLAGS + scrape.config.json). Both produce a cap; both must announce it — and each
  // must name ITSELF, which is why the PROFILE arm gets an EMPTY dir: an earlier draft gave
  // it a tierCap config too, and since tierCap wins the precedence the message said "tierCap"
  // — the arm passed for the wrong reason on the wrong knob.
  const KNOBS = [
    ['PROFILE=lite', { env: { PROFILE: 'lite' }, cap: 'light', useConfig: false }],
    ['tierCap', { env: {}, cap: 'ultralight', useConfig: true }],
  ];

  for (const [knob, { env, cap, useConfig }] of KNOBS) {
    it(`warns on stderr when ${knob} caps an auto escalation`, async () => {
      const go = (cwd) => runCli([AUTO_TARGET, '--tier=auto'], { env, cwd });
      const { stdout, stderr } = useConfig
        ? await withTierCapConfig(cap, go)
        : await inEmptyDir(go);
      assert.match(
        stderr,
        new RegExp(`${knob} caps tiers at '${cap}'`),
        `no cap warning naming ${knob} on stderr, got:\n${stderr}`,
      );
      assert.match(stderr, /will not reach/, 'the warning must say what is being lost');
      // The load-bearing half of the plan's Verify: the warning must NOT contaminate stdout,
      // or it corrupts --format=json for every downstream consumer.
      assert.doesNotMatch(stdout, /caps tiers at/, 'cap warning leaked into stdout');
    });
  }

  it('CONTROL: no cap configured means no warning at all', async () => {
    // Without this, a warning that fires unconditionally would pass every arm above while
    // spamming every uncapped user's stderr on every run.
    const { stderr } = await inEmptyDir((cwd) => runCli([AUTO_TARGET, '--tier=auto'], { cwd }));
    assert.doesNotMatch(stderr, /caps tiers at/, `unexpected warning:\n${stderr}`);
  });

  it('CONTROL: an explicit tier AT the cap is not warned about', async () => {
    // `--tier=ultralight` under an `ultralight` cap is exactly what the user asked for.
    // Warning here would be noise, and would train users to ignore the real warning.
    const { stderr } = await withTierCapConfig('ultralight', (cwd) =>
      runCli([CAP_TARGET, '--tier=ultralight'], { env: {}, cwd }),
    );
    assert.doesNotMatch(stderr, /caps tiers at/, `unexpected warning:\n${stderr}`);
  });

  it('CONTROL: --quiet suppresses the note, like every other progress line', async () => {
    const { stderr } = await withTierCapConfig('light', (cwd) =>
      runCli([AUTO_TARGET, '--tier=auto', '--quiet'], { env: {}, cwd }),
    );
    assert.doesNotMatch(stderr, /caps tiers at/, `note survived --quiet:\n${stderr}`);
  });
});

describe('the over-cap error names WHICH knob set the cap', () => {
  // Family loop: every tier strictly above the cap must throw, and every message must name
  // the knob. A message that names only one knob, or that omits the source entirely, leaves
  // the user unable to act — the same defect the old "Increase maxTierIdx" suggestion had.
  const OVER_CAP = [
    ['ultralight', 'light'],
    ['ultralight', 'balanced'],
    ['ultralight', 'heavy'],
    ['light', 'balanced'],
    ['light', 'heavy'],
  ];

  for (const [cap, tier] of OVER_CAP) {
    it(`names the knob when tier=${tier} exceeds cap=${cap}`, async () => {
      const { stderr } = await withTierCapConfig(cap, (cwd) =>
        runCli([CAP_TARGET, `--tier=${tier}`], { env: {}, cwd }),
      );
      assert.match(stderr, /TIER_EXCEEDED/, `expected a refusal, got:\n${stderr}`);
      assert.match(
        stderr,
        /from tierCap/,
        `the message must name the knob that set the cap, got:\n${stderr}`,
      );
      assert.match(stderr, new RegExp(`max: ${cap}`));
    });
  }

  it('names PROFILE=lite when the env var is the source', async () => {
    const { stderr } = await runCli([CAP_TARGET, '--tier=balanced'], { env: { PROFILE: 'lite' } });
    assert.match(stderr, /TIER_EXCEEDED/);
    assert.match(stderr, /from PROFILE=lite/, `knob not named, got:\n${stderr}`);
  });

  it('the suggested tier is one the cap actually permits', async () => {
    // The static fallback read "--tier=light or lower", which under an `ultralight` cap names
    // the exact tier the user just had rejected. Advice the user cannot follow is the defect.
    for (const [cap, tier] of OVER_CAP) {
      const { stderr } = await withTierCapConfig(cap, (cwd) =>
        runCli([CAP_TARGET, `--tier=${tier}`], { env: {}, cwd }),
      );
      const suggested = /Suggestion: Use --tier=(\w+)/.exec(stderr)?.[1];
      assert.ok(suggested, `no tier suggested for cap=${cap} tier=${tier}, got:\n${stderr}`);
      assert.ok(
        TIER_ORDER.indexOf(suggested) <= TIER_ORDER.indexOf(cap),
        `suggested '${suggested}' is ABOVE the cap '${cap}' — unusable advice`,
      );
      assert.notEqual(suggested, tier, `suggested the tier the user already asked for (${tier})`);
    }
  });
});

describe('the TIER_EXCEEDED fallback suggestion is actionable', () => {
  it('no longer names maxTierIdx — an internal field with no CLI flag or config key', async () => {
    // maxTierIdx exists only as an opts property. `rg maxTierIdx lib/args.mjs
    // scrape.config.json.example` returns nothing, so "Increase maxTierIdx" told users to do
    // something impossible. This is the Task 17 defect class in a second location.
    const suggestion = new PagehaulError(TIER_EXCEEDED, 'test').suggestion;
    assert.doesNotMatch(suggestion, /maxTierIdx/);
    assert.match(suggestion, /tierCap/, 'should point at the knob users can actually set');
  });

  it('every flag named in the fallback suggestion is one parseArgs accepts', async () => {
    const suggestion = new PagehaulError(TIER_EXCEEDED, 'test').suggestion;
    // KNOWN_FLAGS is module-private, so ask parseArgs itself — the only authority that decides
    // whether a flag is real. An unregistered flag exits the CLI with "Unknown flags", so a
    // suggestion naming one is exactly the unusable-advice class.
    for (const flag of suggestion.matchAll(/--([a-zA-Z-]+)/g)) {
      const parsed = parseArgs(['scrape', CAP_TARGET, `--${flag[1]}=x`]);
      assert.deepEqual(
        parsed._unknown ?? [],
        [],
        `suggestion names --${flag[1]}, which parseArgs rejects as unknown`,
      );
    }
  });
});
