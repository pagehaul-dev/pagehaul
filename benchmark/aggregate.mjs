#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Aggregation + Feature Matrix for pagehaul vs Competitor C audit.
 *
 * Reads all result JSONs from benchmark/results/, merges into unified
 * comparison tables, and writes benchmark/results/aggregate.json + CSV exports.
 *
 * Usage: node benchmark/aggregate.mjs
 *        node benchmark/aggregate.mjs --csv
 *        node benchmark/aggregate.mjs --gap-matrix
 *        node benchmark/aggregate.mjs --node-dir=<dir>   (repeatable; extra result roots)
 */

import {
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  realpathSync,
} from "node:fs";
import { resolve, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = resolve(__dirname, "results");
const BENCHMARK_DIR = resolve(__dirname);
const BASELINE_HISTORY_PATH = resolve(__dirname, ".baselines.history.json");
const BENCHMARK_DIR_REAL = realpathSync(BENCHMARK_DIR);

// RESULTS_DIR (benchmark/results/) is gitignored build output — a fresh checkout
// (CI) does not have it. writeFileSync never creates parent directories, so create
// it here so every invocation is self-contained instead of depending on a leftover
// dir from a prior run.
mkdirSync(RESULTS_DIR, { recursive: true });

// Keys that must never be used to index a plain object. A result file's `tool`,
// `tier` and `network_type` are DATA read from JSON on disk (loadResults parses
// every *.json in the results dir), and a plain `{}` accumulator treats these
// three specially: `obj["__proto__"]` does not create an own property, it
// RESOLVES to Object.prototype, so the usual `if (!obj[k]) obj[k] = …` guard is
// always truthy and the following `obj[k][sub] = x` writes onto the global
// prototype. Verified: a result file with tool "__proto__" and network_type
// "live" leaves Object.prototype.live set for the whole process.
//
// Rejecting the keys outright matches the house rule already used for
// untrusted field names in extract.mjs:324. Fail-closed beats a null-prototype
// object here — these keys can only ever be malicious, and silently bucketing
// them under an "undefined"-ish name would hide the tampering.
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const isSafeKey = (key) => !FORBIDDEN_KEYS.has(key);

const CLI_ARGS = process.argv.slice(2);
const EXPORT_CSV = CLI_ARGS.includes("--csv") || CLI_ARGS.includes("--all");
const EXPORT_GAP_MATRIX =
  CLI_ARGS.includes("--gap-matrix") || CLI_ARGS.includes("--all");
// Accept BOTH `--node-dir <p>` and `--node-dir=<p>`.
//
// The old filter matched only the `=` form. CI (benchmark.yml:120) passes the
// SPACE form, so NODE_DIRS came back empty and loadResults() silently fell back
// to the local results dir — the aggregate then reported success over zero
// downloaded node directories. Fixing the fabricated action SHA alone would have
// turned a red job into a green one that measures nothing.
//
// Why the guard below is intent-vs-parsed and NOT a `>= 2` minimum: a single
// `--node-dir` is a supported, documented invocation — `node aggregate.mjs` with
// no arguments aggregates benchmark/results (BENCHMARK-REPORT.md, reproduction section), and four
// existing cases in tests/distributed-benchmark.test.mjs pass one `--node-dir`
// (the parent holding the node subdirs). Requiring >= 2 would break all of them.
// The hazard the guard must close is narrower and specific: flags the caller
// passed that the parser did not understand, which is what turns "aggregate
// nothing" into "aggregate successfully". Comparing parsed count against the
// count of `--node-dir` tokens actually present catches both the original
// zero-parse case and a trailing `--node-dir` with no value.
function collectNodeDirs(argv) {
  const dirs = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--node-dir=")) {
      dirs.push(a.slice("--node-dir=".length));
    } else if (a === "--node-dir" && argv[i + 1]) {
      dirs.push(argv[++i]);
    }
  }
  return dirs;
}

const NODE_DIRS = collectNodeDirs(CLI_ARGS);
const NODE_DIR_FLAGS = CLI_ARGS.filter(
  (a) => a === "--node-dir" || a.startsWith("--node-dir="),
).length;
// A green run over zero directories is worse than a red one — fail closed.
if (NODE_DIR_FLAGS > 0 && NODE_DIRS.length !== NODE_DIR_FLAGS) {
  throw new Error(
    `--node-dir: parsed ${NODE_DIRS.length} of ${NODE_DIR_FLAGS} flag(s). ` +
      `Every --node-dir needs a directory (--node-dir <p> or --node-dir=<p>); ` +
      `refusing to aggregate over zero directories.`,
  );
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function median(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function ci95(arr) {
  // 95% CI using t-distribution approximation for small n
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const std = Math.sqrt(
    arr.reduce((sum, x) => sum + (x - m) ** 2, 0) / (arr.length - 1),
  );
  const t = arr.length < 10 ? 2.57 : 1.96; // t-critical for 95% CI
  return (t * std) / Math.sqrt(arr.length);
}

function collectJsonFiles(dir) {
  // Recursively collect .json files under `dir`. CI's download-artifact nests
  // each artifact's files under its name subdir, so result JSONs live at
  // benchmark/results-raw/<artifact>/benchmark/results/*.json rather than directly
  // in the --node-dir. A non-recursive readdirSync would find zero files there,
  // producing a green aggregate over nothing. Fail-closed: skip unreadable dirs.
  const collected = [];
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        collected.push(...collectJsonFiles(fullPath));
      } else if (
        entry.name.endsWith(".json") &&
        entry.name !== "aggregate.json"
      ) {
        collected.push(fullPath);
      }
    }
  } catch {
    // skip directories that can't be read
  }
  return collected;
}

function loadResults(nodeDirs = NODE_DIRS) {
  // If nodeDirs specified (from matrix), load from each; otherwise fall back to RESULTS_DIR
  const dirs = nodeDirs.length > 0 ? nodeDirs : [RESULTS_DIR];
  const results = [];

  for (const dir of dirs) {
    const absDir = resolve(__dirname, dir);
    const absDirReal = realpathSync(absDir);
    // Path traversal defense: ensure resolved path stays within BENCHMARK_DIR
    if (
      absDirReal !== BENCHMARK_DIR_REAL &&
      !absDirReal.startsWith(BENCHMARK_DIR_REAL + sep)
    ) {
      console.error(`Skipping directory outside benchmark dir: ${dir}`);
      continue;
    }

    const files = collectJsonFiles(absDir);
    for (const filePath of files) {
      try {
        const data = JSON.parse(readFileSync(filePath, "utf8"));
        // Reject prototype-polluting key names HERE, at the single point every
        // result object enters the program. Six downstream aggregators bucket
        // by these fields into plain `{}` accumulators (crossNodeStats :221,
        // entry.tools :280, byTool :327, profiles :440, analysis :469), and on a
        // plain object "__proto__" resolves to Object.prototype rather than
        // creating an own key — so the `if (!obj[k]) obj[k] = …` guard never
        // fires and the assignment lands on the global prototype. Guarding at
        // load is the whole fix: no aggregator can be reached with a hostile
        // key, so there is no sibling left to patch.
        if (
          !isSafeKey(data.tool) ||
          !isSafeKey(data.tier) ||
          !isSafeKey(data.mode) ||
          !isSafeKey(data.network_type)
        ) {
          console.error(
            `Skipping ${filePath}: prototype-polluting key name in tool/tier/mode/network_type`,
          );
          continue;
        }
        data._filename = filePath;
        data._nodeDir = dir; // Track which node directory this came from
        results.push(data);
      } catch {
        // skip malformed
      }
    }
  }
  return results;
}

// ─── Cross-Node Statistics ──────────────────────────────────────────────────

function computeCrossNodeStats(results) {
  // Filter to phase 1 standard (non-edge-case) results
  const phase1 = results.filter((r) => r.phase === 1 && !r.edge_case);

  // Group by tool + url_index + tier, then by node directory
  const grouped = {};
  for (const r of phase1) {
    // Extract node index from _nodeDir (e.g., "results-http-node1" -> 1)
    const nodeMatch = r._nodeDir?.match(/node(\d+)/);
    const nodeIdx = nodeMatch ? parseInt(nodeMatch[1], 10) : 0;

    const key = `${r.tool}|${r.url_index}|${r.tier || r.mode || "unknown"}`;
    if (!grouped[key]) grouped[key] = {};
    if (!grouped[key][nodeIdx]) grouped[key][nodeIdx] = [];
    grouped[key][nodeIdx].push(r);
  }

  const crossNodeStats = {};

  for (const [key, nodeData] of Object.entries(grouped)) {
    const [tool, urlIdx, tier] = key.split("|");

    // Get per-node medians (only successful runs with valid data)
    const perNodeMedians = {};
    for (const [nodeIdx, runs] of Object.entries(nodeData)) {
      const latest =
        runs.find((r) => r.timing?.median_ms && (r.output?.chars || 0) > 0) ||
        runs[runs.length - 1];
      if (
        latest &&
        latest.timing?.median_ms &&
        (latest.output?.chars || 0) > 0
      ) {
        perNodeMedians[nodeIdx] = latest.timing.median_ms;
      }
    }

    const nodeIndices = Object.keys(perNodeMedians)
      .map(Number)
      .sort((a, b) => a - b);
    const medians = nodeIndices.map((idx) => perNodeMedians[idx]);

    if (medians.length >= 2) {
      const crossNodeMedian = median(medians);
      const crossNodeMean = mean(medians);
      const crossNodeCI = ci95(medians);
      const crossNodeCV =
        crossNodeMean > 0
          ? Math.sqrt(
              medians.reduce((sum, x) => sum + (x - crossNodeMean) ** 2, 0) /
                medians.length,
            ) / crossNodeMean
          : 0;

      // Outlier detection: median > 2*MAD from cross-node median
      const med = crossNodeMedian;
      const devs = medians.map((x) => Math.abs(x - med));
      const madVal = median(devs);
      const threshold = med + 2 * madVal;
      const outlierNodes = nodeIndices.filter(
        (idx, i) => medians[i] > threshold,
      );

      if (!crossNodeStats[tool]) crossNodeStats[tool] = {};
      if (!crossNodeStats[tool][tier]) crossNodeStats[tool][tier] = {};

      crossNodeStats[tool][tier][`url_${urlIdx}`] = {
        nodes: nodeIndices.length,
        median_ms: medians,
        crossNodeMedian: Math.round(crossNodeMedian),
        crossNodeMean: Math.round(crossNodeMean),
        crossNodeCI95: Math.round(crossNodeCI),
        crossNodeCV: Math.round(crossNodeCV * 1000) / 1000,
        outlierNodes,
      };
    } else if (medians.length === 1) {
      // Single node - still record but no cross-node stats
      if (!crossNodeStats[tool]) crossNodeStats[tool] = {};
      if (!crossNodeStats[tool][tier]) crossNodeStats[tool][tier] = {};

      crossNodeStats[tool][tier][`url_${urlIdx}`] = {
        nodes: 1,
        median_ms: medians,
        crossNodeMedian: medians[0],
        crossNodeMean: medians[0],
        crossNodeCI95: 0,
        crossNodeCV: 0,
        outlierNodes: [],
      };
    }
  }

  return crossNodeStats;
}

// ─── Phase 1: Standard URL matrix ─────────────────────────────────────────

function aggregatePhase1(results) {
  const phase1 = results.filter((r) => r.phase === 1 && !r.edge_case);

  // Group by tool + url_index + tier/mode
  const grouped = {};
  for (const r of phase1) {
    const key = `${r.tool}|${r.url_index}|${r.tier || r.mode || "unknown"}`;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(r);
  }

  // Build comparison: for each URL, compare pagehaul tiers vs Competitor C Fetcher
  const urls = new Map(); // url_index → { url, network_type, tools: { tool: { tier: stats } } }
  for (const [key, runs] of Object.entries(grouped)) {
    const [tool, urlIdx, tier] = key.split("|");
    if (!urls.has(urlIdx)) {
      urls.set(urlIdx, {
        url_index: parseInt(urlIdx),
        url: runs[0]?.url,
        network_type: runs[0]?.network_type || "live",
        content_recall: runs[0]?.content_recall || null,
        tools: {},
      });
    }
    const entry = urls.get(urlIdx);
    if (!entry.tools[tool]) entry.tools[tool] = {};

    // Take latest run with valid data (timing + chars > 0) — don't rely solely
    // on `success` flag which can be false when stderr has warnings but data is valid.
    // Also skip runs where chars=0 (mock server unreachable on wrong port).
    const latest =
      runs.find((r) => r.timing?.median_ms && (r.output?.chars || 0) > 0) ||
      runs[runs.length - 1];
    if (
      !latest ||
      !latest.timing?.median_ms ||
      (latest.output?.chars || 0) === 0
    ) {
      entry.tools[tool][tier] = {
        success: false,
        runs: runs.length,
        note: "no valid data",
      };
      continue;
    }

    entry.tools[tool][tier] = {
      success: true,
      wall_ms: latest.timing?.wall_ms || latest.timing?.median_ms,
      median_ms: latest.timing?.median_ms,
      mad_ms: latest.timing?.mad_ms,
      chars: latest.output?.chars,
      bytes: latest.output?.bytes,
      tokens_est: latest.output?.estimated_tokens,
      peak_rss_kb: latest.rss?.peak_kb,
      ru_maxrss_kb: latest.rusage?.ru_maxrss_kb,
      exit_code: latest.exit_code,
      retries: latest.retries,
      mode: latest.mode,
    };
  }

  return [...urls.values()].sort((a, b) => a.url_index - b.url_index);
}

// ─── Phase 1: Edge cases ──────────────────────────────────────────────────

function aggregateEdgeCases(results) {
  const edges = results.filter((r) => r.edge_case);

  const byTool = {};
  for (const r of edges) {
    if (!byTool[r.tool]) byTool[r.tool] = [];
    byTool[r.tool].push(r);
  }

  const comparison = [];
  const allIds = new Set(edges.map((r) => r.edge_case));

  for (const id of [...allIds].sort()) {
    const entry = { edge_case: id, tools: {} };
    for (const tool of Object.keys(byTool)) {
      // Pick latest successful run; fall back to latest if all failed
      const matches = byTool[tool].filter((r) => r.edge_case === id);
      const match =
        matches.find((r) => r.success) || matches[matches.length - 1];
      if (match) {
        // Add SSRF interpretation note for E5-E7 (connection refused ≠ blocked)
        let ssrfNote = null;
        if (["E5", "E6", "E7"].includes(id) && !match.success) {
          ssrfNote =
            "connection_refused_or_timeout — no SSRF protection evidence (no server listening)";
        }
        entry.tools[tool] = {
          success: match.success,
          exit_code: match.exit_code,
          wall_ms: match.timing?.wall_ms || match.timing?.median_ms,
          chars: match.output?.chars,
          error: match.output?.preview?.slice(0, 200) || null,
          individual: match.concurrent_results || null,
          edge_desc: match.edge_desc,
          ssrf_note: ssrfNote,
        };
      }
    }
    comparison.push(entry);
  }

  return comparison;
}

// ─── Phase 2: Crawl ───────────────────────────────────────────────────────

function aggregateCrawl(results) {
  const crawl = results.filter((r) => r.phase === 2);

  return crawl.map((r) => ({
    tool: r.tool,
    test: r.test,
    description: r.description,
    wall_ms: r.timing?.wall_ms || r.timing?.median_ms,
    chars: r.output?.chars,
    bytes: r.output?.bytes,
    tokens_est: r.output?.estimated_tokens,
    pages_crawled: r.pages_crawled || r.output_pages || null,
    total_html_bytes: r.total_html_bytes || null,
    errors: r.errors || null,
    max_depth: r.max_depth_reached || null,
    sample_urls: r.sample_urls?.slice(0, 3) || null,
    success: r.success,
  }));
}

// ─── Phase 3: Formats ─────────────────────────────────────────────────────

function aggregateFormats(results) {
  const formats = results.filter((r) => r.phase === 3);

  // Group by tool + format
  const byFormat = {};
  for (const r of formats) {
    const key = `${r.tool}|${r.format}`;
    if (!byFormat[key]) byFormat[key] = [];
    byFormat[key].push(r);
  }

  const comparison = [];
  for (const [key, runs] of Object.entries(byFormat)) {
    const [tool, format] = key.split("|");
    const successful = runs.filter((r) => r.success);
    if (!successful.length) continue;

    const chars = successful.map((r) => r.output?.chars || 0);
    const timings = successful.map((r) => r.timing?.median_ms || 0);

    comparison.push({
      tool,
      format,
      samples: successful.length,
      chars_median: Math.round(median(chars)),
      chars_mean: Math.round(mean(chars)),
      wall_ms_median: Math.round(median(timings)),
      wall_ms_mean: Math.round(mean(timings)),
    });
  }

  return comparison.sort(
    (a, b) => a.tool.localeCompare(b.tool) || a.format.localeCompare(b.format),
  );
}

// ─── Timing profiles ──────────────────────────────────────────────────────

function timingProfiles(phase1) {
  // `tool` is a field in a result JSON file, not a code-level enum, so the key
  // set cannot be hardcoded — an unknown tool made `profiles[tool]` undefined
  // and the indexing below threw. Seed on demand instead.
  const profiles = {};

  for (const r of phase1) {
    if (r.phase !== 1 || r.edge_case) continue;
    if (!r.success || !r.timing?.median_ms) continue;

    const tool = r.tool;
    const net = r.network_type || "live";
    profiles[tool] ??= {};
    if (!profiles[tool][net]) profiles[tool][net] = [];
    profiles[tool][net].push(r.timing.median_ms);
  }

  const summary = {};
  for (const [tool, nets] of Object.entries(profiles)) {
    summary[tool] = {};
    for (const [net, ms] of Object.entries(nets)) {
      summary[tool][net] = {
        count: ms.length,
        median_ms: Math.round(median(ms)),
        mean_ms: Math.round(mean(ms)),
        min_ms: Math.round(Math.min(...ms)),
        max_ms: Math.round(Math.max(...ms)),
      };
    }
  }
  return summary;
}

// ─── Token analysis ───────────────────────────────────────────────────────

function tokenAnalysis(phase1) {
  const analysis = {};

  for (const r of phase1) {
    if (r.phase !== 1 || r.edge_case || !r.success) continue;
    const tool = r.tool;
    if (!analysis[tool]) analysis[tool] = { tokens: [], chars: [], bytes: [] };

    if (r.output?.estimated_tokens)
      analysis[tool].tokens.push(r.output.estimated_tokens);
    if (r.output?.chars) analysis[tool].chars.push(r.output.chars);
    if (r.output?.bytes) analysis[tool].bytes.push(r.output.bytes);
  }

  const result = {};
  for (const [tool, data] of Object.entries(analysis)) {
    result[tool] = {
      tokens: {
        median: Math.round(median(data.tokens)),
        mean: Math.round(mean(data.tokens)),
        count: data.tokens.length,
      },
      chars: {
        median: Math.round(median(data.chars)),
        mean: Math.round(mean(data.chars)),
        count: data.chars.length,
      },
      bytes: {
        median: Math.round(median(data.bytes)),
        mean: Math.round(mean(data.bytes)),
        count: data.bytes.length,
      },
    };
  }

  return result;
}

// ─── Resource comparison ──────────────────────────────────────────────────

function resourceComparison(results) {
  const tools = ["pagehaul", "firecrawl", "crawl4ai", "crawlee", "scrapy"];
  const profile = (arr) => {
    if (!arr.length) return { count: 0, note: "no successful runs" };
    const rss = arr
      .map((r) => r.tree_peak_kb || r.rusage?.ru_maxrss_kb || 0)
      .filter((v) => v > 0);
    if (!rss.length)
      return {
        count: arr.length,
        note: "ru_maxrss/tree_peak returns 0 on WSL2",
      };
    return {
      count: arr.length,
      tree_peak_kb_median: Math.round(median(rss)),
      tree_peak_kb_mean: Math.round(mean(rss)),
    };
  };
  const result = {};
  for (const tool of tools) {
    result[tool] = profile(results.filter((r) => r.tool === tool && r.ok));
  }
  return result;
}

// ─── Feature matrix (≥30 rows) ────────────────────────────────────────────

function featureMatrix() {
  // Derived from code audit + Phase 1-4 evidence
  return [
    {
      feature: "Language",
      pagehaul: "Node.js (ESM)",
      competitor: "Python",
      category: "core",
    },
    {
      feature: "License",
      pagehaul: "MIT",
      competitor: "BSD-3-Clause",
      category: "core",
    },
    {
      feature: "Total npm/pip deps",
      pagehaul: "8 runtime",
      competitor: "~15+ (curl_cffi, parsel, fastselect, etc.)",
      category: "core",
    },
    {
      feature: "Minimum RAM",
      pagehaul: "~70-120MB idle",
      competitor: "~50-80MB idle",
      category: "core",
    },
    {
      feature: "Browser tiers",
      pagehaul: "4 tiers (ultralight→light→balanced→heavy)",
      competitor: "1 mode (HTTP only, Fetcher class)",
      category: "tiers",
    },
    {
      feature: "Auto-escalation",
      pagehaul: "Yes (auto tier selects optimal)",
      competitor: "No",
      category: "tiers",
    },
    {
      feature: "HTTP backend",
      pagehaul: "fetch (Node native)",
      competitor: "curl_cffi (impersonation capable)",
      category: "fetch",
    },
    {
      feature: "TLS impersonation",
      pagehaul: "No (standard TLS)",
      competitor: "Yes (curl_cffi BrowserTransport)",
      category: "fetch",
    },
    {
      feature: "Built-in crawl",
      pagehaul: "Yes (BFS + priority scoring)",
      competitor: "No (manual implementation required)",
      category: "crawl",
    },
    {
      feature: "Crawl depth control",
      pagehaul: "Yes (--max-hops)",
      competitor: "N/A (manual)",
      category: "crawl",
    },
    {
      feature: "Domain authority scoring",
      pagehaul: "Yes (scoreUrl: 40% keywords + 30% depth + 30% authority)",
      competitor: "N/A (manual)",
      category: "crawl",
    },
    {
      feature: "SSRF protection",
      pagehaul: "Full (ssrf.mjs: blocks loopback, IPv6, metadata, file URIs)",
      competitor: "None (file:///etc/passwd succeeds)",
      category: "security",
    },
    {
      feature: "URL redaction in logs",
      pagehaul: "Yes (redactUrl for all logged URLs)",
      competitor: "No",
      category: "security",
    },
    {
      feature: "Secret management",
      pagehaul: "Env vars only, never in code/logs",
      competitor: "Env vars (user responsibility)",
      category: "security",
    },
    {
      feature: "CORS / X-Frame protection",
      pagehaul: "cleanHtml (cheerio) on HTML output",
      competitor: "No (raw HTML returned)",
      category: "security",
    },
    {
      feature: "Cookie jar",
      pagehaul: "Yes (toggleable, multi-user isolation)",
      competitor: "No (stateless)",
      category: "fetch",
    },
    {
      feature: "Redirect following",
      pagehaul: "Yes (with SSRF re-validation per hop)",
      competitor: "Yes (curl_cffi default)",
      category: "fetch",
    },
    {
      feature: "Proxy support",
      pagehaul: "Yes (rotator, adaptive strategy)",
      competitor: "Yes (via requests.Session proxy)",
      category: "fetch",
    },
    {
      feature: "Stealth / anti-detection",
      pagehaul: "Yes (canvas, WebGL, AudioContext noise)",
      competitor: "Yes (curl_cffi TLS impersonation)",
      category: "stealth",
    },
    {
      feature: "Ad-block / tracker blocking",
      pagehaul:
        "Yes (optional, user-supplied hosts file via PAGEHAUL_BLOCKLIST_FILE)",
      competitor: "No",
      category: "content",
    },
    {
      feature: "Readability extraction",
      pagehaul: "Yes (worker thread, 10s timeout)",
      competitor: "No (raw HTML or manual parsing)",
      category: "content",
    },
    {
      feature: "Markdown output",
      pagehaul: "Yes (turndown, lazy-loaded)",
      competitor: "Requires competitor[rag] extra (markdownify)",
      category: "output",
    },
    {
      feature: "Citation output",
      pagehaul: "Yes (deduped references footer)",
      competitor: "No",
      category: "output",
    },
    {
      feature: "JSON structured output",
      pagehaul: "Yes (--format=json)",
      competitor: "Yes (r.as_dict or manual)",
      category: "output",
    },
    {
      feature: "HTML output",
      pagehaul: "Yes (--format=html, cleanHtml sanitized)",
      competitor: "Yes (r.html_content)",
      category: "output",
    },
    {
      feature: "Text output",
      pagehaul: "Yes (--format=text)",
      competitor: "Yes (r.get_all_text())",
      category: "output",
    },
    {
      feature: "CLI interface",
      pagehaul: "Yes (scrape.mjs + CLI wrapper)",
      competitor: "No (library only, Python API)",
      category: "interface",
    },
    {
      feature: "MCP server",
      pagehaul: "Yes (JSON-RPC 2.0 over stdio)",
      competitor: "No",
      category: "interface",
    },
    {
      feature: "HTTP server mode",
      pagehaul: "Yes (serve.mjs, default 127.0.0.1)",
      competitor: "No",
      category: "interface",
    },
    {
      feature: "Config file",
      pagehaul: "Yes (scrape.config.json > ~/.scrape/config.json > defaults)",
      competitor: "No (code-only configuration)",
      category: "interface",
    },
    {
      feature: "Format validation before fetch",
      pagehaul: "Yes (fail-fast on invalid format/tier)",
      competitor: "N/A",
      category: "robustness",
    },
    {
      feature: "Memory budget enforcement",
      pagehaul: "Yes (2.7GB limit, canAdmitBrowser hysteresis)",
      competitor: "No",
      category: "robustness",
    },
    {
      feature: "Worker thread isolation",
      pagehaul: "Yes (readability in worker, 10s timeout)",
      competitor: "No",
      category: "robustness",
    },
    {
      feature: "Session management",
      pagehaul: "Yes (TTL sweep, LRU eviction, error scoring)",
      competitor: "No",
      category: "robustness",
    },
    {
      feature: "Circuit breaker",
      pagehaul: "Yes (engine tier fallback)",
      competitor: "No",
      category: "robustness",
    },
    {
      feature: "Content size limits",
      pagehaul: "Yes (MAX_BODY_SIZE constant)",
      competitor: "No (loads everything)",
      category: "robustness",
    },
    {
      feature: "Concurrent scraping",
      pagehaul: "Yes (semaphore-based)",
      competitor: "Yes (manual threading/multiprocessing)",
      category: "concurrency",
    },
    {
      feature: "Warm browser pool",
      pagehaul: "Yes (reuse Chromium instances)",
      competitor: "N/A",
      category: "concurrency",
    },
    {
      feature: "XHR capture",
      pagehaul: "Yes (xhr-capture.mjs, 50-response cap)",
      competitor: "No",
      category: "content",
    },
    {
      feature: "Content pruning",
      pagehaul: "Yes (nav/footer/aside stripping + fallback)",
      competitor: "No",
      category: "content",
    },
    {
      feature: "Edge case: empty body",
      pagehaul: "Handled (Phase 1 E1)",
      competitor: "Handled (Phase 1 E1)",
      category: "edge_cases",
    },
    {
      feature: "Edge case: SSRF file URI",
      pagehaul: "BLOCKED (Phase 1 E8)",
      competitor: "ALLOWED (Phase 1 E8 — no protection)",
      category: "edge_cases",
    },
    {
      feature: "Edge case: redirect chain",
      pagehaul: "Followed (Phase 1 E4)",
      competitor: "Followed (Phase 1 E4)",
      category: "edge_cases",
    },
    {
      feature: "Edge case: large response >50MB",
      pagehaul: "Handled (Phase 1 E2)",
      competitor: "Handled (Phase 1 E2)",
      category: "edge_cases",
    },
  ];
}

// ─── Table A: Best-config speed / RSS / tokens per tool ────────────────────

function tableA(results) {
  const tools = ["pagehaul", "firecrawl", "crawl4ai", "crawlee", "scrapy"];
  return tools.map((tool) => {
    // Filter on `ok` (driver's scrape-success), NOT `success` (tree-rss's process-exit,
    // which is always true since drivers catch errors and exit 0).
    const runs = results.filter((r) => r.tool === tool && r.ok);
    if (!runs.length) return { tool, error: "no successful runs" };
    const med = (arr) => {
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)] || 0;
    };
    const rssVals = runs
      .map((r) => r.tree_peak_kb || r.rusage?.ru_maxrss_kb || 0)
      .filter((v) => v > 0);
    // tokens_est: driver doesn't emit it; derive from content bytes (body_len),
    // NOT output_bytes (which is the size of the driver's JSON stdout, ~200B).
    return {
      tool,
      runs: runs.length,
      wall_ms_median: med(runs.map((r) => r.wall_ms || 0)),
      tree_peak_kb: rssVals.length ? med(rssVals) : 0,
      parent_peak_kb: med(runs.map((r) => r.parent_peak_kb || 0)),
      body_len: med(runs.map((r) => r.body_len || 0)),
      text_len: med(runs.map((r) => r.text_len || 0)),
      markdown_len: med(runs.map((r) => r.markdown_len || 0)),
      tokens_est: med(
        runs.map((r) => Math.round((r.body_len || r.text_len || 0) / 4)),
      ),
      pages_succeeded: runs.length,
    };
  });
}

// ─── Table B: Auto-escalation OUTCOME (pagehaul only) ──────────────────────

function tableB(results) {
  const rows = [];
  const pagehaulAuto = results.filter(
    (r) => r.tool === "pagehaul" && r.tier === "auto",
  );
  for (const r of pagehaulAuto) {
    rows.push({
      tool: "pagehaul",
      page: r.page || r.url,
      tier_selected: r.selected_tier || r.tier || "unknown",
      tier_reason: r.tier_reason || "unknown",
      work_done: r.work_done || "unknown",
      content_obtained: r.content_obtained ?? (r.ok && (r.body_len || 0) > 100),
      content_len: r.body_len || r.output_bytes || 0,
      escalated: r.escalated ?? false,
      escalation_path: r.escalation_path || "none",
    });
  }
  const competitorTools = ["firecrawl", "crawl4ai", "crawlee", "scrapy"];
  const workDoneMap = {
    firecrawl: "Firecrawl Rust binary",
    crawl4ai: "Playwright headless",
    crawlee: "CheerioCrawler HTTP",
    scrapy: "Scrapy HTTP",
  };
  for (const tool of competitorTools) {
    for (const r of results.filter((r) => r.tool === tool)) {
      rows.push({
        tool,
        page: r.page || r.url,
        tier_selected: "N/A — no tier system",
        tier_reason: "N/A",
        work_done: workDoneMap[tool] || tool,
        content_obtained: r.ok && (r.body_len || 0) > 100,
        content_len: r.body_len || r.output_bytes || 0,
        escalated: false,
        escalation_path: "N/A",
      });
    }
  }
  return rows;
}

// ─── CVE verification ─────────────────────────────────────────────────────

function cveVerification(_results) {
  // From Task 2: curl_cffi 0.16.2 installed, CVE-2026-33752 fixed in >= 0.15.0
  // Competitor C pins: "curl_cffi>=0.8.58b17,<1.0.0"
  // Installed: 0.16.2
  return {
    cve_id: "CVE-2026-33752",
    affected: "curl_cffi SSRF via malformed redirect responses",
    affected_range: "< 0.15.0",
    installed_version: "0.16.2",
    status: "PATCHED",
    competitor_pin: "curl_cffi>=0.8.58b17,<1.0.0",
    pagehaul_impact: "Not affected (uses Node.js fetch, not curl_cffi)",
    verification:
      "Installed version 0.16.2 is above the fix threshold of 0.15.0",
  };
}

// ─── CSV Export ─────────────────────────────────────────────────────────────

function escapeCsv(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function writeCsv(filePath, headers, rows) {
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsv(row[h])).join(","));
  }
  writeFileSync(filePath, lines.join("\n"));
  console.log(`  CSV: ${filePath} (${rows.length} rows)`);
}

function exportPhase1Csv(phase1) {
  const rows = [];
  for (const url of phase1) {
    const row = {
      url_index: url.url_index,
      url: url.url,
      network_type: url.network_type,
    };
    // Add pagehaul tiers
    for (const tier of ["ultralight", "light", "balanced", "heavy", "auto"]) {
      const data = url.tools?.pagehaul?.[tier] || {};
      row[`pagehaul_${tier}_success`] = data.success ?? false;
      row[`pagehaul_${tier}_wall_ms`] = data.wall_ms ?? "";
      row[`pagehaul_${tier}_median_ms`] = data.median_ms ?? "";
      row[`pagehaul_${tier}_chars`] = data.chars ?? "";
      row[`pagehaul_${tier}_tokens_est`] = data.tokens_est ?? "";
    }
    // Add competitor modes
    for (const mode of ["fetcher", "fetcher+stealth"]) {
      const data = url.tools?.competitor?.[mode] || {};
      row[`competitor_${mode}_success`] = data.success ?? false;
      row[`competitor_${mode}_wall_ms`] = data.wall_ms ?? "";
      row[`competitor_${mode}_median_ms`] = data.median_ms ?? "";
      row[`competitor_${mode}_chars`] = data.chars ?? "";
      row[`competitor_${mode}_tokens_est`] = data.tokens_est ?? "";
    }
    rows.push(row);
  }

  const headers = [
    "url_index",
    "url",
    "network_type",
    "pagehaul_ultralight_success",
    "pagehaul_ultralight_wall_ms",
    "pagehaul_ultralight_median_ms",
    "pagehaul_ultralight_chars",
    "pagehaul_ultralight_tokens_est",
    "pagehaul_light_success",
    "pagehaul_light_wall_ms",
    "pagehaul_light_median_ms",
    "pagehaul_light_chars",
    "pagehaul_light_tokens_est",
    "pagehaul_balanced_success",
    "pagehaul_balanced_wall_ms",
    "pagehaul_balanced_median_ms",
    "pagehaul_balanced_chars",
    "pagehaul_balanced_tokens_est",
    "pagehaul_heavy_success",
    "pagehaul_heavy_wall_ms",
    "pagehaul_heavy_median_ms",
    "pagehaul_heavy_chars",
    "pagehaul_heavy_tokens_est",
    "pagehaul_auto_success",
    "pagehaul_auto_wall_ms",
    "pagehaul_auto_median_ms",
    "pagehaul_auto_chars",
    "pagehaul_auto_tokens_est",
    "competitor_fetcher_success",
    "competitor_fetcher_wall_ms",
    "competitor_fetcher_median_ms",
    "competitor_fetcher_chars",
    "competitor_fetcher_tokens_est",
    "competitor_fetcher+stealth_success",
    "competitor_fetcher+stealth_wall_ms",
    "competitor_fetcher+stealth_median_ms",
    "competitor_fetcher+stealth_chars",
    "competitor_fetcher+stealth_tokens_est",
  ];

  writeCsv(resolve(RESULTS_DIR, "aggregate_phase1.csv"), headers, rows);
}

function exportEdgeCasesCsv(edgeCases) {
  const rows = [];
  for (const ec of edgeCases) {
    const row = { edge_case: ec.edge_case };
    for (const tool of Object.keys(ec.tools)) {
      const data = ec.tools[tool];
      row[`${tool}_success`] = data.success;
      row[`${tool}_exit_code`] = data.exit_code;
      row[`${tool}_wall_ms`] = data.wall_ms;
      row[`${tool}_chars`] = data.chars;
      row[`${tool}_error`] = data.error;
      row[`${tool}_ssrf_note`] = data.ssrf_note;
    }
    rows.push(row);
  }

  const headers = [
    "edge_case",
    "pagehaul_success",
    "pagehaul_exit_code",
    "pagehaul_wall_ms",
    "pagehaul_chars",
    "pagehaul_error",
    "pagehaul_ssrf_note",
    "competitor_success",
    "competitor_exit_code",
    "competitor_wall_ms",
    "competitor_chars",
    "competitor_error",
    "competitor_ssrf_note",
  ];

  writeCsv(resolve(RESULTS_DIR, "aggregate_edge_cases.csv"), headers, rows);
}

function exportCrawlCsv(crawl) {
  const rows = crawl.map((r) => ({
    tool: r.tool,
    test: r.test,
    description: r.description,
    wall_ms: r.wall_ms,
    chars: r.chars,
    bytes: r.bytes,
    tokens_est: r.tokens_est,
    pages_crawled: r.pages_crawled,
    total_html_bytes: r.total_html_bytes,
    errors: r.errors ? JSON.stringify(r.errors) : "",
    max_depth: r.max_depth,
    sample_urls: r.sample_urls ? r.sample_urls.join(";") : "",
    success: r.success,
  }));

  const headers = [
    "tool",
    "test",
    "description",
    "wall_ms",
    "chars",
    "bytes",
    "tokens_est",
    "pages_crawled",
    "total_html_bytes",
    "errors",
    "max_depth",
    "sample_urls",
    "success",
  ];

  writeCsv(resolve(RESULTS_DIR, "aggregate_crawl.csv"), headers, rows);
}

function exportFormatsCsv(formats) {
  const rows = formats.map((r) => ({
    tool: r.tool,
    format: r.format,
    samples: r.samples,
    chars_median: r.chars_median,
    chars_mean: r.chars_mean,
    wall_ms_median: r.wall_ms_median,
    wall_ms_mean: r.wall_ms_mean,
  }));

  const headers = [
    "tool",
    "format",
    "samples",
    "chars_median",
    "chars_mean",
    "wall_ms_median",
    "wall_ms_mean",
  ];

  writeCsv(resolve(RESULTS_DIR, "aggregate_formats.csv"), headers, rows);
}

function exportFeaturesCsv(features) {
  const rows = features.map((f) => ({
    feature: f.feature,
    pagehaul: f.pagehaul,
    competitor: f.competitor,
    category: f.category,
  }));

  const headers = ["feature", "pagehaul", "competitor", "category"];

  writeCsv(resolve(RESULTS_DIR, "aggregate_features.csv"), headers, rows);
}

function exportTimingProfilesCsv(profiles) {
  const rows = [];
  for (const [tool, nets] of Object.entries(profiles)) {
    for (const [net, stats] of Object.entries(nets)) {
      rows.push({
        tool,
        network_type: net,
        count: stats.count,
        median_ms: stats.median_ms,
        mean_ms: stats.mean_ms,
        min_ms: stats.min_ms,
        max_ms: stats.max_ms,
      });
    }
  }

  const headers = [
    "tool",
    "network_type",
    "count",
    "median_ms",
    "mean_ms",
    "min_ms",
    "max_ms",
  ];

  writeCsv(
    resolve(RESULTS_DIR, "aggregate_timing_profiles.csv"),
    headers,
    rows,
  );
}

function exportTokenAnalysisCsv(tokens) {
  const rows = [];
  for (const [tool, data] of Object.entries(tokens)) {
    rows.push({
      tool,
      tokens_median: data.tokens.median,
      tokens_mean: data.tokens.mean,
      tokens_count: data.tokens.count,
      chars_median: data.chars.median,
      chars_mean: data.chars.mean,
      chars_count: data.chars.count,
      bytes_median: data.bytes.median,
      bytes_mean: data.bytes.mean,
      bytes_count: data.bytes.count,
    });
  }

  const headers = [
    "tool",
    "tokens_median",
    "tokens_mean",
    "tokens_count",
    "chars_median",
    "chars_mean",
    "chars_count",
    "bytes_median",
    "bytes_mean",
    "bytes_count",
  ];

  writeCsv(resolve(RESULTS_DIR, "aggregate_token_analysis.csv"), headers, rows);
}

function exportResourceComparisonCsv(resources) {
  const tools = ["pagehaul", "firecrawl", "crawl4ai", "crawlee", "scrapy"];
  const rows = tools.map((tool) => {
    const r = resources[tool] || {};
    return {
      tool,
      count: r.count || 0,
      peak_rss_median_kb: r.tree_peak_kb_median || r.peak_rss_median_kb || 0,
      peak_rss_mean_kb: r.tree_peak_kb_mean || r.peak_rss_mean_kb || 0,
    };
  });

  const headers = ["tool", "count", "peak_rss_median_kb", "peak_rss_mean_kb"];

  writeCsv(
    resolve(RESULTS_DIR, "aggregate_resource_comparison.csv"),
    headers,
    rows,
  );
}

function exportCveCsv(cve) {
  const rows = [
    {
      cve_id: cve.cve_id,
      affected: cve.affected,
      affected_range: cve.affected_range,
      installed_version: cve.installed_version,
      status: cve.status,
      competitor_pin: cve.competitor_pin,
      pagehaul_impact: cve.pagehaul_impact,
      verification: cve.verification,
    },
  ];

  const headers = [
    "cve_id",
    "affected",
    "affected_range",
    "installed_version",
    "status",
    "competitor_pin",
    "pagehaul_impact",
    "verification",
  ];

  writeCsv(resolve(RESULTS_DIR, "aggregate_cve.csv"), headers, rows);
}

// ─── Gap Matrix ─────────────────────────────────────────────────────────────

function buildGapMatrix(phase1, edgeCases, crawl, formats, features) {
  const gaps = [];

  // Phase 1: Content recall gaps per URL
  for (const url of phase1) {
    const phAuto = url.tools?.pagehaul?.auto;
    const compFetcher = url.tools?.competitor?.fetcher;

    if (phAuto?.success && compFetcher?.success) {
      const phChars = phAuto.chars || 0;
      const compChars = compFetcher.chars || 0;
      const diff = phChars - compChars;
      const pct =
        compChars > 0
          ? Math.round(((phChars - compChars) / compChars) * 100)
          : 0;

      if (Math.abs(pct) > 10) {
        // Significant gap
        gaps.push({
          category: "phase1_content_recall",
          metric: "chars",
          url_index: url.url_index,
          url: url.url,
          pagehaul: phChars,
          competitor: compChars,
          diff_chars: diff,
          diff_pct: pct,
          leader: diff > 0 ? "pagehaul" : "competitor",
          severity: Math.abs(pct) > 50 ? "HIGH" : "MEDIUM",
        });
      }
    }

    // Speed gaps
    if (phAuto?.median_ms && compFetcher?.median_ms) {
      const phMs = phAuto.median_ms;
      const compMs = compFetcher.median_ms;
      const diffMs = phMs - compMs;
      const pct = compMs > 0 ? Math.round((diffMs / compMs) * 100) : 0;

      if (Math.abs(pct) > 20) {
        gaps.push({
          category: "phase1_speed",
          metric: "median_ms",
          url_index: url.url_index,
          url: url.url,
          pagehaul: phMs,
          competitor: compMs,
          diff_ms: diffMs,
          diff_pct: pct,
          leader: diffMs < 0 ? "pagehaul" : "competitor",
          severity: Math.abs(pct) > 100 ? "HIGH" : "MEDIUM",
        });
      }
    }
  }

  // Edge cases: SSRF gaps
  for (const ec of edgeCases) {
    const phSuccess = ec.tools?.pagehaul?.success;
    const compSuccess = ec.tools?.competitor?.success;

    if (phSuccess !== compSuccess) {
      gaps.push({
        category: "edge_case_ssrf",
        metric: "success",
        url_index: ec.edge_case,
        url: ec.edge_desc || "",
        pagehaul: phSuccess,
        competitor: compSuccess,
        diff:
          phSuccess && !compSuccess
            ? "pagehaul blocks, competitor allows"
            : "competitor blocks, pagehaul allows",
        leader: phSuccess ? "pagehaul" : "competitor",
        severity: "CRITICAL",
      });
    }
  }

  // Crawl gaps
  const phCrawl = crawl.filter((r) => r.tool === "pagehaul");
  const compCrawl = crawl.filter((r) => r.tool === "competitor");

  if (phCrawl.length && compCrawl.length) {
    const phPages = phCrawl[0].pages_crawled || 0;
    const compPages = compCrawl[0].pages_crawled || 0;

    if (phPages !== compPages) {
      gaps.push({
        category: "crawl_pages",
        metric: "pages_crawled",
        url_index: "",
        url: phCrawl[0].test,
        pagehaul: phPages,
        competitor: compPages,
        diff: phPages - compPages,
        leader: phPages > compPages ? "pagehaul" : "competitor",
        severity: "MEDIUM",
      });
    }
  }

  // Format gaps
  const phFormats = new Set(
    formats.filter((f) => f.tool === "pagehaul").map((f) => f.format),
  );
  const compFormats = new Set(
    formats.filter((f) => f.tool === "competitor").map((f) => f.format),
  );

  for (const fmt of ["json", "markdown", "html", "text", "citation"]) {
    const phHas = phFormats.has(fmt);
    const compHas = compFormats.has(fmt);

    if (phHas !== compHas) {
      gaps.push({
        category: "format_support",
        metric: "availability",
        url_index: "",
        url: fmt,
        pagehaul: phHas,
        competitor: compHas,
        diff: phHas ? "pagehaul supports" : "competitor supports",
        leader: phHas ? "pagehaul" : "competitor",
        severity: phHas ? "LOW" : "MEDIUM",
      });
    }
  }

  // Feature matrix gaps
  for (const f of features) {
    const phHas =
      f.pagehaul &&
      !f.pagehaul.toLowerCase().includes("no") &&
      !f.pagehaul.toLowerCase().includes("n/a");
    const compHas =
      f.competitor &&
      !f.competitor.toLowerCase().includes("no") &&
      !f.competitor.toLowerCase().includes("n/a");

    if (phHas !== compHas) {
      gaps.push({
        category: "feature_gap",
        metric: f.feature,
        url_index: "",
        url: f.category,
        pagehaul: f.pagehaul,
        competitor: f.competitor,
        diff: phHas ? "pagehaul has" : "competitor has",
        leader: phHas ? "pagehaul" : "competitor",
        severity: phHas ? "LOW" : "MEDIUM",
      });
    }
  }

  return gaps;
}

function exportGapMatrixCsv(gaps) {
  const rows = gaps.map((g) => ({
    category: g.category,
    metric: g.metric,
    url_index: g.url_index,
    url: g.url,
    pagehaul: g.pagehaul,
    competitor: g.competitor,
    diff: g.diff,
    diff_pct: g.diff_pct ?? g.diff,
    leader: g.leader,
    severity: g.severity,
  }));

  const headers = [
    "category",
    "metric",
    "url_index",
    "url",
    "pagehaul",
    "competitor",
    "diff",
    "diff_pct",
    "leader",
    "severity",
  ];

  writeCsv(resolve(RESULTS_DIR, "aggregate_gap_matrix.csv"), headers, rows);
}

function exportGapMatrixJson(gaps) {
  const outPath = resolve(RESULTS_DIR, "aggregate_gap_matrix.json");
  writeFileSync(outPath, JSON.stringify(gaps, null, 2));
  console.log(`  JSON: ${outPath} (${gaps.length} gaps)`);
}

// ─── Export orchestration ───────────────────────────────────────────────────

function runExports(aggregate) {
  if (EXPORT_CSV) {
    console.log("\nExporting CSV files...");
    exportPhase1Csv(aggregate.phase1_url_matrix);
    exportEdgeCasesCsv(aggregate.phase1_edge_cases);
    exportCrawlCsv(aggregate.phase2_crawl);
    exportFormatsCsv(aggregate.phase3_formats);
    exportFeaturesCsv(aggregate.feature_matrix);
    exportTimingProfilesCsv(aggregate.timing_profiles);
    exportTokenAnalysisCsv(aggregate.token_analysis);
    exportResourceComparisonCsv(aggregate.resource_comparison);
    exportCveCsv(aggregate.cve_verification);
  }

  if (EXPORT_GAP_MATRIX) {
    console.log("\nBuilding gap matrix...");
    const gaps = buildGapMatrix(
      aggregate.phase1_url_matrix,
      aggregate.phase1_edge_cases,
      aggregate.phase2_crawl,
      aggregate.phase3_formats,
      aggregate.feature_matrix,
    );
    exportGapMatrixCsv(gaps);
    exportGapMatrixJson(gaps);

    // Summary by severity
    const summary = {};
    for (const g of gaps) {
      summary[g.severity] = (summary[g.severity] || 0) + 1;
    }
    console.log(`  Gap summary: ${JSON.stringify(summary)}`);
  }
}

// ─── Main ──────────────────────────────────────────────────────────────────

function main() {
  console.log("Aggregating all results...\n");
  const results = loadResults();
  console.log(`  Loaded ${results.length} result files`);

  const phase1 = aggregatePhase1(results);
  console.log(`  Phase 1: ${phase1.length} URL comparisons`);

  const edgeCases = aggregateEdgeCases(results);
  console.log(`  Edge cases: ${edgeCases.length} tests`);

  const crawl = aggregateCrawl(results);
  console.log(`  Phase 2 crawl: ${crawl.length} runs`);

  const formats = aggregateFormats(results);
  console.log(`  Phase 3 formats: ${formats.length} format combinations`);

  const profiles = timingProfiles(results);
  console.log(`  Timing profiles computed`);

  const tokens = tokenAnalysis(results);
  console.log(`  Token analysis computed`);

  const resources = resourceComparison(results);
  console.log(`  Resource comparison computed`);

  const features = featureMatrix();
  console.log(`  Feature matrix: ${features.length} rows`);

  const tableAData = tableA(results);
  console.log(`  Table A (speed/RSS/tokens): ${tableAData.length} tools`);

  const tableBData = tableB(results);
  console.log(`  Table B (auto-escalation outcome): ${tableBData.length} rows`);

  const cve = cveVerification(results);
  console.log(`  CVE verification: ${cve.status}`);

  const crossNodeStats = computeCrossNodeStats(results);
  console.log(
    `  Cross-node stats computed for ${Object.keys(crossNodeStats).length} tools`,
  );

  // Load baseline history for temporal comparison
  let baselineHistory = { history: [], maxHistory: 10 };
  const temporalRegressions = [];
  try {
    const raw = readFileSync(BASELINE_HISTORY_PATH, "utf8");
    baselineHistory = JSON.parse(raw);
    console.log(
      `  Baseline history loaded: ${baselineHistory.history.length} entries`,
    );

    // Compute temporal regressions from crossNodeStats vs historical median
    if (baselineHistory.history.length >= 3) {
      for (const [tool, tiers] of Object.entries(crossNodeStats)) {
        for (const [tier, urls] of Object.entries(tiers)) {
          for (const [urlKey, stats] of Object.entries(urls)) {
            // For temporal regression, we compare current per-node median against historical per-run averages.
            // This doesn't require cross-node stats (2+ nodes) — single node runs are valid for temporal comparison.

            // Read historical time averages from baseline history (tiers[tool][tier].time.avg)
            // Note: baseline history stores tier names as keys, not tool|tier
            const tierKey = tier; // e.g., "ultralight", "light", "balanced", "heavy"
            const historicalValues = baselineHistory.history
              .map((h) => h.tiers?.[tierKey]?.time?.avg)
              .filter((v) => v != null);

            if (historicalValues.length >= 3) {
              const sorted = [...historicalValues].sort((a, b) => a - b);
              const histMedian = sorted[Math.floor(sorted.length / 2)];
              const currentMedian = stats.crossNodeMedian; // This is the per-node median for single-node runs
              const threshold = 0.2; // 20% regression threshold
              if (currentMedian > histMedian * (1 + threshold)) {
                const pct = Math.round(
                  ((currentMedian - histMedian) / histMedian) * 100,
                );
                temporalRegressions.push({
                  tool,
                  tier,
                  url: urlKey,
                  current: currentMedian,
                  baseline: histMedian,
                  regressionPct: pct,
                });
              }
            }
          }
        }
      }
      if (temporalRegressions.length > 0) {
        console.log(
          `  ⚠️  Temporal regressions detected: ${temporalRegressions.length}`,
        );
      }
    }
  } catch {
    console.log(`  Baseline history not found — skipping temporal comparison`);
  }

  const aggregate = {
    meta: {
      generated: new Date().toISOString(),
      result_files: results.length,
      machine: "AMD Ryzen 5 3500U, 4GB RAM, WSL2 Linux, Node v24.16.0",
      tools: { pagehaul: "latest (src/)", competitor: "0.4.15 (pip)" },
      methodology:
        "7 iterations with warmup discard, MAD for spread, child-process isolation",
      known_limitations: [
        "Competitor C Phase 1 uses r.text (TextHandler, minimal content ~100 chars); r.html_content or r.get_all_text() return full content",
        "Competitor C crawl output is r.get_all_text() — returns extracted text only, not full HTML (349 chars for Wikipedia)",
        "pagehaul mock URLs (4, 7, 9) failed because mock server port changed between pagehaul and Competitor C runs",
        "ru_maxrss returns 0 on WSL2 — RSS data is best-effort only",
        "E5-E7 SSRF tests: 'blocked' means connection refused/timeout (no server listening), not actual SSRF protection",
      ],
    },
    phase1_url_matrix: phase1,
    phase1_edge_cases: edgeCases,
    phase2_crawl: crawl,
    phase3_formats: formats,
    timing_profiles: profiles,
    token_analysis: tokens,
    resource_comparison: resources,
    feature_matrix: features,
    table_a: tableAData,
    table_b: tableBData,
    cve_verification: cve,
    crossNodeStats,
    baselineHistory: baselineHistory.history.slice(-5), // Include last 5 history entries
    temporalRegressions,
  };

  const outPath = resolve(RESULTS_DIR, "aggregate.json");
  writeFileSync(outPath, JSON.stringify(aggregate, null, 2));
  console.log(`\nWrote ${outPath}`);
  console.log(`  Phase 1 matrix: ${phase1.length} URL rows`);
  console.log(`  Edge cases: ${edgeCases.length}`);
  console.log(`  Crawl: ${crawl.length}`);
  console.log(`  Formats: ${formats.length}`);
  console.log(`  Features: ${features.length}`);

  // Run exports if flags are set
  runExports(aggregate);
}

main();
