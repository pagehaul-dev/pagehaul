#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul benchmark runner — iterates tier×URL matrix via harness.
 *
 * Usage:
 *   node benchmark/run-pagehaul.mjs --phase=1 --urls=1-10 --tiers=ultralight,light,auto
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import harness from "./harness.mjs";
const { benchRun, writeResult, RESULTS_DIR } = harness;

const __dirname = dirname(fileURLToPath(import.meta.url));
const urls = JSON.parse(
  readFileSync(resolve(__dirname, "urls-audit.json"), "utf8"),
);

// ─── CLI ──────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flagVal = (name) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];

const PHASE = parseInt(flagVal("phase") || "1", 10);
const URLS_RANGE = flagVal("urls") || "1-10";
const TIERS = (flagVal("tiers") || "ultralight,light,auto").split(",");

// Parse URL range (e.g. "1-10" → [1,2,...,10])
const [startStr, endStr] = URLS_RANGE.split("-");
const urlStart = parseInt(startStr, 10);
const urlEnd = parseInt(endStr || startStr, 10);
const urlIndices = [];
for (let i = urlStart; i <= urlEnd; i++) urlIndices.push(i);

// ─── Tier config ──────────────────────────────────────────────────────────────

const PAGEHAUL_BIN = resolve(__dirname, "../src/scrape.mjs");

const tierCommand = (tier, url) => {
  const args = [
    PAGEHAUL_BIN,
    "scrape",
    url,
    `--tier=${tier}`,
    "--format=markdown",
  ];
  // If it's a mock URL (starts with http://127.0.0.1), use it directly
  return { command: "node", args };
};

// ─── Main loop ────────────────────────────────────────────────────────────────

async function main() {
  console.log(`Phase ${PHASE} — pagehaul`);
  console.log(`URLs: ${urlIndices.join(", ")}`);
  console.log(`Tiers: ${TIERS.join(", ")}`);

  let total = 0;
  let errors = 0;

  for (const urlIdx of urlIndices) {
    const urlEntry = urls[urlIdx - 1]; // 0-indexed
    if (!urlEntry) {
      console.warn(
        `URL index ${urlIdx} not found in urls-audit.json, skipping`,
      );
      continue;
    }

    const url = urlEntry.url;
    const isMock = urlEntry.network_type === "mock";

    for (const tier of TIERS) {
      const configKey = `${tier}-${urlIdx}`;

      // Idempotent: skip if result file already exists for this config
      const existingFiles = existsSync(RESULTS_DIR)
        ? (await import("node:fs")).readdirSync(RESULTS_DIR)
        : [];
      const skip = existingFiles.some(
        (f) =>
          f.startsWith("pagehaul-phase1-") && f.includes(`${urlIdx}-${tier}`),
      );
      if (skip) {
        console.log(`  SKIP ${configKey} (result exists)`);
        total++;
        continue;
      }

      const { command, args: childArgs } = tierCommand(tier, url);
      console.log(`  RUN  ${configKey} (${tier} × URL ${urlIdx}) ...`);

      const result = await benchRun(command, childArgs, {
        iterations: 5,
        discardWarmup: 1,
        timeout: tier === "auto" ? 120_000 : 60_000,
      });

      // Attach metadata
      result.tool = "pagehaul";
      result.phase = PHASE;
      result.url_index = urlIdx;
      result.url = url;
      result.tier = tier;
      result.network_type = isMock ? "mock" : "live";
      result.content_recall = urlEntry.content_recall;

      // Content recall check (for URLs with expected content)
      if (
        urlEntry.content_recall?.expected_strings &&
        result.output.chars > 0
      ) {
        // For HTTP tiers, we check the raw output — pagehaul CLI prints to stdout
        // Recall check happens at aggregate time, not here
        result.content_recall_check = "deferred_to_aggregate";
      }

      writeResult("pagehaul", PHASE, urlIdx, tier, result);
      console.log(
        `  DONE ${configKey}: ${result.timing.median_ms}ms ±${result.timing.mad_ms}ms, ` +
          `peak=${result.rss.peak_kb}KB, ok=${result.success}`,
      );
      total++;
      if (!result.success) errors++;
    }
  }

  console.log(`\nTotal: ${total} configs, ${errors} errors`);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
