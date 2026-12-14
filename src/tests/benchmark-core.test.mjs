// SPDX-License-Identifier: MIT
// Core benchmark corpus validation tests (no happy-dom, no OOM)

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..', '..');
const SITES_JSON = resolve(PROJECT_ROOT, 'src/tests/benchmark-corpus/sites.json');
const FIXTURES_DIR = resolve(PROJECT_ROOT, 'src/tests/benchmark-corpus/fixtures');

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const TIERS = ['ultralight', 'light', 'balanced', 'heavy'];

let sitesData;

before(async () => {
  const sitesContent = await readFile(SITES_JSON, 'utf8');
  const jsonContent = sitesContent.replace(/^\/\/.*\n/, '');
  sitesData = JSON.parse(jsonContent);
});

describe('Adversarial Benchmark Corpus - Core', () => {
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
  });

  describe('fixture existence validation', () => {
    // Fixtures and golden files are gitignored (never committed) — CI sees 0 files.
    // Skip these tests when the directories are empty instead of failing.
    async function fixturesAvailable() {
      try {
        await access(FIXTURES_DIR);
        return true;
      } catch {
        return false;
      }
    }

    async function fixtureExists(archetype, siteId, tier) {
      const fixturePath = join(FIXTURES_DIR, archetype, `${siteId}-${tier}.html`);
      try {
        await access(fixturePath);
        return true;
      } catch {
        return false;
      }
    }

    it('fixtures exist for at least some site/tier combinations', async (t) => {
      if (!(await fixturesAvailable())) {
        t.skip('fixtures directory is gitignored — not present in CI');
        return;
      }
      let found = 0;
      for (const site of sitesData.sites) {
        for (const tier of TIERS) {
          if (await fixtureExists(site.archetype, site.id, tier)) {
            found++;
          }
        }
      }
      console.log('Total fixtures found:', found);
      assert.ok(found > 0, 'at least one fixture must exist');
    });

    it('documentation archetype has ultralight and light fixtures', async (t) => {
      if (!(await fixturesAvailable())) {
        t.skip('fixtures directory is gitignored — not present in CI');
        return;
      }
      const docs = sitesData.sites.filter((s) => s.archetype === 'documentation');
      for (const site of docs) {
        const hasUltra = await fixtureExists('documentation', site.id, 'ultralight');
        const hasLight = await fixtureExists('documentation', site.id, 'light');
        assert.ok(hasUltra, `${site.id} must have ultralight fixture`);
        assert.ok(hasLight, `${site.id} must have light fixture`);
      }
    });

    it('academic-paper archetype has fixtures for at least 3 sites', async (t) => {
      if (!(await fixturesAvailable())) {
        t.skip('fixtures directory is gitignored — not present in CI');
        return;
      }
      const papers = sitesData.sites.filter((s) => s.archetype === 'academic-paper');
      let foundCount = 0;
      for (const site of papers) {
        let found = false;
        for (const tier of TIERS) {
          if (await fixtureExists('academic-paper', site.id, tier)) {
            found = true;
            break;
          }
        }
        if (found) foundCount++;
      }
      assert.ok(
        foundCount >= 3,
        `academic-paper must have fixtures for at least 3 sites, found ${foundCount}`,
      );
    });

    it('blog-personal archetype has fixtures for at least 2 sites', async (t) => {
      if (!(await fixturesAvailable())) {
        t.skip('fixtures directory is gitignored — not present in CI');
        return;
      }
      const blogs = sitesData.sites.filter((s) => s.archetype === 'blog-personal');
      let foundCount = 0;
      for (const site of blogs) {
        let found = false;
        for (const tier of TIERS) {
          if (await fixtureExists('blog-personal', site.id, tier)) {
            found = true;
            break;
          }
        }
        if (found) foundCount++;
      }
      assert.ok(
        foundCount >= 2,
        `blog-personal must have fixtures for at least 2 sites, found ${foundCount}`,
      );
    });
  });

  describe('golden file existence validation', () => {
    const GOLDEN_DIR = resolve(PROJECT_ROOT, 'benchmark/golden');

    async function goldenAvailable() {
      try {
        await access(GOLDEN_DIR);
        return true;
      } catch {
        return false;
      }
    }

    async function goldenExists(siteId, tier) {
      const goldenPath = join(GOLDEN_DIR, `${siteId}-${tier}.golden.json`);
      try {
        await access(goldenPath);
        return true;
      } catch {
        return false;
      }
    }

    it('golden files exist for documentation archetype at ultralight and light', async (t) => {
      if (!(await goldenAvailable())) {
        t.skip('golden directory is gitignored — not present in CI');
        return;
      }
      const docs = sitesData.sites.filter((s) => s.archetype === 'documentation');
      for (const site of docs) {
        const hasUltra = await goldenExists(site.id, 'ultralight');
        const hasLight = await goldenExists(site.id, 'light');
        assert.ok(hasUltra, `${site.id} must have ultralight golden file`);
        assert.ok(hasLight, `${site.id} must have light golden file`);
      }
    });
  });
});
