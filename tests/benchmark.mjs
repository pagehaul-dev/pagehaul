#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// ─── PAGEHAUL BENCHMARK SUITE — PHASE 1 ────────────────────────────────────
// Runs pagehaul CLI against stable static URLs, measures timing + output metrics.
// Usage: node tests/benchmark.mjs [--report] [--json] [--tier=auto]

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(__dirname, "..", "src");
const URLS_PATH = join(__dirname, "benchmark-urls.json");

const args = process.argv.slice(2);
const reportMode = args.includes("--report");
const jsonMode = args.includes("--json");
const tierArg = args.find((a) => a.startsWith("--tier="));
const tier = tierArg ? tierArg.split("=")[1] : "auto";
const TIERS =
  tier === "all" ? ["ultralight", "light", "balanced", "heavy"] : [tier];

const CHAR_RATIO = 4; // approximate tokens per char

function loadUrls() {
  const raw = readFileSync(URLS_PATH, "utf8");
  return JSON.parse(raw).urls;
}

function runScrape(url, t) {
  const start = Date.now();
  try {
    const output = execFileSync(
      "node",
      ["scrape.mjs", "scrape", url, `--tier=${t}`, "--format=markdown"],
      { cwd: SRC_DIR, encoding: "utf8", timeout: 60_000 },
    );
    const elapsed = Date.now() - start;
    const outputChars = output.length;
    const estimatedTokens = Math.round(outputChars / CHAR_RATIO);
    return {
      url,
      tier: t,
      elapsed,
      outputChars,
      estimatedTokens,
      ok: true,
      error: null,
    };
  } catch (err) {
    const elapsed = Date.now() - start;
    return {
      url,
      tier: t,
      elapsed,
      outputChars: 0,
      estimatedTokens: 0,
      ok: false,
      error: err.message?.slice(0, 200),
    };
  }
}

async function main() {
  const urls = loadUrls();
  const results = [];

  for (const t of TIERS) {
    for (const entry of urls) {
      process.stderr.write(
        `[benchmark] ${t} → ${entry.name} (${entry.url})...`,
      );
      const result = runScrape(entry.url, t);
      result.name = entry.name;
      result.type = entry.type;
      result.charsPerUnit =
        result.outputChars > 0
          ? +(result.outputChars / result.estimatedTokens).toFixed(1)
          : 0;
      results.push(result);
      process.stderr.write(` ${result.ok ? result.elapsed + "ms" : "FAIL"}\n`);
    }
  }

  if (jsonMode || reportMode) {
    const report = {
      meta: {
        tool: "pagehaul",
        tiers: TIERS,
        urlCount: urls.length,
        timestamp: new Date().toISOString(),
      },
      results,
      summary: buildSummary(results),
    };
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    printTable(results);
  }
}

function buildSummary(results) {
  const ok = results.filter((r) => r.ok);
  if (ok.length === 0)
    return { avgElapsed: 0, totalOutputChars: 0, successRate: 0 };
  return {
    avgElapsed: Math.round(ok.reduce((s, r) => s + r.elapsed, 0) / ok.length),
    totalOutputChars: ok.reduce((s, r) => s + r.outputChars, 0),
    successRate: +(ok.length / results.length).toFixed(2),
  };
}

function printTable(results) {
  const header =
    "URL".padEnd(30) +
    "Tier".padEnd(12) +
    "Time".padEnd(10) +
    "Chars".padEnd(10) +
    "Tokens".padEnd(10) +
    "Status";
  console.log(header);
  console.log("-".repeat(header.length));
  for (const r of results) {
    const name = (r.name || r.url).slice(0, 29).padEnd(30);
    const t = r.tier.padEnd(12);
    const time = (r.elapsed + "ms").padEnd(10);
    const chars = String(r.outputChars).padEnd(10);
    const tokens = String(r.estimatedTokens).padEnd(10);
    const status = r.ok ? "OK" : "FAIL";
    console.log(`${name}${t}${time}${chars}${tokens}${status}`);
  }
  console.log();
  const summary = buildSummary(results);
  console.log(
    `Avg: ${summary.avgElapsed}ms | Total: ${summary.totalOutputChars} chars | Rate: ${(summary.successRate * 100).toFixed(0)}%`,
  );
}

main();
