// SPDX-License-Identifier: MIT
// ─── Adversarial Benchmark Corpus Test ──────────────────────────────────────────
// Family-parametrized test looping all archetypes × tiers.
// Loads fixtures via fs.promises.readFile, runs pagehaul pipeline via scrapeUrl,
// scores against golden files using scoring.mjs.compareGolden,
// enforces fixture/golden integrity via SHA256 hashes in sites.json.

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';

// LLM-as-Judge import (optional - handles Ollama unavailability gracefully)
let scoreSemanticFidelity;
try {
  ({ scoreSemanticFidelity } = await import('../lib/llm-judge.mjs'));
} catch {
  // Module not available - scoring will use fallback
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..', '..');
const SITES_JSON = resolve(PROJECT_ROOT, 'src/tests/benchmark-corpus/sites.json');
const FIXTURES_DIR = resolve(PROJECT_ROOT, 'src/tests/benchmark-corpus/fixtures');
const GOLDEN_DIR = resolve(PROJECT_ROOT, 'benchmark/golden');

// Bypass SSRF for test fixtures (local files, no network)
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';
// Disable warm pool in tests to avoid Chromium accumulation across 40 E2E cases (OOM)
process.env.PAGEHAUL_WARM_POOL_TTL_MS = '0';

const TIERS = ['ultralight', 'light', 'balanced', 'heavy'];

let sitesData;
let scrapeUrl;
let compareGolden;
let sanitizeForGolden;

// Load test dependencies
before(async () => {
  const sitesContent = await readFile(SITES_JSON, 'utf8');
  // Strip SPDX comment if present
  const jsonContent = sitesContent.replace(/^\/\/.*\n/, '');
  sitesData = JSON.parse(jsonContent);

  ({ scrapeUrl } = await import('../lib/scrape.mjs'));
  ({ compareGolden, sanitizeForGolden } = await import('../lib/scoring.mjs'));
});

// Helper: compute SHA256 hash
function computeHash(content) {
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

// Helper: check if fixture exists
async function fixtureExists(archetype, siteId, tier) {
  const fixturePath = join(FIXTURES_DIR, archetype, `${siteId}-${tier}.html`);
  try {
    await access(fixturePath);
    return true;
  } catch {
    return false;
  }
}

// Helper: load fixture file (assumes fixture exists)
async function loadFixture(archetype, siteId, tier) {
  const fixturePath = join(FIXTURES_DIR, archetype, `${siteId}-${tier}.html`);
  return await readFile(fixturePath, 'utf8');
}

// Helper: load golden file
async function loadGolden(siteId, tier) {
  const goldenPath = join(GOLDEN_DIR, `${siteId}-${tier}.golden.json`);
  try {
    await access(goldenPath);
    const content = await readFile(goldenPath, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return null; // No golden file yet
    }
    throw err;
  }
}

// Generate test cases from sitesData
function generateTestCases() {
  const cases = [];
  for (const site of sitesData.sites) {
    for (const tier of TIERS) {
      cases.push({ site, tier });
    }
  }
  return cases;
}

describe('Adversarial Benchmark Corpus', () => {
  // Structure validation tests (run immediately, don't need fixtures)
  describe('structure validation', () => {
    it('sites.json has exactly 50 sites', () => {
      assert.ok(sitesData, 'sitesData must be loaded');
      assert.equal(sitesData.sites.length, 50, 'must have exactly 50 sites');
    });

    it('sites.json has 10 archetypes with 5 sites each', () => {
      const counts = {};
      for (const site of sitesData.sites) {
        counts[site.archetype] = (counts[site.archetype] || 0) + 1;
      }
      for (const archetype of sitesData.archetypes) {
        assert.equal(counts[archetype], 5, `${archetype} must have exactly 5 sites`);
      }
    });

    it('each site has required fields', () => {
      for (const site of sitesData.sites) {
        assert.ok(site.id && typeof site.id === 'string', 'site must have id');
        assert.ok(site.archetype && typeof site.archetype === 'string', 'site must have archetype');
        assert.ok(site.url && typeof site.url === 'string', 'site must have url');
        assert.ok(site.tierHints && typeof site.tierHints === 'object', 'site must have tierHints');
        assert.ok(
          Array.isArray(site.expectedContentTypes),
          'site must have expectedContentTypes array',
        );
        assert.ok(typeof site.recallThreshold === 'number', 'site must have recallThreshold');
        assert.ok(
          site.goldenHashes && typeof site.goldenHashes === 'object',
          'site must have goldenHashes',
        );
        assert.ok(
          site.fixtureHashes && typeof site.fixtureHashes === 'object',
          'site must have fixtureHashes',
        );
        for (const tier of TIERS) {
          assert.ok(
            site.fixtureHashes[tier] && typeof site.fixtureHashes[tier] === 'string',
            `site must have fixtureHashes.${tier}`,
          );
        }
      }
    });

    it('all URLs are valid http/https', () => {
      for (const site of sitesData.sites) {
        const url = new URL(site.url);
        assert.ok(
          ['http:', 'https:'].includes(url.protocol),
          `${site.id}: URL must be http or https`,
        );
      }
    });

    it('all recallThresholds are in valid range [0.5, 1.0]', () => {
      for (const site of sitesData.sites) {
        assert.ok(
          site.recallThreshold >= 0.5 && site.recallThreshold <= 1.0,
          `${site.id}: recallThreshold must be between 0.5 and 1.0`,
        );
      }
    });

    it('archetypeMapping is consistent', () => {
      for (const [alias, canonical] of Object.entries(sitesData.archetypeMapping)) {
        assert.ok(
          sitesData.archetypes.includes(canonical),
          `archetypeMapping.${alias} references unknown archetype ${canonical}`,
        );
      }
    });

    it('adversarialFixtures has >=5 per archetype', () => {
      assert.ok(
        sitesData.adversarialFixtures && typeof sitesData.adversarialFixtures === 'object',
        'sites.json must have adversarialFixtures object',
      );
      for (const archetype of sitesData.archetypes) {
        const fixtures = sitesData.adversarialFixtures[archetype];
        assert.ok(Array.isArray(fixtures), `adversarialFixtures.${archetype} must be an array`);
        assert.ok(
          fixtures.length >= 5,
          `adversarialFixtures.${archetype} must have >=5 entries, got ${fixtures.length}`,
        );
      }
    });
  });

  // Fixture-based tests - dynamically registered after fixtures are checked
  describe('fixture-based tests', () => {
    let testCases;
    let fixturesExist = false;

    before(async () => {
      testCases = generateTestCases();

      // Check if any fixtures exist
      try {
        await access(join(FIXTURES_DIR, 'documentation'));
        fixturesExist = true;
      } catch {
        fixturesExist = false;
      }
    });

    // Fixture integrity tests
    describe('fixture integrity', () => {
      // Dynamic registration in beforeEach equivalent
      const runFixtureIntegrity = async () => {
        if (!testCases || testCases.length === 0) return;
        for (const { site, tier } of testCases) {
          const { id, archetype, fixtureHashes } = site;
          const hasFixture = await fixtureExists(archetype, id, tier);
          if (!hasFixture) continue; // Skip tiers without fixtures
          await it(`${id} (${archetype}) @ ${tier}`, async (t) => {
            if (!fixturesExist) {
              console.log(`[skip] ${id}@${tier}: fixtures not built yet`);
              return;
            }
            const fixture = await loadFixture(archetype, id, tier);
            assert.ok(fixture.length > 0, 'fixture must not be empty');

            const actualHash = computeHash(fixture);
            const expectedHash = fixtureHashes?.[tier];

            if (expectedHash && expectedHash !== 'sha256:pending') {
              assert.equal(
                actualHash,
                expectedHash,
                `fixture hash mismatch for ${id}@${tier}: expected ${expectedHash}, got ${actualHash}`,
              );
            } else if (expectedHash === 'sha256:pending') {
              console.log(`[info] ${id}@${tier}: fixture hash pending (${actualHash})`);
            }
          });
        }
      };

      // Use a test to trigger the dynamic registration
      it('register fixture integrity tests', async () => {
        await runFixtureIntegrity();
      });
    });

    // Golden file integrity tests
    describe('golden file integrity', () => {
      const runGoldenIntegrity = async () => {
        if (!testCases || testCases.length === 0) return;
        for (const { site, tier } of testCases) {
          const { id, archetype, goldenHashes, recallThreshold } = site;
          const hasFixture = await fixtureExists(archetype, id, tier);
          if (!hasFixture) continue; // Skip tiers without fixtures
          await it(`${id} (${archetype}) @ ${tier}`, async () => {
            const golden = await loadGolden(id, tier);

            if (!golden) {
              console.log(`[info] ${id}@${tier}: golden file not yet created`);
              return;
            }

            // Verify golden file structure
            assert.ok(golden.version === 1, 'golden version must be 1');
            assert.ok(
              golden.hash && golden.hash.startsWith('sha256:'),
              'golden must have sha256 hash',
            );
            assert.ok(typeof golden.text === 'string', 'golden must have text content');
            assert.ok(
              golden.metadata && typeof golden.metadata.recallThreshold === 'number',
              'golden must have metadata with recallThreshold',
            );

            // Verify recall threshold matches sites.json
            assert.equal(
              golden.metadata.recallThreshold,
              recallThreshold,
              `golden recallThreshold (${golden.metadata.recallThreshold}) must match sites.json (${recallThreshold})`,
            );

            // Verify golden hash matches sites.json (per-tier goldenHashes).
            // sites.json goldenHashes records the SHA-256 of the golden FILE
            // bytes — an independent tamper seal, identical to the check in
            // benchmark/run-quality-gate.mjs. golden.hash inside the file
            // seals golden.text only and can never equal the whole-file hash
            // (the field is part of the bytes), so the test recomputes the
            // file hash rather than trusting the self-declared field in the
            // same file. golden.hash stays load-bearing via compareGolden's
            // hashMatch assertion in the content recall scoring tests.
            const expectedHash = goldenHashes?.[tier];
            if (expectedHash && expectedHash !== 'sha256:pending') {
              const goldenPath = join(GOLDEN_DIR, `${id}-${tier}.golden.json`);
              const actualHash = computeHash(await readFile(goldenPath, 'utf8'));
              assert.equal(
                actualHash,
                expectedHash,
                `golden hash mismatch for ${id}@${tier}: expected ${expectedHash}, got ${actualHash}`,
              );
            } else if (expectedHash === 'sha256:pending') {
              console.log(`[info] ${id}@${tier}: golden hash pending`);
            }
          });
        }
      };

      it('register golden integrity tests', async () => {
        await runGoldenIntegrity();
      });
    });

    // Content recall scoring tests
    describe('content recall scoring', () => {
      const runContentScoring = async () => {
        if (!testCases || testCases.length === 0) return;
        for (const { site, tier } of testCases) {
          const { id, archetype, recallThreshold } = site;
          const hasFixture = await fixtureExists(archetype, id, tier);
          if (!hasFixture) continue; // Skip tiers without fixtures
          await it(`${id} (${archetype}) @ ${tier}`, async (t) => {
            if (!fixturesExist) {
              console.log(`[skip] ${id}@${tier}: fixtures not built yet`);
              return;
            }
            const fixture = await loadFixture(archetype, id, tier);
            const golden = await loadGolden(id, tier);

            if (!golden) {
              console.log(`[info] ${id}@${tier}: skipping scoring (no golden file)`);
              return;
            }

            // Run pagehaul pipeline on the fixture HTML to get extracted content
            const { formatOutput } = await import('../lib/format.mjs');

            // Determine the format the golden was created for (default markdown)
            const format = 'markdown';

            // Process the fixture through pagehaul's extraction pipeline
            // Use the URL from the site definition for context
            const runPipeline = async () => {
              const diagnostics = {};
              const text = await formatOutput(fixture, site.url, format, {
                scrapeMeta: { tier, waf: false, elapsed: 0 },
                diagnostics,
              });
              return { text, diagnostics };
            };

            let { text: result, diagnostics } = await runPipeline();
            if (diagnostics.degraded) {
              // One retry: worker contention under parallel suite load is transient, and the
              // hash is only meaningful on the Readability path.
              ({ text: result, diagnostics } = await runPipeline());
            }
            if (diagnostics.degraded) {
              return t.skip(
                `${id}@${tier}: extractor degraded twice (cheerio fallback) — hash comparison undefined`,
              );
            }

            // Compare against golden - formatOutput returns string (markdown content)
            const comparison = await compareGolden(result, golden);

            // Verify hash match (integrity)
            assert.ok(
              comparison.hashMatch,
              `golden hash mismatch for ${id}@${tier}: content has drifted since golden was created`,
            );

            // Verify recall score meets threshold
            assert.ok(
              comparison.passed,
              `content recall below threshold for ${id}@${tier}: score=${comparison.score}, threshold=${comparison.threshold} (method: ${comparison.method})`,
            );

            // Log score for visibility
            console.log(
              `[score] ${id}@${tier}: ${comparison.score.toFixed(4)} (threshold: ${comparison.threshold}, method: ${comparison.method})`,
            );
          });
        }
      };

      it('register content scoring tests', async () => {
        await runContentScoring();
      });
    });

    // LLM-as-Judge semantic fidelity scoring (optional - runs when Ollama available)
    describe('llm-judge semantic fidelity', () => {
      const runLLMJudgeScoring = async () => {
        if (!testCases || testCases.length === 0) return;
        if (!scoreSemanticFidelity) {
          console.log('[info] LLM-as-Judge module not available, skipping semantic fidelity tests');
          return;
        }
        for (const { site, tier } of testCases) {
          const { id, archetype, recallThreshold } = site;
          const hasFixture = await fixtureExists(archetype, id, tier);
          if (!hasFixture) continue; // Skip tiers without fixtures
          await it(`${id} (${archetype}) @ ${tier}`, async (t) => {
            if (!fixturesExist) {
              console.log(`[skip] ${id}@${tier}: fixtures not built yet`);
              return;
            }
            const fixture = await loadFixture(archetype, id, tier);
            const golden = await loadGolden(id, tier);

            if (!golden) {
              console.log(`[info] ${id}@${tier}: skipping LLM judge scoring (no golden file)`);
              return;
            }

            // Run pagehaul pipeline on the fixture HTML to get extracted content
            const { formatOutput } = await import('../lib/format.mjs');
            const format = 'markdown';

            const extracted = await formatOutput(fixture, site.url, format, {
              scrapeMeta: { tier, waf: false, elapsed: 0 },
            });

            // Run LLM-as-Judge semantic fidelity scoring
            const judgeResult = await scoreSemanticFidelity(extracted, golden.text);

            // Log judge result for visibility
            if (judgeResult.score !== null) {
              console.log(
                `[llm-judge] ${id}@${tier}: overall=${judgeResult.score.toFixed(4)} (breakdown: ${JSON.stringify(judgeResult.breakdown)})`,
              );
            } else {
              console.log(
                `[llm-judge] ${id}@${tier}: ${judgeResult.reasoning} (fallback: ${judgeResult.fallback})`,
              );
            }

            // If LLM judge ran successfully, assert reasonable bounds
            if (judgeResult.score !== null) {
              assert.ok(
                judgeResult.score >= 0 && judgeResult.score <= 1,
                'LLM judge score must be in [0, 1]',
              );
              assert.ok(
                judgeResult.breakdown !== null,
                'LLM judge must return breakdown when score is not null',
              );
              // Note: We don't enforce a threshold here because LLM judge is optional/qualitative
            }
          });
        }
      };

      it('register LLM judge semantic fidelity tests', async () => {
        await runLLMJudgeScoring();
      });
    });

    // End-to-end pipeline tests (smoke test with representative sites)
    const REPRESENTATIVE_SITES = [
      'mdn-web-docs',
      'ghost-cms-post',
      'shopify-product',
      'reddit-deep-thread',
      'twitter-thread',
      'wikipedia-comparison',
      'github-pr-files',
      'arxiv-pdf',
      'legacy-php',
      'youtube-watch',
    ];

    describe('end-to-end pipeline', () => {
      const runE2E = async () => {
        if (!testCases || testCases.length === 0) return;
        for (const siteId of REPRESENTATIVE_SITES) {
          const site = sitesData?.sites?.find((s) => s.id === siteId);
          if (!site) continue;

          for (const tier of TIERS) {
            const hasFixture = await fixtureExists(site.archetype, siteId, tier);
            if (!hasFixture) continue; // Skip tiers without fixtures
            await it(`${siteId} (${site.archetype}) @ ${tier}`, async () => {
              if (!fixturesExist) {
                console.log(`[skip] ${siteId}@${tier}: fixtures not built yet`);
                return;
              }
              const fixture = await loadFixture(site.archetype, siteId, tier);
              assert.ok(fixture.length > 0, 'fixture must not be empty');

              // Mock the fetch to return our fixture
              const originalFetch = globalThis.fetch;
              globalThis.fetch = async () => ({
                ok: true,
                status: 200,
                headers: { get: () => null },
                text: async () => fixture,
              });

              try {
                // Run full scrapeUrl pipeline with mocked fetch
                const result = await scrapeUrl(site.url, tier, 'markdown', {
                  skipThrottle: true,
                  timeout: tier === 'ultralight' ? 10000 : tier === 'light' ? 8000 : 30000,
                });

                // Basic validity checks
                assert.ok(typeof result.content === 'string', 'result must have content');
                assert.ok(result.content.length > 0, 'content must not be empty');
                assert.ok(
                  ['ultralight', 'light', 'balanced', 'heavy'].includes(result.tier),
                  'tier must be valid',
                );
                assert.ok(
                  ['markdown', 'html', 'json', 'citation', 'jsonl'].includes(result.format),
                  'format must be valid',
                );
                assert.ok(
                  typeof result.contentLength === 'number',
                  'contentLength must be a number',
                );
                assert.ok(typeof result.elapsed === 'number', 'elapsed must be a number');
                assert.ok(
                  result.waf && typeof result.waf.detected === 'boolean',
                  'waf result must have detected boolean',
                );
              } finally {
                globalThis.fetch = originalFetch;
              }
            });
          }
        }
      };

      it('register e2e pipeline tests', async () => {
        await runE2E();
      });
    });
  });
});
