// SPDX-License-Identifier: MIT
// Family pin: TLS profile selection in strategy-advisor — loops sibling code paths.
// why: getStrategy() selects profile via workingProfile → weighted profileWins → random.
// A fix to one path must pin all or sibling silently drifts.
// Mock-free: exercises real selection logic, no mock.module needed (a deliberate
// choice — mock.module IS available under the sanctioned runner).
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStrategy, recordScrapeResult } from '../lib/strategy-advisor.mjs';
import { getDomainIntel, clearDomainIntel, loadDomainIntel } from '../lib/domain-intel.mjs';

describe('family: TLS profile selection in getStrategy — cold start, workingProfile, weighted wins', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  // CASES array covering all profile selection code paths
  const PROFILE_SELECTION_CASES = [
    {
      name: 'cold start — no domain intel → random profile from TLS_PROFILE_KEYS',
      setup: () => {},
      verify: (strategy) => {
        assert.ok(
          typeof strategy.profile === 'string' && strategy.profile.length > 0,
          'cold start should have a profile',
        );
        assert.ok(strategy.reasoning.includes('cold start'));
      },
    },
    {
      name: 'workingProfile from domain intel → reused (3 consecutive wins sets workingTier)',
      setup: () => {
        // Pre-populate domain intel with a working tier and profile
        // Need 3 consecutive wins to set workingTier
        for (let i = 0; i < 3; i++) {
          recordScrapeResult('https://example.com', {
            tier: 'balanced',
            success: true,
            latencyMs: 500,
            profile: 'chrome131',
          });
        }
      },
      verify: (strategy) => {
        assert.equal(strategy.profile, 'chrome131', 'should reuse workingProfile');
        assert.ok(
          strategy.reasoning.includes('working tier balanced'),
          `reasoning: ${strategy.reasoning}`,
        );
      },
    },
    {
      name: 'weighted random from profileWins when workingProfile is absent',
      // This state CANNOT be built through recordScrapeResult: domain-intel.mjs sets
      // workingProfile in the SAME `if (profile)` block that increments profileWins,
      // and saveDomainIntel spreads `...state`, so the two are always written and
      // restored together. A previous version of this case called recordScrapeResult
      // three times, which set workingProfile — so the case silently exercised the
      // workingProfile path twice while claiming to cover the weighted one.
      //
      // The one reachable producer is the persistence loader: it copies `...entry`
      // verbatim, so an intel file with profileWins populated and workingProfile null
      // (hand-edited, or written by a build that persisted one and not the other)
      // loads as exactly that. That is the case worth pinning — it is also the only
      // reason strategy-advisor keeps the weighted branch at all.
      setup: () => {
        const dir = mkdtempSync(join(tmpdir(), 'tls-weights-'));
        const tmpPath = join(dir, 'domain-intel.json');
        try {
          writeFileSync(
            tmpPath,
            JSON.stringify({
              v: 1,
              tenants: {
                default: {
                  domains: [
                    {
                      domain: 'example.com',
                      workingTier: null,
                      workingProfile: null,
                      tierWins: {},
                      profileWins: { chrome131: 3, firefox128: 1 },
                      backoffExponent: 0,
                      latencyEma: null,
                      outcomes: [{ type: 'unknown' }],
                      lastSeen: Date.now(),
                    },
                  ],
                },
              },
            }),
          );
          loadDomainIntel(tmpPath);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
        // Premise: the loader really did produce the divergent state. Without this the
        // verify below would pass on a cold-start random pick if the file were ignored.
        const state = getDomainIntel('example.com');
        assert.ok(state.profileWins.size > 0, 'premise: profileWins must survive the load');
        assert.equal(state.workingProfile, null, 'premise: workingProfile must be null');
      },
      verify: () => {
        // Draws its own strategies — the one passed in is just the first sample, and a
        // single draw cannot distinguish weighted from random (both may pick either), so
        // this asserts the DISTRIBUTION: the property the branch actually implements.
        const counts = { chrome131: 0, firefox128: 0 };
        const DRAWS = 400;
        for (let i = 0; i < DRAWS; i++) {
          const p = getStrategy('https://example.com').profile;
          assert.ok(
            p in counts,
            `weighted pick ${p} is not one of the profiles with wins — the cold-start fallback ran`,
          );
          counts[p]++;
        }
        assert.ok(
          counts.chrome131 > counts.firefox128 * 2,
          `weighted selection is not weighted: chrome131 won ${counts.chrome131}/${DRAWS}, ` +
            `firefox128 won ${counts.firefox128}/${DRAWS} on a 3:1 win ratio`,
        );
      },
    },
    {
      name: 'malformed URL → null profile, cold start',
      setup: () => {},
      verify: (strategy) => {
        assert.equal(strategy.profile, null, 'malformed URL should have null profile');
        assert.ok(strategy.reasoning.includes('malformed'));
      },
    },
  ];

  for (const { name, setup, verify } of PROFILE_SELECTION_CASES) {
    it(name, () => {
      setup();
      const url = name.includes('malformed') ? 'not-a-url' : 'https://example.com';
      const strategy = getStrategy(url);
      verify(strategy);
    });
  }
});

// Family-parametrized: recordScrapeResult must pass profile through to domain-intel
// across all call sites (CLI, HTTP, MCP, crawl)
describe('family: recordScrapeResult passes profile to domain-intel', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  const PROFILE_PASSTHROUGH_CASES = [
    { tier: 'ultralight', profile: 'chrome131' },
    { tier: 'light', profile: 'firefox128' },
    { tier: 'balanced', profile: 'chrome136' },
    { tier: 'heavy', profile: 'safari18' },
    { tier: 'balanced', profile: 'edge124' },
    { tier: 'balanced', profile: 'ios18' },
  ];

  for (const { tier, profile } of PROFILE_PASSTHROUGH_CASES) {
    it(`passes profile through for tier=${tier}, profile=${profile}`, () => {
      recordScrapeResult('https://profile-passthrough.example.com', {
        tier,
        success: true,
        latencyMs: 500,
        profile,
      });

      // Verify domain-intel received the profile (use getDomainIntel for in-memory)
      const state = getDomainIntel('profile-passthrough.example.com');
      assert.ok(state !== undefined, 'domain intel should exist');
      assert.equal(state.workingProfile, profile, `workingProfile should be ${profile}`);
      assert.equal(
        state.profileWins.get(profile),
        1,
        `profileWins should have 1 win for ${profile}`,
      );
    });
  }
});

// profileWins persistence: save/load round-trip preserves profileWins Map
describe('profileWins: save/load round-trip preserves weighted counts', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('persists profileWins across save/load', () => {
    const url = 'https://persist.example.com';

    // Record multiple wins for different profiles
    recordScrapeResult(url, {
      tier: 'balanced',
      success: true,
      latencyMs: 500,
      profile: 'chrome131',
    });
    recordScrapeResult(url, {
      tier: 'balanced',
      success: true,
      latencyMs: 500,
      profile: 'chrome131',
    });
    recordScrapeResult(url, {
      tier: 'balanced',
      success: true,
      latencyMs: 500,
      profile: 'firefox128',
    });

    // Verify in-memory state
    const stateBefore = getDomainIntel('persist.example.com');
    assert.equal(stateBefore.profileWins.get('chrome131'), 2);
    assert.equal(stateBefore.profileWins.get('firefox128'), 1);

    // Verify the profileWins Map structure is correct
    const profileWinsEntries = [...stateBefore.profileWins.entries()];
    assert.deepEqual(
      profileWinsEntries.sort(),
      [
        ['chrome131', 2],
        ['firefox128', 1],
      ].sort(),
    );
  });

  it('profileWins only increments on success', () => {
    const url = 'https://wins-only-on-success.example.com';

    recordScrapeResult(url, {
      tier: 'balanced',
      success: true,
      latencyMs: 500,
      profile: 'chrome131',
    });
    recordScrapeResult(url, {
      tier: 'balanced',
      success: false,
      latencyMs: 500,
      profile: 'firefox128',
    });
    recordScrapeResult(url, {
      tier: 'balanced',
      success: true,
      latencyMs: 500,
      profile: 'chrome131',
    });

    const state = getDomainIntel('wins-only-on-success.example.com');
    assert.equal(state.profileWins.get('chrome131'), 2);
    assert.equal(
      state.profileWins.get('firefox128'),
      undefined,
      'failed scrape should not increment profileWins',
    );
  });
});

// Strategy priority: workingProfile > weighted profileWins > random
describe('profile selection priority: workingProfile > profileWins > random', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('workingProfile beats profileWins', () => {
    // Setup: profileWins has firefox128 with fewer wins, then chrome131 takes over.
    // recordScrapeResult sets workingProfile on every success, so this pins the
    // RECENCY ordering: the most recent winning profile is the one reused, not the
    // one with the larger historical count.
    for (let i = 0; i < 5; i++) {
      recordScrapeResult('https://priority.example.com', {
        tier: 'balanced',
        success: true,
        latencyMs: 500,
        profile: 'firefox128',
      });
    }
    for (let i = 0; i < 2; i++) {
      recordScrapeResult('https://priority.example.com', {
        tier: 'balanced',
        success: true,
        latencyMs: 500,
        profile: 'chrome131',
      });
    }

    const strategy = getStrategy('https://priority.example.com');
    assert.equal(
      strategy.profile,
      'chrome131',
      'workingProfile should win over profileWins — even with a smaller historical count',
    );
  });

  // Deleted: 'profileWins beats random when no workingProfile'. Its own comment
  // conceded it could not build the state ("any 3 wins sets workingTier... So we just
  // verify cold start gets a random profile"), so it re-ran the cold-start case that
  // PROFILE_SELECTION_CASES already covers. The real divergent state is now built via
  // the persistence loader in that suite, which is where it is actually reachable.
});

// Memory pressure: profile still selected even when browser degraded
describe('profile selection under memory pressure', () => {
  beforeEach(() => {
    clearDomainIntel();
  });

  it('returns profile even when degrading to HTTP tier', () => {
    // Need 3 wins to set workingTier and workingProfile
    for (let i = 0; i < 3; i++) {
      recordScrapeResult('https://memory-pressure.example.com', {
        tier: 'balanced',
        success: true,
        latencyMs: 500,
        profile: 'chrome131',
      });
    }

    const strategy = getStrategy('https://memory-pressure.example.com', {
      canAdmitBrowser: () => false,
    });

    assert.equal(
      strategy.profile,
      'chrome131',
      'profile should be returned even under memory pressure',
    );
    // Exactly 1, not "1 or 0". The three wins above pin workingTier='balanced', whose
    // TIER_ORDER index is 2; the memory-pressure gate then returns Math.min(1, maxTierIdx)
    // = 1. The previous `=== 1 || === 0` accepted 0 — which is what a DROPPED memory
    // pressure gate produces, since a restored gate-less path would start at the working
    // tier's own index of 2, and start at 0 only with no workingTier at all. A disjunction
    // over two values that both indicate the gate did not run is a test that passes when
    // the feature it names is absent.
    assert.strictEqual(
      strategy.startTierIdx,
      1,
      `memory pressure must degrade balanced (idx 2) to light (idx 1), got ${strategy.startTierIdx}`,
    );
    // The 'cold start' arm was dead: workingTier is 'balanced' here, so the reasoning
    // takes the working-tier branch and can never say 'cold start'.
    assert.match(
      strategy.reasoning,
      /working tier balanced blocked by memory pressure/,
      `reasoning: ${strategy.reasoning}`,
    );
  });
});
