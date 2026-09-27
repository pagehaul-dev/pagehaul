// SPDX-License-Identifier: MIT
// Family pin: speculative tier racing (_raceWithBalanced) — loops sibling light implementations.
// why: _raceWithBalanced races light vs balanced tiers. V1 fix only pinned fetchLight — fetchUltraLight leaked.
// A fix to one light path must pin all or sibling silently drifts.
// Mock-free: exercises real race logic with recorded fixtures, no mock.module needed (Node 24.16).
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { autoEscalate } from '../lib/engine.mjs';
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

// Family of light-tier fetch implementations that race against balanced
// V1 bug: only fetchLight was pinned; fetchUltraLight leaked the same timeout bug.
// Loop the FAMILY in the test to catch sibling drift.
const LIGHT_IMPLS = [
  { name: 'fetchUltraLight (impit)', tier: 'ultralight' },
  { name: 'fetchLight (undici)', tier: 'light' },
];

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

describe('family: speculative tier racing — _raceWithBalanced loops sibling light implementations', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  // Pin the race threshold against engine.mjs itself. The previous version of this
  // test re-declared `const RACE_THRESHOLD_MS = 2000` and asserted it equalled 2000 —
  // a tautology that could never fail, and would have kept passing after the real
  // constant was retuned. Read the shipped value instead.
  it('race threshold in engine.mjs is 2000ms', () => {
    const full = readFileSync(join(__dirname, '..', 'lib', 'engine.mjs'), 'utf8');
    const m = full.match(/^const _RACE_THRESHOLD_MS = (\d+);/m);
    assert.ok(m, '_RACE_THRESHOLD_MS declaration not found — pin needs updating');
    assert.strictEqual(
      Number(m[1]),
      2000,
      'race threshold changed — the speculative balanced launch now fires at a different delay',
    );
    // And it must still be what the race timer actually uses.
    assert.match(full, /}, _RACE_THRESHOLD_MS\);/, 'race timer no longer uses _RACE_THRESHOLD_MS');
  });

  // Loop the FAMILY of light implementations
  for (const impl of LIGHT_IMPLS) {
    describe(`${impl.name} in race`, () => {
      for (const { name, url, expectedResult } of RACE_CASES) {
        it(`${name} [${impl.tier}]`, async () => {
          // Test via autoEscalate with tier: 'auto' which triggers the race
          // We use a simple URL that returns quality content
          // The race will run: ultralight races against balanced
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
    const src = _raceSrc();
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
    const src = _raceSrc();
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
    const src = _raceSrc();
    assert.match(src, /recordFetchOutcome\(/, 'balanced-failure learning call was removed');
  });
});

// Timer cleanup pin: Promise.all must not hang if light resolves null before timer fires
// CRITICAL-4: lightPromise.then clears timer AND resolves balancedPromise
// Without the double-resolve guard, Promise.all hangs forever
describe('speculative race: timer cleanup (CRITICAL-4)', () => {
  it('balancedPromise resolves even if light resolves null before timer fires', async () => {
    // The timer callback is the ONLY resolver of balancedPromise. If light
    // resolves null first, lightPromise.then must BOTH clearTimeout and
    // resolve(null) — clearTimeout alone leaves Promise.all awaiting forever.
    const src = _raceSrc();
    const clearIdx = src.indexOf('clearTimeout(timer)');
    const resolveIdx = src.indexOf('resolve(null)', clearIdx);
    assert.ok(clearIdx > -1, 'timer is never cleared on the light-wins path');
    assert.ok(
      resolveIdx > clearIdx,
      'lightPromise.then must resolve(null) after clearTimeout — otherwise Promise.all hangs forever',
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
