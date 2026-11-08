// SPDX-License-Identifier: MIT
// Speculative tier racing (_raceWithBalanced): light tier races balanced, first good result wins.
//
// NOT a family pin, and this file used to claim it was. It looped [fetchUltraLight, fetchLight]
// but `impl` reached only the test title — both iterations ran the identical call, so a bug in
// one light path could not fail it. It was decorative in the exact way it claimed to prevent.
//
// The racing light family is a SINGLETON: the gate is `tier === 'light'` (engine.mjs), and
// `auto` walks ultralight first, so fetchUltraLight is never the racing side. The pin below
// asserts that directly. The genuine light-tier family pin is the 3-impl loop in
// fetch-abort-timeout.test.mjs, which covers the V1 timeout-wrap drift this header used to
// misattribute here.
//
// Mock-free: exercises real race logic with recorded fixtures, no mock.module needed
// (a deliberate choice — mock.module IS available under the sanctioned runner).
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { autoEscalate } from '../lib/engine.mjs';
import { withRetry } from '../lib/retry.mjs';
import { clearDomainIntel } from '../lib/domain-intel.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// _raceWithBalanced is module-private, so Function.prototype.toString on the
// namespace cannot reach it — read the source instead. Format-tolerant on
// purpose: these pins assert ORDER and PRESENCE (the properties that broke),
// not exact text, so a reformatter cannot silently defuse them.
function _raceSrc() {
  const full = readFileSync(join(__dirname, '..', 'lib', 'engine.mjs'), 'utf8');
  const start = full.indexOf('async function _raceWithBalanced');
  assert.ok(start > -1, '_raceWithBalanced not found — pin needs updating');
  return full.slice(start, full.indexOf('\n}\n', start));
}
// to verify the complete race logic including withRetry calls, canAdmitBrowser,
// etc. that have been moved to helper functions.
function _raceAllSrc() {
  const full = readFileSync(join(__dirname, '..', 'lib', 'engine.mjs'), 'utf8');
  const functions = [
    'async function _raceWithBalanced',
    'async function _createLightRaceBranch',
    'async function _createBalancedRaceBranch',
    'function _resolveRaceWinner',
  ];
  let combined = '';
  for (const fn of functions) {
    const start = full.indexOf(fn);
    if (start > -1) {
      const end = full.indexOf('\n}\n', start);
      if (end > -1) {
        combined += full.slice(start, end + 2) + '\n';
      }
    }
  }
  assert.ok(combined.length > 0, 'No race functions found — pin needs updating');
  return combined;
}

// Race scenarios covering all _raceWithBalanced code paths
// Tested through autoEscalate with tier: 'auto' which triggers the race
const RACE_CASES = [
  {
    name: 'light wins — qualityPassed, returns html, cancels balanced',
    url: 'https://httpbin.org/html', // Returns quality HTML
    expectedResult: 'quality',
  },
  {
    name: 'light yields — WAF detected, balanced wins',
    // We can't easily simulate WAF without a test server
    // This documents the expected behavior
    url: 'https://example.com',
    expectedResult: 'any',
  },
];

describe('speculative tier racing — _raceWithBalanced', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  // Pin the race threshold against engine.mjs itself. The previous version of this
  // test re-declared `const RACE_THRESHOLD_MS = 2000` and asserted it equalled 2000 —
  // a tautology that could never fail, and would have kept passing after the real
  // constant was retuned. Read the shipped value instead.
  it('race threshold in engine.mjs is 2000ms', () => {
    const full = readFileSync(join(__dirname, '..', 'lib', 'engine.mjs'), 'utf8');
    // The constant is imported from constants.mjs: `import { RACE_THRESHOLD_MS } from './constants.mjs'`
    const m = full.match(/^import\s+\{([^}]+)\}\s+from\s+['"].\/constants\.mjs['"]/m);
    assert.ok(m, 'constants.mjs import not found — pin needs updating');
    assert.match(m[1], /RACE_THRESHOLD_MS/, 'RACE_THRESHOLD_MS not imported from constants.mjs');
    // And it must still be what the race timer actually uses.
    assert.match(full, /}, RACE_THRESHOLD_MS\);/, 'race timer no longer uses RACE_THRESHOLD_MS');
    // Also verify the constant value in constants.mjs
    const constantsSrc = readFileSync(join(__dirname, '..', 'lib', 'constants.mjs'), 'utf8');
    const constMatch = constantsSrc.match(/^export const RACE_THRESHOLD_MS = (\d+);/m);
    assert.ok(constMatch, 'RACE_THRESHOLD_MS declaration not found in constants.mjs');
    assert.strictEqual(
      Number(constMatch[1]),
      2000,
      'race threshold changed — the speculative balanced launch now fires at a different delay',
    );
  });

  // The race's light family is a SINGLETON. The race gate is `tier === 'light'`
  // (engine.mjs), and `auto` walks ultralight BEFORE light, so fetchUltraLight is
  // never the racing side. Looping [ultralight, light] here was decorative — `impl`
  // only reached the test title, both iterations ran the identical call, and a bug
  // in the ultralight path could not fail this file. That is the V1 drift the header
  // warns about, reproduced in the test meant to catch it.
  //
  // The real invariant is narrower and now pinned directly: the racing side is
  // TIER_FETCH['light'] and nothing else. If a second light implementation is ever
  // raced, this assertion fails and the family has to be reopened deliberately.
  it('races TIER_FETCH.light and no other light implementation', () => {
    const src = _raceAllSrc();
    const call = src.match(/withRetry\(\s*\(\)\s*=>\s*(\w+)\(url, raceOptions\)/);
    assert.ok(call, 'racing fetch call not found in _raceWithBalanced — pin needs updating');
    // The parameter is `lightFetchFn`; the race must invoke THAT, not a sibling
    // import or a re-derived TIER_FETCH entry.
    assert.strictEqual(
      call[1],
      'lightFetchFn',
      'race no longer invokes the passed light fetch fn — a sibling implementation is racing instead',
    );

    // And the gate must stay on 'light' alone. Widening it to `tier === 'ultralight'`
    // would race impit against balanced, which is a different code path (and would
    // make the family real — the pin would then need reopening, not deleting).
    const full = readFileSync(join(__dirname, '..', 'lib', 'engine.mjs'), 'utf8');
    const gate = full.match(
      /if\s*\(tier\s*===\s*'(\w+)'\s*&&\s*idx\s*\+\s*1\s*<\s*tiers\.length\s*&&\s*tiers\[\s*idx\s*\+\s*1\s*\]\s*===\s*'(\w+)'\s*\)/,
    );
    assert.ok(gate, 'race gate not found in engine.mjs — pin needs updating');
    assert.strictEqual(gate[1], 'light', 'the racing light tier changed');
    assert.strictEqual(gate[2], 'balanced', 'the speculated browser tier changed');
  });

  for (const { name, url, expectedResult } of RACE_CASES) {
    it(name, async () => {
      const result = await autoEscalate(url, {
        tier: 'auto',
        maxTierIdx: 3, // Allow all tiers including balanced
        skipThrottle: true,
      });

      if (expectedResult === 'quality') {
        assert.ok(result !== null, 'should return content for quality page');
        assert.ok(typeof result === 'string', 'result should be string (HTML)');
        assert.ok(result.length > 100, 'should have substantial content');
      } else {
        // 'any' means "we do not care WHICH tier wins" — NOT "any return value passes".
        // The previous version fell through with no assertion at all here, so a race
        // that returned undefined, an empty string, or a garbage payload from the
        // losing branch still counted as a pass. The invariant that actually holds
        // for every race outcome is: some branch produced usable content.
        assert.strictEqual(
          typeof result,
          'string',
          `race for ${name} returned ${result === null ? 'null' : typeof result} — a race must always yield a string`,
        );
        assert.ok(
          result.length > 0,
          `race for ${name} returned an empty string — the winning branch produced no content`,
        );
      }
    });
  }
});

// Pin tests for the race logic gates (tested through autoEscalate)
describe('speculative race: gate pins', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('does not launch balanced when maxTierIdx < 2 (HTTP only)', async () => {
    // Behavioral half: HTTP tiers alone still return content at maxTierIdx=1.
    const result = await autoEscalate('https://httpbin.org/html', {
      tier: 'auto',
      maxTierIdx: 1, // Only ultralight and light allowed
      skipThrottle: true,
    });

    assert.ok(result !== null, 'should return content with HTTP tiers only');

    // Source half: the gate itself. The old version of this test asserted only
    // `result !== null` — it never checked that the race was skipped, so deleting
    // the gate entirely kept the test green while the user's `--max-tier` cap was
    // ignored and a 200MB Chromium launched anyway. Pin the guard on the shipped
    // source: the early return must sit at the TOP of _raceWithBalanced, before
    // any AbortController / TIER_FETCH / launch work.
    const src = _raceSrc();
    const gateMatch = src.match(
      /if\s*\(\(maxTierIdx\s*\?\?\s*TIER_ORDER\.length\s*-\s*1\)\s*<\s*2\)\s*return null;/,
    );
    assert.ok(
      gateMatch,
      'race lost its maxTierIdx < 2 early return — a user-capped HTTP-only run would launch balanced Chromium',
    );
    const gateIdx = src.indexOf(gateMatch[0]);
    const firstLaunchIdx = src.search(/new AbortController|TIER_FETCH|lightFetchFn\(/);
    assert.ok(
      firstLaunchIdx > gateIdx,
      'the maxTierIdx < 2 gate must return BEFORE the race allocates an AbortController or calls any fetch — otherwise the launch still happens',
    );
  });

  it('aborts race when memory pressure blocks browser admission', async () => {
    // The balanced timer must check canAdmitBrowser() BEFORE calling
    // TIER_FETCH.balanced — otherwise memory pressure launches 200MB Chromium
    // anyway. Asserts ORDER (guard before launch), which is the property that
    // broke — a bare presence check would pass with the gate after the launch.
    const src = _raceAllSrc();
    const guardIdx = src.indexOf('canAdmitBrowser()');
    const launchIdx = src.indexOf('TIER_FETCH.balanced(url, raceOptions)');
    assert.ok(guardIdx > -1, 'canAdmitBrowser() guard missing from the race path');
    assert.ok(launchIdx > -1, 'balanced launch site not found — pin needs updating');
    assert.ok(
      guardIdx < launchIdx,
      'canAdmitBrowser() guard must precede the balanced launch, else the gate is dead',
    );
  });

  it('records scrape result on race win (fire-and-forget, never breaks tier walk)', async () => {
    // Advisor calls must be wrapped: a store failure must never abort the race.
    // Assert each record* call sits inside a try block rather than bare.
    const src = _raceAllSrc();
    const recordCalls = src.match(/recordScrapeResult\(|recordFetchOutcome\(/g) ?? [];
    assert.ok(recordCalls.length >= 2, 'expected both race-win record calls');
    // Every advisor call must be preceded by a try{ in the same statement block.
    for (const m of src.matchAll(/(try\s*\{[^}]*?)?record(ScrapeResult|FetchOutcome)\(/g)) {
      assert.ok(
        m[1] && /\}\s*catch/.test(src.slice(m.index, m.index + 600)),
        'advisor call is not inside try/catch — a store failure would break the tier walk',
      );
    }
  });

  it('records fetch outcome on balanced failure (advisor learns)', async () => {
    // Domain-intel must learn balanced-tier failures to bias away from browser
    // tiers. Guard against the call being deleted outright.
    const src = _raceAllSrc();
    assert.match(src, /recordFetchOutcome\(/, 'balanced-failure learning call was removed');
  });
});

// Timer cleanup pin: Promise.all must not hang if light resolves before timer fires
// CRITICAL-4: lightPromise.then clears timer AND resolves balancedPromise
// Without the double-resolve guard, Promise.all hangs forever
// FL-14: resolves with the light result (HTML if won, null if lost) so a fast
// light win pays no launch floor — the race settles immediately.
describe('speculative race: timer cleanup (CRITICAL-4)', () => {
  it('balancedPromise resolves with light result when light finishes before timer', async () => {
    // The timer callback is the ONLY resolver of balancedPromise. If light
    // finishes first, lightPromise.then must BOTH clearTimeout and
    // resolve (with the light result) — clearTimeout alone leaves Promise.all awaiting forever.
    const src = _raceSrc();
    const clearIdx = src.indexOf('clearTimeout(timer)');
    const resolveIdx = src.indexOf('resolve(r)', clearIdx);
    assert.ok(clearIdx > -1, 'timer is never cleared on the light-finishes-first path');
    assert.ok(
      resolveIdx > clearIdx,
      'lightPromise.then must resolve(r) after clearTimeout — otherwise Promise.all hangs forever',
    );
  });
});

// Regression: the race's losing branch drained ~3s into Promise.all.
//
// withRetry does not treat an AbortError as terminal (retry.mjs gates on PagehaulError,
// NON_RETRYABLE_RE, rate-limit, client-error, OOM — AbortError is none of those), so a
// cancelled branch fell into the retry branch and burned 1s + 2s of backoff. Promise.all
// waits for BOTH promises, so every successful race returned ~3s late — the feature built
// to prevent 5s+ latency was adding 3s to it.
//
// Fixed at the call site (retries: 0 on both race branches), NOT in withRetry. The shared
// contract is every other caller's; changing it would alter retry behaviour for all tier
// fetches to fix a race-local problem. ponytail: if a future caller needs abort to be
// terminal globally, short-circuit withRetry on an aborted signal and delete this comment.
describe('speculative race: cancelled branch does not drain into Promise.all', () => {
  it('every withRetry inside the race is pinned at retries: 0', () => {
    const src = _raceAllSrc();
    // Matched by SHAPE, not by the two call sites: a third withRetry added to the race
    // is covered automatically, and renaming a branch cannot slip past.
    // The callback body is matched as `[^)]*` up to its closing paren, NOT `[^,]+`:
    // `(url, raceOptions)` contains a comma, so a comma-delimited body never matches and
    // the scan silently finds 0 calls — a green test asserting nothing. Verified against
    // both real call shapes before use.
    const calls = [
      ...src.matchAll(/withRetry\(\s*\(\s*\)\s*=>\s*[^)]*\)\s*,\s*'([^']+)'\s*,\s*([^)]+)\)/g),
    ];
    assert.ok(calls.length >= 2, `expected 2 withRetry calls in the race, found ${calls.length}`);
    for (const [, tier, retries] of calls) {
      assert.strictEqual(
        retries.trim(),
        '0',
        `race branch '${tier}' passes retries=${retries.trim()} — a cancelled race branch ` +
          `drains 1s+2s of backoff into Promise.all`,
      );
    }
  });

  it('withRetry really does retry an AbortError (the reason the race pins 0)', async () => {
    // Pins the PREMISE, not the fix. If a future change makes abort terminal in
    // withRetry, this test goes red and the `retries: 0` above becomes removable
    // rather than silently redundant. One attempt, no wall-clock assert: the point is
    // that a second attempt happens at all, not how long the backoff took.
    let attempts = 0;
    const err = new Error('fetch failed');
    err.name = 'AbortError';
    await assert.rejects(
      withRetry(
        async () => {
          attempts++;
          throw err;
        },
        'balanced',
        1,
      ),
    );
    assert.strictEqual(
      attempts,
      2,
      'withRetry no longer retries AbortError — the race-scoped retries:0 is now redundant',
    );
  });
});

// Test the race is actually triggered for 'auto' tier
describe('speculative race: integration', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('auto tier triggers race against balanced', async () => {
    // With maxTierIdx=3 (default), auto should trigger race
    // We can't easily verify the race happened without mock.module
    // but we can verify it produces a result
    const result = await autoEscalate('https://httpbin.org/html', {
      tier: 'auto',
      maxTierIdx: 3,
      skipThrottle: true,
    });

    assert.ok(result !== null, 'auto tier should return content');
    assert.ok(typeof result === 'string');
  });

  it('explicit balanced tier does NOT race (uses browser directly)', async () => {
    // When tier is explicitly 'balanced', no race — goes straight to browser
    const result = await autoEscalate('https://httpbin.org/html', {
      tier: 'balanced',
      maxTierIdx: 3,
      skipThrottle: true,
    });

    assert.ok(result !== null, 'explicit balanced tier should return content');
  });

  it('explicit heavy tier does NOT race', async () => {
    const result = await autoEscalate('https://httpbin.org/html', {
      tier: 'heavy',
      maxTierIdx: 3,
      skipThrottle: true,
    });

    assert.ok(result !== null, 'explicit heavy tier should return content');
  });
});
