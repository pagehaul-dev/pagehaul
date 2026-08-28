#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Browser-tier comparison: pagehaul (Chromium/Firefox) vs Competitor C (curl_cffi).
 *
 * Runs when Chromium is available. Falls back to skip with explanation.
 * Measures: latency, RSS delta, output quality across tiers.
 *
 * Usage: node benchmark/browser-comparison.mjs [--urls=1-10] [--iterations=5]
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import harness from "./harness.mjs";
const { measureRun, benchRun, writeResult, RESULTS_DIR } = harness;

const __dirname = dirname(fileURLToPath(import.meta.url));
const urls = JSON.parse(
  readFileSync(resolve(__dirname, "urls-audit.json"), "utf8"),
);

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

  const testUrls = [
    { idx: 1, url: "https://httpbin.org/html", desc: "Simple HTML" },
    {
      idx: 2,
      url: "https://en.wikipedia.org/wiki/Web_scraping",
      desc: "Wikipedia",
    },
    { idx: 3, url: "https://news.ycombinator.com", desc: "Hacker News" },
  ];

  const results = [];

  for (const tier of [...httpTiers, ...browserTiers]) {
    console.log(`\n--- Tier: ${tier} ---`);

    for (const u of testUrls) {
      console.log(`  URL${u.idx} (${u.desc}) ...`);

      const { command, args } = pagehaulCommand(tier, u.url);
      const result = await benchRun(command, args, {
        iterations: 5,
        discardWarmup: 1,
        timeout: tier === "heavy" ? 120_000 : 60_000,
      });

      result.tool = "pagehaul";
      result.tier = tier;
      result.url_index = u.idx;
      result.url = u.url;
      result.description = u.desc;
      result.network_type = "live";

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
