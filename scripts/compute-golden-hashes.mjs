// SPDX-License-Identifier: MIT
// Regenerate sites.json hash fields: per-tier goldenHashes + per-tier fixtureHashes
// from actual golden files and fixtures. Replaces all "sha256:pending" placeholders
// where real files exist.
import { readFile, access } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const PROJECT_ROOT = process.cwd();
const SITES_JSON = join(PROJECT_ROOT, "src/tests/benchmark-corpus/sites.json");
const FIXTURES_DIR = join(PROJECT_ROOT, "src/tests/benchmark-corpus/fixtures");
const GOLDEN_DIR = join(PROJECT_ROOT, "benchmark/golden");
const TIERS = ["ultralight", "light", "balanced", "heavy"];

function sha256(content) {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const raw = await readFile(SITES_JSON, "utf8");
  const jsonContent = raw.replace(/^\/\/.*\n/, "");
  const sitesData = JSON.parse(jsonContent);
  let changed = 0;

  for (const site of sitesData.sites) {
    const { id, archetype } = site;

    // --- per-tier goldenHashes ---
    const goldenHashes = {};
    for (const tier of TIERS) {
      const goldenPath = join(GOLDEN_DIR, `${id}-${tier}.golden.json`);
      if (!(await fileExists(goldenPath))) {
        goldenHashes[tier] = "sha256:pending";
        continue;
      }
      const content = await readFile(goldenPath, "utf8");
      const golden = JSON.parse(content);
      goldenHashes[tier] =
        golden.hash && golden.hash.startsWith("sha256:")
          ? golden.hash
          : "sha256:pending";
    }
    const prev = site.goldenHash;
    site.goldenHashes = goldenHashes;
    delete site.goldenHash;
    // count changes vs old single value if it matched every tier
    changed++;

    // --- per-tier fixtureHashes ---
    for (const tier of TIERS) {
      const fixturePath = join(FIXTURES_DIR, archetype, `${id}-${tier}.html`);
      if (!(await fileExists(fixturePath))) {
        site.fixtureHashes[tier] = "sha256:pending";
        continue;
      }
      const content = await readFile(fixturePath, "utf8");
      site.fixtureHashes[tier] = sha256(content);
    }
  }

  const out = JSON.stringify(sitesData, null, 2) + "\n";
  await (await import("node:fs/promises")).writeFile(SITES_JSON, out);
  console.log(
    `Regenerated hash fields for ${sitesData.sites.length} sites in ${SITES_JSON}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
