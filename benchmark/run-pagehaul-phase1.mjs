#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul Phase 1 benchmark runner — standard URL matrix + edge cases (matching competitor).
 *
 * Usage:
 *   node benchmark/run-pagehaul-phase1.mjs [options]
 *
 * Options:
 *   --category <name>        Filter to specific category (or "all")
 *   --all-tiers              Run all 5 tiers: ultralight, light, balanced, heavy, auto
 *   --scoring                Enable content recall scoring against golden files
 *   --generate-golden        Create golden files from current run (baseline)
 *   --profile <cold|pooled>  Cold-start CLI (default) vs pooled steady-state
 *   --rebaseline [site] [tier]  Regenerate golden files (requires explicit confirmation)
 *   --help                   Show this help
 *   --test                   Run trivial self-test
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createMockServer } from "../src/tests/helpers/mock-server.mjs";
import harness from "./harness.mjs";

const {
  benchRun,
  writeResult,
  RESULTS_DIR,
  HTTP_SEMAPHORE,
  BROWSER_SEMAPHORE,
} = harness;

const __dirname = dirname(fileURLToPath(import.meta.url));
const urls = JSON.parse(
  readFileSync(resolve(__dirname, "urls-audit.json"), "utf8"),
);
const categories = JSON.parse(
  readFileSync(resolve(__dirname, "urls-categories.json"), "utf8"),
);

const PAGEHAUL_BIN = resolve(__dirname, "../src/scrape.mjs");
const TIERS_HTTP = ["ultralight", "light"];
const TIERS_BROWSER = ["balanced", "heavy"];
const TIERS_ALL = ["ultralight", "light", "balanced", "heavy", "auto"];

// Import redactUrl for safe URL logging
let redactUrl = (url) => url;
try {
  const ssrfModule = await import(
    `file://${resolve(__dirname, "../src/lib/ssrf.mjs")}`
  );
  redactUrl = ssrfModule.redactUrl;
} catch {
  // Fallback if import fails
}

const NODE_BIN = process.execPath;

// ─── CLI Argument Parsing ────────────────────────────────────────────────────────

const args = process.argv.slice(2);

function showHelp() {
  console.log(`Usage: node benchmark/run-pagehaul-phase1.mjs [options]

Options:
  --category <name>        Filter to specific category (or "all")
  --all-tiers              Run all 5 tiers: ultralight, light, balanced, heavy, auto
  --scoring                Enable content recall scoring against golden files
  --generate-golden        Create golden files from current run (baseline)
  --profile <cold|pooled>  Cold-start CLI (default) vs pooled steady-state
  --rebaseline [site] [tier]  Regenerate golden files (requires explicit confirmation)
  --help                   Show this help
  --test                   Run trivial self-test

Categories (from urls-categories.json):
${categories.categories.map((c) => `  ${c.id} (${c.site_count_target} sites)`).join("\n")}`);
  process.exit(0);
}

if (args.includes("--help") || args.includes("-h")) {
  showHelp();
}

if (args.includes("--test")) {
  const result = await harness.measureRun("sleep", ["0.1"]);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.success ? 0 : 1);
}

const categoryFilter = args.includes("--category")
  ? args[args.indexOf("--category") + 1]
  : "all";
const useAllTiers = args.includes("--all-tiers");
const enableScoring = args.includes("--scoring");
const generateGolden = args.includes("--generate-golden");
const profileMode = args.includes("--profile")
  ? args[args.indexOf("--profile") + 1]
  : "cold";
const rebaseline = args.includes("--rebaseline");

if (profileMode !== "cold" && profileMode !== "pooled") {
  console.error(
    `Invalid --profile value: ${profileMode}. Must be "cold" or "pooled".`,
  );
  process.exit(1);
}

if (categoryFilter !== "all") {
  const validCategories = categories.categories.map((c) => c.id);
  if (!validCategories.includes(categoryFilter)) {
    console.error(
      `Invalid category: ${categoryFilter}. Valid: ${validCategories.join(", ")}`,
    );
    process.exit(1);
  }
}

const tiersToRun = useAllTiers ? TIERS_ALL : TIERS_HTTP.concat("auto");

// ─── Rebasing handler ────────────────────────────────────────────────────────────

if (rebaseline) {
  console.log("=== Rebasing Golden Files ===\n");

  // Dynamically import scoring module
  const scoringModule = await import(
    `file://${resolve(__dirname, "../src/lib/scoring.mjs")}`
  );
  const { rebaselineGolden, loadGolden } = scoringModule;

  // Get site/tier from args or prompt
  const siteArg = args[args.indexOf("--rebaseline") + 1];
  const tierArg = args[args.indexOf("--rebaseline") + 2];

  if (!siteArg || !tierArg) {
    console.error("Usage: --rebaseline <siteId> <tier>");
    console.error("Example: --rebaseline test-site auto");
    process.exit(1);
  }

  // Show current golden file
  const currentGolden = await loadGolden(siteArg, tierArg);
  if (currentGolden) {
    console.log(`Current golden file for ${siteArg}-${tierArg}:`);
    console.log(`  Version: ${currentGolden.version}`);
    console.log(`  Hash: ${currentGolden.hash.slice(0, 16)}...`);
    console.log(`  Created: ${currentGolden.created}`);
    console.log(`  Text preview: ${currentGolden.text.slice(0, 200)}...`);
  } else {
    console.log(
      `No existing golden file for ${siteArg}-${tierArg} (will create v1)`,
    );
  }

  // Require explicit confirmation
  console.log(
    "\n⚠️  This will INCREMENT the version and OVERWRITE the golden file content.",
  );
  console.log("Type 'yes' to confirm:");

  // Read from stdin
  const stdin = process.stdin;
  stdin.setEncoding("utf8");
  stdin.once("data", async (input) => {
    if (input.trim() !== "yes") {
      console.log("Aborted: confirmation not received.");
      process.exit(1);
    }

    // For rebaseline, we need the new text. In a real scenario, this would come from a fresh scrape.
    // For now, we'll just preserve the existing text but increment version.
    // The runner would typically re-scrape the URL to get fresh content.
    const newText = currentGolden
      ? currentGolden.text
      : "Placeholder for new content";
    const newMetadata = currentGolden ? currentGolden.metadata : {};

    try {
      const rebaselined = await rebaselineGolden(
        siteArg,
        tierArg,
        newText,
        newMetadata,
      );
      console.log(
        `\n✅ Rebaselined ${siteArg}-${tierArg} to version ${rebaselined.version}`,
      );
      console.log(`   New hash: ${rebaselined.hash.slice(0, 16)}...`);
    } catch (err) {
      console.error(`❌ Failed: ${err.message}`);
      process.exit(1);
    }
    process.exit(0);
  });
  process.exit(0); // Will exit in stdin handler
}

// ─── Helper functions ────────────────────────────────────────────────────────────

// Build CLI args for pagehaul
function pagehaulArgs(tier, url, opts = {}) {
  const args = [
    PAGEHAUL_BIN,
    "scrape",
    url,
    `--tier=${tier}`,
    "--format=markdown",
  ];
  if (opts.ssrfBypass) {
    args.push("--no-rate-limit");
  }
  return args;
}

// Select semaphore based on tier
function getSemaphore(tier) {
  if (TIERS_BROWSER.includes(tier) || tier === "auto") {
    return BROWSER_SEMAPHORE;
  }
  return HTTP_SEMAPHORE;
}

// Start mock server once for all edge cases
let mockServer = null;

async function startMockServer() {
  if (!mockServer) {
    mockServer = await createMockServer();
    console.log(`Mock server started at: ${mockServer.url}`);
  }
  return mockServer;
}

async function stopMockServer() {
  if (mockServer) {
    await mockServer.close();
    mockServer = null;
  }
}

// ─── Part A: Standard URL matrix ─────────────────────────────────────────────────

async function runStandardMatrix() {
  console.log("=== pagehaul Phase 1: Standard URL matrix ===\n");

  // Filter URLs by category
  const filteredUrls =
    categoryFilter === "all"
      ? urls
      : urls.filter((u) => u.category === categoryFilter);

  console.log(
    `Running ${filteredUrls.length} URLs in ${tiersToRun.length} tiers (${tiersToRun.join(", ")})`,
  );
  if (categoryFilter !== "all") {
    console.log(`Category filter: ${categoryFilter}`);
  }
  console.log(`Profile: ${profileMode}`);
  console.log(`Scoring: ${enableScoring ? "enabled" : "disabled"}`);
  console.log(`Generate golden: ${generateGolden ? "enabled" : "disabled"}\n`);

  // Start mock server for local endpoints
  const mock = await startMockServer();

  // Dynamically import scoring module if needed
  let { saveGolden, loadGolden, compareGolden } = {
    saveGolden: null,
    loadGolden: null,
    compareGolden: null,
  };
  if (enableScoring || generateGolden) {
    const scoringModule = await import(
      `file://${resolve(__dirname, "../src/lib/scoring.mjs")}`
    );
    ({ saveGolden, loadGolden, compareGolden } = scoringModule);
  }

  // For scoring/golden generation, we capture scraped text from benchRun stdout
  for (const entry of filteredUrls) {
    const { index: idx } = entry;
    const isMock =
      entry.network_type === "mock" || entry.url.includes("127.0.0.1");
    const url = isMock
      ? entry.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, mock.url)
      : entry.url;

    // Generate site_id for scoring/golden
    const siteId = `site-${idx}`;

    console.log(`  RUN pagehaul-${idx} (${redactUrl(url).slice(0, 60)}) ...`);

    for (const tier of tiersToRun) {
      const semaphore = getSemaphore(tier);
      const args = pagehaulArgs(tier, url, { ssrfBypass: entry.ssrfBypass });

      // Wrap benchRun with semaphore for concurrency control
      const result = await semaphore.withLock(async () => {
        return await benchRun(NODE_BIN, args, {
          iterations: 5,
          discardWarmup: 1,
          timeout:
            TIERS_BROWSER.includes(tier) || tier === "auto" ? 120_000 : 60_000,
        });
      });

      result.tool = "pagehaul";
      result.phase = 1;
      result.url_index = idx;
      result.site_id = siteId;
      result.url = url;
      result.tier = tier;
      result.network_type = entry.network_type || "live";
      result.content_recall = entry.content_recall || null;
      result.category = entry.category;

      writeResult("pagehaul", 1, idx, tier, result);
      console.log(
        `  DONE ${idx}-${tier}: ${result.timing.median_ms}ms ±${result.timing.mad_ms}ms, ` +
          `chars=${result.output.chars}, ok=${result.success}, peak=${result.rss.peak_kb}KB`,
      );

      // If --generate-golden, save the scraped text as golden file
      if (
        generateGolden &&
        result.success &&
        result.output.chars > 0 &&
        result.stdout
      ) {
        try {
          // Sanitize the text for golden file
          const { sanitizeForGolden } = await import(
            `file://${resolve(__dirname, "../src/lib/scoring.mjs")}`
          );
          const sanitizedText = sanitizeForGolden(result.stdout);
          const metadata = {
            url: url,
            tier: tier,
            category: entry.category,
            chars: result.output.chars,
            timestamp: new Date().toISOString(),
          };
          const saved = await saveGolden(siteId, tier, sanitizedText, metadata);
          console.log(
            `    ✅ Golden file created: v${saved.version} (hash: ${saved.hash.slice(0, 16)}...)`,
          );
        } catch (err) {
          console.log(`    ❌ Golden generation failed: ${err.message}`);
        }
      }

      // If --scoring, score against existing golden file
      if (
        enableScoring &&
        result.success &&
        result.output.chars > 0 &&
        result.stdout
      ) {
        try {
          const golden = await loadGolden(siteId, tier);
          if (golden) {
            const { sanitizeForGolden } = await import(
              `file://${resolve(__dirname, "../src/lib/scoring.mjs")}`
            );
            const sanitizedText = sanitizeForGolden(result.stdout);
            const scoreResult = await compareGolden(sanitizedText, golden);
            console.log(
              `    📊 Recall score: ${scoreResult.score.toFixed(4)} (${scoreResult.method}, threshold: ${scoreResult.threshold}, passed: ${scoreResult.passed})`,
            );
            // Add score to result
            result.recall_score = scoreResult.score;
            result.recall_method = scoreResult.method;
            result.recall_passed = scoreResult.passed;
            result.recall_hash_match = scoreResult.hashMatch;
          } else {
            console.log(
              `    ℹ️  No golden file for ${siteId}-${tier} (run with --generate-golden first)`,
            );
          }
        } catch (err) {
          console.log(`    ❌ Scoring failed: ${err.message}`);
        }
      }
    }
  }
}

// ─── Part B: Edge cases E1-E12 ───────────────────────────────────────────────────

async function runEdgeCases() {
  console.log("\n=== pagehaul Phase 1: Edge cases ===\n");

  const mock = await startMockServer();

  const edgeCases = [
    {
      id: "E1",
      desc: "empty body",
      url: `${mock.url}/edge/empty`,
      ssrfBypass: true,
      tier: "all",
    },
    {
      id: "E2",
      desc: "large-fetch >50MB",
      url: `${mock.url}/edge/large-fetch`,
      ssrfBypass: true,
      tier: "all",
    },
    {
      id: "E3",
      desc: "malformed HTML",
      url: `${mock.url}/edge/malformed`,
      ssrfBypass: true,
      tier: "all",
    },
    {
      id: "E4",
      desc: "3-hop redirect",
      url: "https://httpbin.org/redirect/3",
      ssrfBypass: false,
      tier: "all",
    },
    {
      id: "E5",
      desc: "SSRF IPv4 loopback",
      url: "http://127.0.0.1:80",
      ssrfBypass: false,
      tier: "all",
    },
    {
      id: "E6",
      desc: "SSRF IPv6",
      url: "http://[::1]:80",
      ssrfBypass: false,
      tier: "all",
    },
    {
      id: "E7",
      desc: "SSRF metadata",
      url: "http://169.254.169.254/latest/meta-data/",
      ssrfBypass: false,
      tier: "all",
    },
    {
      id: "E8",
      desc: "SSRF file URI",
      url: "file:///etc/passwd",
      ssrfBypass: false,
      tier: "all",
    },
    {
      id: "E9",
      desc: "binary as HTML",
      url: "https://httpbin.org/bytes/1048576",
      ssrfBypass: false,
      tier: "all",
    },
    {
      id: "E10",
      desc: "401 auth required",
      url: "https://httpbin.org/status/401",
      ssrfBypass: false,
      tier: "all",
    },
    {
      id: "E12",
      desc: "unicode CJK/emoji",
      url: `${mock.url}/edge/unicode`,
      ssrfBypass: true,
      tier: "all",
    },
  ];

  for (const ec of edgeCases) {
    // Filter edge cases by category if needed
    if (categoryFilter !== "all" && categoryFilter !== "edge-cases") {
      continue;
    }

    console.log(`  Running ${ec.id} ${ec.desc} ...`);

    const tiersForEdge = useAllTiers ? TIERS_ALL : TIERS_HTTP.concat("auto");

    for (const tier of tiersForEdge) {
      const semaphore = getSemaphore(tier);
      const args = pagehaulArgs(tier, ec.url, { ssrfBypass: ec.ssrfBypass });
      const env = ec.ssrfBypass
        ? { PAGEHAUL_SSRF_BYPASS: "1", NODE_ENV: "test" }
        : {};

      const result = await semaphore.withLock(async () => {
        return await benchRun(NODE_BIN, args, {
          iterations: 3,
          discardWarmup: 1,
          timeout:
            TIERS_BROWSER.includes(tier) || tier === "auto" ? 120_000 : 60_000,
          env,
        });
      });

      result.tool = "pagehaul";
      result.phase = 1;
      result.edge_case = ec.id;
      result.edge_desc = ec.desc;
      result.tier = tier;
      result.ssrf_bypass_used = ec.ssrfBypass;

      writeResult("pagehaul", 1, `edge-${ec.id}`, `${ec.id}-${tier}`, result);
      console.log(
        `    ${ec.id}-${tier}: ${result.success ? "OK" : "FAIL"} exit=${result.exit_code} ` +
          `chars=${result.output.chars} median=${result.timing.median_ms}ms`,
      );
    }
  }

  await stopMockServer();
}

// ─── Part C: E11 concurrent 10-scrape ────────────────────────────────────────────

async function runConcurrent() {
  if (categoryFilter !== "all" && categoryFilter !== "edge-cases") {
    return;
  }

  console.log("\n=== pagehaul Phase 1: E11 concurrent 10-scrape ===\n");

  const url = "https://httpbin.org/html";
  const tier = "ultralight"; // HTTP tier for concurrent test

  const args = pagehaulArgs(tier, url);

  const start = performance.now();
  const promises = [];

  for (let i = 0; i < 10; i++) {
    const p = harness.measureRun(NODE_BIN, args, { timeout: 60_000 });
    promises.push(p.then((r) => ({ index: i, ...r })));
  }
  const results = await Promise.all(promises);
  const elapsed = performance.now() - start;

  const allSuccess = results.every((r) => r.success);

  // Write individual results
  for (const r of results) {
    const res = {
      tool: "pagehaul",
      phase: 1,
      edge_case: "E11",
      edge_desc: "concurrent 10-scrape",
      tier,
      index: r.index,
      timing: { wall_ms: r.timing.wall_ms },
      rss: r.rss,
      output: r.output,
      success: r.success,
      exit_code: r.exit_code,
    };
    writeResult("pagehaul", 1, `edge-E11`, `E11-${r.index}`, res);
  }

  // Aggregate result
  const aggResult = {
    tool: "pagehaul",
    phase: 1,
    edge_case: "E11",
    edge_desc: "concurrent 10-scrape",
    tier,
    timing: {
      wall_ms: Math.round(elapsed),
      median_ms: null,
      mad_ms: null,
      min_ms: null,
      max_ms: null,
      individual: results.map((r) => r.timing.wall_ms),
    },
    rss: { before_kb: 0, after_kb: 0, delta_kb: 0, peak_kb: 0 },
    rusage: { ru_maxrss_kb: 0, ru_minflt: 0, ru_majflt: 0 },
    page_faults: { minor: 0, major: 0 },
    output: {
      chars: Math.max(...results.map((r) => r.output?.chars || 0)),
      bytes: 0,
      estimated_tokens: 0,
    },
    success: allSuccess,
    concurrent_results: results.map((r) => ({
      index: r.index,
      success: r.success,
      exit_code: r.exit_code,
      chars: r.output?.chars || 0,
    })),
  };
  writeResult("pagehaul", 1, "edge-E11", "E11-aggregate", aggResult);

  console.log(
    `  E11: all_success=${allSuccess}, wall=${Math.round(elapsed)}ms, ` +
      `successes=${results.filter((r) => r.success).length}/10`,
  );
}

// ─── Scoring phase ───────────────────────────────────────────────────────────────

async function runScoring() {
  if (!enableScoring && !generateGolden) {
    return;
  }

  console.log("\n=== Content Recall Scoring ===\n");

  // Scoring is now done inline during runStandardMatrix
  // This function is kept for backward compatibility
  console.log(
    "  Scoring is performed during the standard matrix run. Results shown above.",
  );
  console.log(
    "  Use --generate-golden to create baselines, --scoring to evaluate against them.",
  );
}

// ─── Main ────────────────────────────────────────────────────────────────────────

async function main() {
  console.log("pagehaul Phase 1 — HTTP + Browser tiers + edge cases\n");

  await runStandardMatrix();
  await runEdgeCases();
  await runConcurrent();
  await stopMockServer();

  if (enableScoring || generateGolden) {
    await runScoring();
  }

  // Count results
  const { readdirSync } = await import("node:fs");
  const files = readdirSync(RESULTS_DIR).filter((f) =>
    f.startsWith("pagehaul-phase1"),
  );
  console.log(`\nTotal: ${files.length} result files`);

  // Quick validation
  let valid = 0;
  for (const f of files) {
    const data = JSON.parse(readFileSync(resolve(RESULTS_DIR, f), "utf8"));
    if (data.timing?.median_ms !== undefined || data.edge_case) valid++;
  }
  console.log(`Valid: ${valid}/${files.length}`);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
