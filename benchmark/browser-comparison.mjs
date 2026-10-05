#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Browser-tier comparison: pagehaul (Chromium/Firefox) vs Competitor C (curl_cffi).
 *
 * Runs when Chromium is available. Falls back to skip with explanation.
 * Measures: latency, RSS delta, output quality across tiers.
 *
 * Usage: node benchmark/browser-comparison.mjs [--urls=1-3] [--iterations=5]
 *
 * --urls     index range into urls-audit.json (default "1-3")
 * --iterations  benchmark iterations per tier×URL (default 5)
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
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

const URLS_RANGE = flagVal("urls") || "1-3";
const ITERATIONS = parseInt(flagVal("iterations") || "5", 10);

// Parse URL range (e.g. "1-10" → [1,2,...,10])
const [startStr, endStr] = URLS_RANGE.split("-");
const urlStart = parseInt(startStr, 10);
const urlEnd = parseInt(endStr || startStr, 10);
const urlIndices = [];
for (let i = urlStart; i <= urlEnd; i++) urlIndices.push(i);

// ─── Browser detection ────────────────────────────────────────────────────

function detectBrowser() {
  // Check CHROMIUM_PATH env var first
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const paths = [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/snap/bin/chromium",
  ];
  for (const p of paths) {
    if (existsSync(p)) return p;
  }
  // Try which (execFileSync throws on non-zero exit)
  try {
    return execFileSync(
      "which",
      ["chromium", "chromium-browser", "google-chrome"],
      {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      },
    )
      .trim()
      .split("\n")[0];
  } catch {
    return null;
  }
}

// ─── Tier configs ─────────────────────────────────────────────────────────

const PAGEHAUL_BIN = resolve(__dirname, "../src/scrape.mjs");

const browserTiers = ["balanced", "heavy"];
const httpTiers = ["ultralight", "light"];

function pagehaulCommand(tier, url) {
  return {
    command: "node",
    args: [PAGEHAUL_BIN, "scrape", url, `--tier=${tier}`, "--format=markdown"],
  };
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  const browser = detectBrowser();

  if (!browser) {
    console.log("=== Browser Comparison: SKIPPED ===");
    console.log(
      "No Chromium/Chrome found. Browser tiers require a browser binary.",
    );
    console.log("Install: sudo apt install chromium-browser");
    console.log("Or set CHROMIUM_PATH in .env");
    console.log(
      "\nTo test HTTP-only comparison, use run-pagehaul.mjs + run-competitor-phase1.mjs",
    );
    process.exit(0);
  }

  console.log(`=== Browser Comparison ===`);
  console.log(`Browser: ${browser}`);
  console.log(`Testing: ${[...httpTiers, ...browserTiers].join(", ")} tiers\n`);

  // The corpus is the single source of truth for benchmark URLs. Mock entries
  // point at 127.0.0.1:38117, where no server ships with the benchmark, and this
  // script passes no SSRF bypass — so a mock URL fails validation before the
  // browser launches. Skip them loudly rather than silently dropping a site.
  const testUrls = [];
  for (const idx of urlIndices) {
    const entry = urls[idx - 1]; // 0-indexed
    if (!entry) {
      console.warn(`URL index ${idx} not found in urls-audit.json, skipping`);
      continue;
    }
    if (entry.network_type === "mock") {
      console.warn(
        `SKIP URL${idx} (${entry.description}) — mock URL ${entry.url}, ` +
          `no mock server at 127.0.0.1:38117`,
      );
      continue;
    }
    testUrls.push({
      idx,
      url: entry.url,
      desc: entry.description,
      network_type: entry.network_type,
    });
  }

  if (!testUrls.length) {
    console.error(
      `No live URLs in range ${URLS_RANGE} — nothing to benchmark.`,
    );
    process.exit(1);
  }
  console.log(`URLs: ${testUrls.map((u) => u.idx).join(", ")}`);
  console.log(`Iterations: ${ITERATIONS}\n`);

  const results = [];

  for (const tier of [...httpTiers, ...browserTiers]) {
    console.log(`\n--- Tier: ${tier} ---`);

    for (const u of testUrls) {
      console.log(`  URL${u.idx} (${u.desc}) ...`);

      const { command, args } = pagehaulCommand(tier, u.url);
      const result = await benchRun(command, args, {
        iterations: ITERATIONS,
        discardWarmup: 1,
        timeout: tier === "heavy" ? 120_000 : 60_000,
      });

      result.tool = "pagehaul";
      result.tier = tier;
      result.url_index = u.idx;
      result.url = u.url;
      result.description = u.desc;
      result.network_type = u.network_type;

      writeResult("pagehaul", `browser-${tier}`, u.idx, tier, result);
      results.push(result);

      console.log(
        `    ${result.timing?.median_ms ?? "FAIL"}ms ±${result.timing?.mad_ms ?? "?"}ms, ` +
          `chars=${result.output?.chars ?? 0}, ok=${result.success}`,
      );
    }
  }

  // Summary
  console.log("\n=== Summary ===");
  console.log("Tier          | Median ms | Chars    | Peak RSS KB | OK");
  console.log("--------------|-----------|----------|-------------|----");
  for (const r of results) {
    const ms = r.timing?.median_ms ?? "FAIL";
    const chars = r.output?.chars ?? 0;
    const rss = r.rusage?.ru_maxrss_kb ?? 0;
    const ok = r.success ? "✓" : "✗";
    console.log(
      `${r.tier.padEnd(14)}| ${String(ms).padStart(9)} | ${String(chars).padStart(8)} | ${String(rss).padStart(11)} | ${ok}`,
    );
  }

  // Compare HTTP vs browser tiers
  const httpResults = results.filter((r) => httpTiers.includes(r.tier));
  const browserResults = results.filter((r) => browserTiers.includes(r.tier));

  if (httpResults.length && browserResults.length) {
    const httpMedian = median(httpResults.map((r) => r.timing?.median_ms || 0));
    const browserMedian = median(
      browserResults.map((r) => r.timing?.median_ms || 0),
    );
    console.log(`\nHTTP tier median: ${Math.round(httpMedian)}ms`);
    console.log(`Browser tier median: ${Math.round(browserMedian)}ms`);
    console.log(
      `Ratio: ${(browserMedian / httpMedian).toFixed(1)}× slower (browser vs HTTP)`,
    );
  }

  console.log(`\nTotal: ${results.length} runs written to ${RESULTS_DIR}`);
}

function median(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
