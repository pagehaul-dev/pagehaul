#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul RAM Benchmark
 *
 * Measures per-tier memory usage (RSS) and timing.
 * Uses process.memoryUsage() for Node.js RSS measurement.
 * Browser tiers use CDP Performance.getMetrics for JSHeapUsedSize.
 *
 * Usage:
 *   node benchmark/bench.mjs                        # Live benchmark (single URL)
 *   node benchmark/bench.mjs --url=<url>            # Custom URL
 *   node benchmark/bench.mjs --urls=urls.json       # URL registry mode (multi-URL)
 *   node benchmark/bench.mjs --category=docs        # Filter URLs by category
 *   node benchmark/bench.mjs --mock                 # Deterministic mock server
 *   node benchmark/bench.mjs --mock --urls=urls.json# Mock + URL registry (skip network)
 *   node benchmark/bench.mjs --check-availability   # Check URL reachability (HEAD requests)
 *   node benchmark/bench.mjs --save-baseline        # Save results as baseline
 *   node benchmark/bench.mjs --check-baseline       # Fail if regression > 20%
 *   node benchmark/bench.mjs --iterations=<n>       # Custom iteration count
 *   node benchmark/bench.mjs --report               # Formatted comparison table
 */

import { readFileSync } from "node:fs";
import { performance } from "perf_hooks";
import { fetchUltraLight, fetchLight } from "../src/lib/fetch.mjs";
import { launchBrowser } from "../src/lib/browser.mjs";
import { selectBrowser } from "../src/lib/detect.mjs";
import { assessContentQuality } from "../src/lib/quality.mjs";
import {
  BenchmarkTracker,
  fuzzySimilarity,
} from "./helpers/benchmark-tracker.mjs";

// ─── CLI Flags ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const flagVal = (name) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];

const USE_MOCK = flag("mock");
const SAVE_BASELINE = flag("save-baseline");
const CHECK_BASELINE = flag("check-baseline");
const SHOW_REPORT = flag("report");
const CHECK_AVAILABILITY = flag("check-availability");
const CATEGORY_FILTER = flagVal("category");
const ITERATIONS = parseInt(flagVal("iterations") || "3", 10);

// HTTP-only tiers — skip in URL registry mode by default
const TIERS_ALL = [
  {
    name: "ultralight",
    fn: fetchUltraLight,
    label: "Tier 0: impit",
    httpOnly: true,
  },
  {
    name: "light",
    fn: fetchLight,
    label: "Tier 1: native fetch",
    httpOnly: true,
  },
  {
    name: "balanced",
    fn: (url, opts) => launchBrowser(url, { ...opts, tier: "balanced" }),
    label: "Tier 2: Playwright",
    httpOnly: false,
  },
  {
    name: "heavy",
    fn: (url, opts) => launchBrowser(url, { ...opts, tier: "heavy" }),
    label: "Tier 3: Playwright+stealth",
    httpOnly: false,
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getRSS() {
  return Math.round(process.memoryUsage().rss / 1024 / 1024);
}

function forceGC() {
  if (globalThis.gc) globalThis.gc();
}

function loadUrlRegistry(path) {
  try {
    const raw = readFileSync(path, "utf8");
    const urls = JSON.parse(raw);
    if (!Array.isArray(urls) || urls.length === 0) {
      throw new Error(
        `URL registry must be a non-empty array, got ${typeof urls}`,
      );
    }
    return urls;
  } catch (err) {
    console.error(`Failed to load URL registry from ${path}: ${err.message}`);
    process.exit(1);
  }
}

// why: strip HTML tags before fuzzy comparison — raw HTML tokens like <title>herman
// never match clean text tokens like herman, producing misleading near-zero scores
function stripHtml(html) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// why: pick tiers appropriate for the mode — URL registry uses HTTP tiers by default
// to keep mock mode fast; browser tiers included when explicitly targeting a single URL
function pickTiers(useRegistry) {
  if (useRegistry) return TIERS_ALL.filter((t) => t.httpOnly);
  return TIERS_ALL;
}

// why: filter registry by category when --category is set
function filterByCategory(registry, category) {
  if (!category) return registry;
  const filtered = registry.filter((e) => e.category === category);
  if (filtered.length === 0) {
    const available = [...new Set(registry.map((e) => e.category))].join(", ");
    console.error(`No URLs in category "${category}". Available: ${available}`);
    process.exit(1);
  }
  return filtered;
}

// why: HEAD request to check URL reachability — used for weekly availability monitoring
async function checkAvailability(registry) {
  const results = [];
  for (const entry of registry) {
    const start = performance.now();
    try {
      const res = await fetch(entry.url, {
        method: "HEAD",
        signal: AbortSignal.timeout(10000),
        redirect: "follow",
      });
      const ms = Math.round(performance.now() - start);
      results.push({ ...entry, status: res.status, ok: res.ok, ms });
      process.stderr.write(
        `  ${res.ok ? "✅" : "⚠️ "} ${entry.description.slice(0, 40)} — ${res.status} (${ms}ms)\n`,
      );
    } catch (err) {
      const ms = Math.round(performance.now() - start);
      results.push({ ...entry, status: 0, ok: false, ms, error: err.message });
      process.stderr.write(
        `  ❌ ${entry.description.slice(0, 40)} — ${err.message} (${ms}ms)\n`,
      );
    }
  }

  const down = results.filter((r) => !r.ok);
  const flaky = results.filter((r) => r.flaky && !r.ok);

  console.log(`# URL Availability Check`);
  console.log(``);
  console.log(`- Total: ${results.length}`);
  console.log(`- Reachable: ${results.filter((r) => r.ok).length}`);
  console.log(`- Down: ${down.length}`);
  if (flaky.length > 0) console.log(`- Flaky (expected): ${flaky.length}`);
  console.log(`- Date: ${new Date().toISOString()}`);
  console.log(``);

  if (down.length > 0) {
    console.log(`## Unreachable URLs`);
    console.log(``);
    console.log(`| URL | Category | Status | Time | Error |`);
    console.log(`|-----|----------|--------|------|-------|`);
    for (const r of down) {
      const cat = r.category || "uncategorized";
      console.log(
        `| ${r.description.slice(0, 30)} | ${cat} | ${r.status} | ${r.ms}ms | ${(r.error || "").slice(0, 40)} |`,
      );
    }
  }

  console.log(``);
  console.log(`---`);
  console.log(
    `*Generated by pagehaul benchmark/bench.mjs --check-availability*`,
  );

  // fail if non-flaky URLs are down (flaky URLs are expected to fail intermittently)
  const criticalDown = down.filter((r) => !r.flaky);
  if (criticalDown.length > 0) {
    console.error(`\n❌ ${criticalDown.length} non-flaky URLs unreachable`);
    process.exitCode = 1;
  }
}

async function benchTier(tier, url, tracker) {
  // ponytail: skip browser tiers when no Chromium/Firefox detected
  if (!tier.httpOnly && !selectBrowser()) {
    process.stderr.write(`  ${tier.name}: skipped — no browser detected\n`);
    return {
      tier: tier.label,
      name: tier.name,
      rssBefore: getRSS(),
      rssAfter: getRSS(),
      rssDelta: 0,
      avgTime: 0,
      minTime: 0,
      maxTime: 0,
      p95Time: 0,
      iterations: 0,
      contentScore: "N/A",
      qualityPassed: "N/A",
      htmlLength: 0,
      error: "skipped: no browser detected",
      output: "",
    };
  }
  const rssBefore = getRSS();
  let lastHtml = "";
  let lastQuality = null;

  for (let i = 0; i < ITERATIONS; i++) {
    forceGC();
    const start = performance.now();
    try {
      lastHtml = await tier.fn(url, { timeout: 15000 });
      const timeMs = performance.now() - start;
      const rssAfter = getRSS();
      const qualityScore = assessContentQuality(lastHtml)?.contentScore ?? null;
      tracker.record(tier.name, {
        timeMs,
        memoryDeltaMB: rssAfter - rssBefore,
        qualityScore,
      });
    } catch (err) {
      const timeMs = performance.now() - start;
      const rssAfter = getRSS();
      tracker.record(tier.name, {
        timeMs,
        memoryDeltaMB: rssAfter - rssBefore,
        qualityScore: null,
      });
      lastHtml = `ERROR: ${err.message}`;
    }
  }

  forceGC();
  if (lastHtml && !lastHtml.startsWith("ERROR:")) {
    lastQuality = assessContentQuality(lastHtml);
  }

  const s = tracker.stats(tier.name);
  // ponytail: browser tier completing < 100ms means launch failed — don't record as success
  const suspiciouslyFast =
    !tier.httpOnly && s?.time.avg > 0 && s.time.avg < 100;
  const hasError = lastHtml?.startsWith("ERROR:");
  return {
    tier: tier.label,
    name: tier.name,
    rssBefore,
    rssAfter: rssBefore + (s?.memory.avg ?? 0),
    rssDelta: s?.memory.avg ?? 0,
    avgTime: suspiciouslyFast ? 0 : (s?.time.avg ?? 0),
    minTime: suspiciouslyFast ? 0 : (s?.time.min ?? 0),
    maxTime: suspiciouslyFast ? 0 : (s?.time.max ?? 0),
    p95Time: suspiciouslyFast ? 0 : (s?.time.p95 ?? 0),
    iterations: suspiciouslyFast ? 0 : (s?.iterations ?? ITERATIONS),
    contentScore: lastQuality?.contentScore ?? "N/A",
    qualityPassed: lastQuality?.qualityPassed ?? "N/A",
    htmlLength: lastHtml?.length ?? 0,
    error: hasError
      ? lastHtml
      : suspiciouslyFast
        ? "FAILED: browser tier completed in <100ms — launch likely failed"
        : null,
    output: lastHtml,
  };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const testUrl = flagVal("url") || "https://httpbin.org/html";
  let mockServer = null;
  let urlRegistry = null;

  const registryPath = flagVal("urls");
  if (registryPath) {
    urlRegistry = loadUrlRegistry(registryPath);
    urlRegistry = filterByCategory(urlRegistry, CATEGORY_FILTER);
    process.stderr.write(
      `[registry] loaded ${urlRegistry.length} URLs from ${registryPath}${CATEGORY_FILTER ? ` (category: ${CATEGORY_FILTER})` : ""}\n`,
    );
  }

  // availability check is a standalone mode — runs and exits
  if (CHECK_AVAILABILITY) {
    const availRegistry = urlRegistry || loadUrlRegistry("benchmark/urls.json");
    await checkAvailability(availRegistry);
    if (mockServer) await mockServer.close();
    return;
  }

  if (USE_MOCK) {
    const { createMockServer } =
      await import("../src/tests/helpers/mock-server.mjs");
    mockServer = await createMockServer();
    process.stderr.write(`[mock] Server started at ${mockServer.url}\n`);
  }

  const tiers = pickTiers(!!urlRegistry);
  const tracker = new BenchmarkTracker({ iterations: ITERATIONS });

  console.log(`# pagehaul RAM Benchmark`);
  console.log(``);
  if (urlRegistry) {
    console.log(`- Mode: URL registry (${urlRegistry.length} URLs)`);
  } else {
    console.log(`- URL: ${USE_MOCK ? "(mock server)" : testUrl}`);
  }
  console.log(`- Tiers: ${tiers.map((t) => t.name).join(", ")}`);
  console.log(`- Iterations: ${ITERATIONS}`);
  console.log(`- Node: ${process.version}`);
  console.log(`- Date: ${new Date().toISOString()}`);
  console.log(``);

  if (urlRegistry) {
    // ─── URL Registry Mode ──────────────────────────────────────────────────
    // why: HTTP-only tiers + fuzzy matching against expectedContent
    const allResults = [];

    for (const entry of urlRegistry) {
      const url = USE_MOCK ? `${mockServer.url}/html` : entry.url;
      process.stderr.write(
        `[${entry.description}] bench ${tiers.length} tiers...\n`,
      );

      for (const tier of tiers) {
        const result = await benchTier(tier, url, tracker);
        // why: fuzzy match only when we have expected content and output is not an error
        // stripHtml: raw HTML tokens like <title>herman never match clean text tokens
        const fuzzy =
          entry.expectedContent && result.output && !result.error
            ? fuzzySimilarity(stripHtml(result.output), entry.expectedContent)
            : null;
        allResults.push({
          ...result,
          url: entry.url,
          description: entry.description,
          fuzzy,
        });
        process.stderr.write(
          `  ${tier.name}: ${result.avgTime}ms, fuzzy=${fuzzy !== null ? fuzzy.toFixed(2) : "N/A"}\n`,
        );
      }
    }

    // Output results table
    console.log(`## Results`);
    console.log(``);
    console.log(`| URL | Tier | Time | RSS Δ | Fuzzy Score | Quality |`);
    console.log(`|-----|------|------|-------|-------------|---------|`);

    for (const r of allResults) {
      const delta = r.rssDelta >= 0 ? `+${r.rssDelta}` : `${r.rssDelta}`;
      const fuzzy = r.fuzzy !== null ? r.fuzzy.toFixed(2) : "N/A";
      console.log(
        `| ${r.description.slice(0, 30)} | ${r.name} | ${r.avgTime}ms | ${delta}MB | ${fuzzy} | ${r.qualityPassed} |`,
      );
    }

    if (SHOW_REPORT) {
      console.log(``);
      console.log(`## Tier Summary`);
      console.log(``);
      console.log(`| Tier | Avg Time | RSS Δ | Avg Fuzzy | Total URLs |`);
      console.log(`|------|----------|-------|-----------|------------|`);

      for (const tier of tiers) {
        const tierResults = allResults.filter(
          (r) => r.name === tier.name && !r.error,
        );
        if (tierResults.length === 0) continue;
        const avgTime = Math.round(
          tierResults.reduce((s, r) => s + r.avgTime, 0) / tierResults.length,
        );
        const avgDelta =
          Math.round(
            (tierResults.reduce((s, r) => s + r.rssDelta, 0) /
              tierResults.length) *
              100,
          ) / 100;
        const fuzzyScores = tierResults
          .filter((r) => r.fuzzy !== null)
          .map((r) => r.fuzzy);
        const avgFuzzy =
          fuzzyScores.length > 0
            ? (
                fuzzyScores.reduce((s, v) => s + v, 0) / fuzzyScores.length
              ).toFixed(2)
            : "N/A";
        console.log(
          `| ${tier.label} | ${avgTime}ms | ${avgDelta}MB | ${avgFuzzy} | ${tierResults.length} |`,
        );
      }
    }
  } else {
    // ─── Single URL Mode ────────────────────────────────────────────────────
    const mockUrl = USE_MOCK ? `${mockServer.url}/html` : testUrl;
    const results = [];

    for (const tier of tiers) {
      process.stderr.write(`Benchmarking ${tier.name}...`);
      const result = await benchTier(tier, mockUrl, tracker);
      results.push(result);
      process.stderr.write(
        ` done (${result.avgTime}ms, ${result.rssDelta}MB delta)\n`,
      );
    }

    // Output markdown table
    console.log(`## Results`);
    console.log(``);
    console.log(
      `| Tier | RSS Before | RSS After | RSS Delta | Avg Time | Min/Max | P95 | Content Score | Quality |`,
    );
    console.log(
      `|------|-----------|-----------|-----------|----------|---------|-----|---------------|---------|`,
    );

    for (const r of results) {
      const delta = r.rssDelta >= 0 ? `+${r.rssDelta}` : `${r.rssDelta}`;
      console.log(
        `| ${r.tier} | ${r.rssBefore}MB | ${Math.round(r.rssAfter)}MB | ${delta}MB | ${r.avgTime}ms | ${r.minTime}-${r.maxTime}ms | ${r.p95Time}ms | ${r.contentScore} | ${r.qualityPassed} |`,
      );
    }

    console.log(``);
    console.log(`## Details`);
    console.log(``);

    for (const r of results) {
      console.log(`### ${r.tier}`);
      console.log(``);
      if (r.error) {
        console.log(`- **Error:** ${r.error}`);
      } else {
        console.log(`- HTML length: ${r.htmlLength} chars`);
        console.log(`- Iterations: ${r.iterations}`);
      }
      console.log(``);
    }
  }

  // Baseline comparison
  if (CHECK_BASELINE) {
    const { hasBaseline, regressions } = tracker.compareBaseline();
    if (!hasBaseline) {
      console.log(`\n⚠️  No baseline found — run with --save-baseline first\n`);
    } else if (regressions.length > 0) {
      console.log(`\n❌ REGRESSIONS DETECTED:\n`);
      for (const r of regressions) {
        console.log(
          `  ${r.tier} ${r.metric}: ${r.current} vs baseline ${r.baseline} (+${r.regressionPct}%)`,
        );
      }
      process.exitCode = 1;
    } else {
      console.log(`\n✅ No regressions vs baseline\n`);
    }
  }

  // Save baseline
  if (SAVE_BASELINE) {
    tracker.saveBaseline();
    console.log(`\n💾 Baseline saved to benchmark/.baselines.json\n`);
  }

  // Cleanup
  if (mockServer) await mockServer.close();

  console.log(`---`);
  console.log(`*Generated by pagehaul benchmark/bench.mjs*`);
}

main().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exit(1);
});
