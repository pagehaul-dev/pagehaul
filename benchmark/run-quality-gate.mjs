// SPDX-License-Identifier: MIT
// Quality gate: runs the benchmark corpus offline (fixtures + golden files),
// measures real per-archetype content-recall scores, writes actuals to the
// baseline, and fails non-zero on any archetype regressing beyond 2% vs the
// previous baseline.
// Usage: node benchmark/run-quality-gate.mjs [--ci]
import { readFile } from "node:fs/promises";
import { accessSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const PROJECT_ROOT = process.cwd();
const SITES_JSON = join(PROJECT_ROOT, "src/tests/benchmark-corpus/sites.json");
const FIXTURES_DIR = join(PROJECT_ROOT, "src/tests/benchmark-corpus/fixtures");
const GOLDEN_DIR = join(PROJECT_ROOT, "benchmark/golden");
const BASELINE_PATH = join(PROJECT_ROOT, "benchmark/.quality-baselines.json");
const TIERS = ["ultralight", "light", "balanced", "heavy"];

const REGRESSION_THRESHOLD = 0.02; // 2%
const ABSOLUTE_THRESHOLD = { jaccard: 0.7, cosine: 0.65, levenshtein: 0.6 };

function fileExists(path) {
  try {
    accessSync(path);
    return true;
  } catch {
    return false;
  }
}

async function loadSites() {
  const raw = await readFile(SITES_JSON, "utf8");
  const jsonContent = raw.replace(/^\/\/.*\n/, "");
  return JSON.parse(jsonContent);
}

async function main() {
  const ci = process.argv.includes("--ci");

  // --- Run corpus: formatOutput on each fixture, score against golden ---
  const { formatOutput } = await import("../src/lib/format.mjs");
  const { compareGolden, scoreContentRecall } =
    await import("../src/lib/scoring.mjs");

  const sitesData = await loadSites();

  // per-archetype accumulators: { jaccard: {sum, n}, cosine: {...}, levenshtein: {...} }
  const archetypeScores = {};
  const archetypeHashMatch = {};
  let measured = 0;
  let skipped = 0;
  let failed = false;

  for (const site of sitesData.sites) {
    const { id, archetype } = site;
    const init = (a) => {
      if (!archetypeScores[a]) {
        archetypeScores[a] = {
          jaccard: { sum: 0, n: 0 },
          cosine: { sum: 0, n: 0 },
          levenshtein: { sum: 0, n: 0 },
        };
        archetypeHashMatch[a] = { total: 0, match: 0 };
      }
    };
    init(archetype);

    for (const tier of TIERS) {
      const fixturePath = join(FIXTURES_DIR, archetype, `${id}-${tier}.html`);
      const goldenPath = join(GOLDEN_DIR, `${id}-${tier}.golden.json`);
      if (!fileExists(fixturePath) || !fileExists(goldenPath)) {
        skipped++;
        continue;
      }
      const fixture = await readFile(fixturePath, "utf8");
      const goldenRaw = await readFile(goldenPath, "utf8");
      const golden = JSON.parse(goldenRaw);

      // item 6: SHA-256 tamper detection — compare computed file hash to the
      // independent hash recorded in sites.json; fail non-zero on mismatch.
      // "sha256:pending" means the hash is not yet recorded — skip, don't fail.
      const expectedFixtureHash = site.fixtureHashes?.[tier];
      if (expectedFixtureHash && expectedFixtureHash !== "sha256:pending") {
        const actualFixtureHash = `sha256:${createHash("sha256").update(fixture).digest("hex")}`;
        if (actualFixtureHash !== expectedFixtureHash) {
          console.error(
            `[quality-gate] FIXTURE TAMPER: ${id}@${tier} fixture hash mismatch: expected ${expectedFixtureHash}, got ${actualFixtureHash}`,
          );
          failed = true;
        }
      }
      const expectedGoldenHash = site.goldenHashes?.[tier];
      if (expectedGoldenHash && expectedGoldenHash !== "sha256:pending") {
        const actualGoldenHash = `sha256:${createHash("sha256").update(goldenRaw).digest("hex")}`;
        if (actualGoldenHash !== expectedGoldenHash) {
          console.error(
            `[quality-gate] GOLDEN TAMPER: ${id}@${tier} golden hash mismatch: expected ${expectedGoldenHash}, got ${actualGoldenHash}`,
          );
          failed = true;
        }
      }

      const result = await formatOutput(fixture, site.url, "markdown", {
        scrapeMeta: { tier, waf: false, elapsed: 0 },
      });
      const comparison = await compareGolden(result, golden);
      const threshold = golden.metadata?.recallThreshold || 0.85;
      const cosine = scoreContentRecall(
        result,
        golden.text,
        "cosine",
        threshold,
      ).score;
      const levenshtein = scoreContentRecall(
        result,
        golden.text,
        "levenshtein",
        threshold,
      ).score;

      const agg = archetypeScores[archetype];
      agg.jaccard.sum += comparison.score;
      agg.jaccard.n += 1;
      agg.cosine.sum += cosine;
      agg.cosine.n += 1;
      agg.levenshtein.sum += levenshtein;
      agg.levenshtein.n += 1;
      archetypeHashMatch[archetype].total += 1;
      if (comparison.hashMatch) archetypeHashMatch[archetype].match += 1;
      measured++;
    }
  }

  // --- Compute per-archetype mean scores ---
  const actuals = {
    archetypes: {},
    overall: { jaccard: 0, cosine: 0, levenshtein: 0 },
    measured,
    skipped,
  };
  const overallSum = { jaccard: 0, cosine: 0, levenshtein: 0 };
  const overallN = { jaccard: 0, cosine: 0, levenshtein: 0 };

  for (const [archetype, agg] of Object.entries(archetypeScores)) {
    const means = {};
    for (const m of ["jaccard", "cosine", "levenshtein"]) {
      means[m] = agg[m].n ? Number((agg[m].sum / agg[m].n).toFixed(4)) : 0;
      overallSum[m] += agg[m].sum;
      overallN[m] += agg[m].n;
    }
    actuals.archetypes[archetype] = {
      jaccard: means.jaccard,
      cosine: means.cosine,
      levenshtein: means.levenshtein,
      hashMatch: `${archetypeHashMatch[archetype].match}/${archetypeHashMatch[archetype].total}`,
    };
  }
  for (const m of ["jaccard", "cosine", "levenshtein"]) {
    actuals.overall[m] = overallN[m]
      ? Number((overallSum[m] / overallN[m]).toFixed(4))
      : 0;
  }

  // --- Load previous baseline (if any) ---
  let previous = null;
  try {
    previous = JSON.parse(await readFile(BASELINE_PATH, "utf8"));
  } catch {
    // no previous baseline — first run seeds actuals
  }

  // --- Compare vs previous baseline with 2% regression threshold ---
  // `failed` declared above (line ~51) — used for tamper, regression, and absolute-threshold checks
  console.log(
    `[quality-gate] measured ${measured} fixture/golden pairs, skipped ${skipped} (missing fixture or golden)`,
  );
  console.log(`[quality-gate] per-archetype mean jaccard scores:`);
  for (const [archetype, a] of Object.entries(actuals.archetypes)) {
    const hasData = archetypeScores[archetype].jaccard.n > 0;
    console.log(
      `  ${archetype}: jaccard=${a.jaccard} cosine=${a.cosine} levenshtein=${a.levenshtein} hashMatch=${a.hashMatch}${hasData ? "" : " (no measured pairs)"}`,
    );
    if (!hasData) continue; // nothing measured for this archetype — not a regression
    // absolute threshold
    for (const m of ["jaccard", "cosine", "levenshtein"]) {
      if (a[m] < ABSOLUTE_THRESHOLD[m]) {
        console.error(
          `[quality-gate] ${archetype}.${m} = ${a[m]} below absolute threshold ${ABSOLUTE_THRESHOLD[m]}`,
        );
        failed = true;
      }
    }
    // regression vs previous
    if (previous && previous.archetypes && previous.archetypes[archetype]) {
      for (const m of ["jaccard", "cosine", "levenshtein"]) {
        const prev = previous.archetypes[archetype][m];
        const curr = a[m];
        if (prev > 0 && curr < prev * (1 - REGRESSION_THRESHOLD)) {
          console.error(
            `[quality-gate] REGRESSION ${archetype}.${m}: ${prev} -> ${curr} (> ${REGRESSION_THRESHOLD * 100}% drop)`,
          );
          failed = true;
        }
      }
    }
  }
  console.log(
    `[quality-gate] overall: jaccard=${actuals.overall.jaccard} cosine=${actuals.overall.cosine} levenshtein=${actuals.overall.levenshtein}`,
  );

  // --- Write actuals to baseline ---
  const out = {
    version: 1,
    seeded: false,
    sentinel: false,
    measured,
    skipped,
    regressionThreshold: REGRESSION_THRESHOLD,
    absoluteThreshold: ABSOLUTE_THRESHOLD,
    archetypes: actuals.archetypes,
    overall: actuals.overall,
    updatedAt: new Date().toISOString(),
  };
  await (
    await import("node:fs/promises")
  ).writeFile(BASELINE_PATH, JSON.stringify(out, null, 2) + "\n");

  if (failed) {
    console.error(
      "[quality-gate] FAIL: regression, below absolute thresholds, or fixture/golden tamper detected",
    );
    process.exit(1);
  }

  console.log(
    "[quality-gate] PASS: all archetypes within regression threshold",
  );
  if (ci) console.log("[quality-gate] CI mode: enforced");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
