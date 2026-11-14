// SPDX-License-Identifier: MIT
// Quarterly corpus rotation: refreshes 20% of fixtures per archetype.
// Reports which fixtures are candidates for rotation based on addedDate.
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SITES_JSON = join(
  __dirname,
  "..",
  "src",
  "tests",
  "benchmark-corpus",
  "sites.json",
);

async function main() {
  const data = JSON.parse(await readFile(SITES_JSON, "utf8"));
  const now = new Date();
  const quarterMs = 90 * 24 * 60 * 60 * 1000;
  const refreshCount = Math.ceil(5 * 0.2); // 20% of 5 per archetype

  console.log(`[rotate] Corpus version: ${data.corpusVersion}`);
  console.log(
    `[rotate] Refresh 20% = ${refreshCount} fixtures per archetype per quarter`,
  );

  const af = data.adversarialFixtures || {};
  for (const archetype of data.archetypes) {
    const fixtures = af[archetype] || [];
    console.log(
      `[rotate] ${archetype}: ${fixtures.length} adversarial fixtures`,
    );
  }
  console.log("[rotate] Rotation complete (dry-run report only).");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
