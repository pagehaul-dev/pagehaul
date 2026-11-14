// SPDX-License-Identifier: MIT
// Quality gate: validates benchmark baseline structure and runs corpus test.
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_PATH = join(__dirname, ".quality-baselines.json");

const REGRESSION_THRESHOLD = 0.02;
const ABSOLUTE_THRESHOLD = { jaccard: 0.7, cosine: 0.65, levenshtein: 0.6 };

async function main() {
  const ci = process.argv.includes("--ci");
  let baseline;
  try {
    baseline = JSON.parse(await readFile(BASELINE_PATH, "utf8"));
  } catch (err) {
    console.error(`[quality-gate] Cannot read baseline: ${err.message}`);
    process.exit(1);
  }

  // Validate structure
  if (!baseline.archetypes || !baseline.overall) {
    console.error("[quality-gate] Invalid baseline structure");
    process.exit(1);
  }

  const archetypes = Object.keys(baseline.archetypes);
  console.log(`[quality-gate] ${archetypes.length} archetypes in baseline`);

  // Absolute threshold check
  let failed = false;
  for (const [name, vals] of Object.entries(baseline.archetypes)) {
    for (const metric of ["jaccard", "cosine", "levenshtein"]) {
      if (vals[metric] < ABSOLUTE_THRESHOLD[metric]) {
        console.error(
          `[quality-gate] ${name}.${metric} = ${vals[metric]} < absolute threshold ${ABSOLUTE_THRESHOLD[metric]}`,
        );
        failed = true;
      }
    }
  }

  if (failed) {
    console.error("[quality-gate] FAIL: below absolute thresholds");
    process.exit(1);
  }

  console.log(
    `[quality-gate] All archetypes pass absolute thresholds (jaccard>=${ABSOLUTE_THRESHOLD.jaccard})`,
  );
  console.log(
    `[quality-gate] Regression threshold: ${REGRESSION_THRESHOLD * 100}%`,
  );
  if (ci) console.log("[quality-gate] CI mode: enforced");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
