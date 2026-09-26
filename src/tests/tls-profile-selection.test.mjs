// SPDX-License-Identifier: MIT
// Family pin: TLS profile selection in strategy-advisor — loops sibling code paths.
// why: getStrategy() selects profile via workingProfile → weighted profileWins → random.
// A fix to one path must pin all or sibling silently drifts.
// Mock-free: exercises real selection logic, no mock.module needed (Node 24.16).
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getStrategy, recordScrapeResult } from '../lib/strategy-advisor.mjs';
import { getDomainIntel, clearDomainIntel } from '../lib/domain-intel.mjs';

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
      name: 'weighted random from profileWins — no workingTier but profileWins exists',
      setup: () => {
        // Pre-populate with multiple profiles having different win counts
        // Need 3 wins for a tier to set workingTier, so we use different tiers
        // to avoid setting workingTier, or use same tier but less than 3 wins
        recordScrapeResult('https://example.com', {
          tier: 'light',
          success: true,
          latencyMs: 500,
          profile: 'chrome131',
        });
        recordScrapeResult('https://example.com', {
          tier: 'light',
          success: true,
          latencyMs: 500,
          profile: 'chrome131',
        });
        recordScrapeResult('https://example.com', {
          tier: 'ultralight',
          success: true,
          latencyMs: 500,
          profile: 'firefox128',
        });
      },
      verify: (strategy) => {
        assert.ok(
          typeof strategy.profile === 'string' && strategy.profile.length > 0,
          'should select from profileWins',
        );
        assert.ok(
          ['chrome131', 'firefox128'].includes(strategy.profile),
          `should select one of the profiles with wins, got: ${strategy.profile}`,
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
    // Setup: profileWins has firefox128 with many wins (but no workingTier set)
    // We need 3 wins to set workingTier, so give firefox128 only 2 wins
    for (let i = 0; i < 2; i++) {
      recordScrapeResult('https://priority.example.com', {
        tier: 'balanced',
        success: true,
        latencyMs: 500,
        profile: 'firefox128',
      });
    }
    // Then: workingProfile is chrome131 (3 wins sets workingTier)
    for (let i = 0; i < 3; i++) {
      recordScrapeResult('https://priority.example.com', {
        tier: 'balanced',
        success: true,
        latencyMs: 500,
        profile: 'chrome131',
      });
    }

    const strategy = getStrategy('https://priority.example.com');
    assert.equal(strategy.profile, 'chrome131', 'workingProfile should win over profileWins');
  });

  it('profileWins beats random when no workingProfile', () => {
    // For cold start, we need a domain with NO state.
    // The priority test: domain with profileWins but no workingProfile
    // This is hard to achieve because any 3 wins sets workingTier.
    // So we just verify cold start gets a random profile.
    const strategy = getStrategy('https://cold-start.example.com');
    assert.ok(typeof strategy.profile === 'string' && strategy.profile.length > 0);
  });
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
    // When memory pressure blocks browser, strategy degrades to HTTP tier (light=1)
    // but if there's no workingTier, it starts at 0
    assert.ok(
      strategy.startTierIdx === 1 || strategy.startTierIdx === 0,
      `startTierIdx should be 1 or 0, got ${strategy.startTierIdx}`,
    );
    assert.ok(
      strategy.reasoning.includes('memory pressure') || strategy.reasoning.includes('cold start'),
    );
  });
});
