#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Aggregation + Feature Matrix for pagehaul vs Competitor C audit.
 *
 * Reads all result JSONs from benchmark/results/, merges into unified
 * comparison tables, and writes benchmark/results/aggregate.json.
 *
 * Usage: node benchmark/aggregate.mjs
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = resolve(__dirname, "results");

// ─── Helpers ───────────────────────────────────────────────────────────────

function loadResults() {
  const files = readdirSync(RESULTS_DIR).filter(
    (f) => f.endsWith(".json") && f !== "aggregate.json",
  );
  const results = [];
  for (const f of files) {
    try {
      const data = JSON.parse(readFileSync(resolve(RESULTS_DIR, f), "utf8"));
      data._filename = f;
      results.push(data);
    } catch {
      // skip malformed
    }
  }
  return results;
}

function median(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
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
  const profiles = { pagehaul: {}, competitor: {} };

  for (const r of phase1) {
    if (r.phase !== 1 || r.edge_case) continue;
    if (!r.success || !r.timing?.median_ms) continue;

    const tool = r.tool;
    const net = r.network_type || "live";
    const key = `${tool}|${net}`;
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
  const pagehaul = results.filter(
    (r) => r.tool === "pagehaul" && r.success && r.rusage?.ru_maxrss_kb > 0,
  );
  const competitor = results.filter(
    (r) => r.tool === "competitor" && r.success && r.rusage?.ru_maxrss_kb > 0,
  );

  const profile = (arr) => {
    if (!arr.length) return { count: 0, note: "ru_maxrss returns 0 on WSL2" };
    const rss = arr.map((r) => r.rusage.ru_maxrss_kb);
    return {
      count: arr.length,
      peak_rss_median_kb: Math.round(median(rss)),
      peak_rss_mean_kb: Math.round(mean(rss)),
    };
  };

  return {
    pagehaul: profile(pagehaul),
    competitor: profile(competitor),
    note: "ru_maxrss may return 0 on WSL2 — RSS data is best-effort",
  };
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
      pagehaul: "DOMPurify on HTML output",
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
      pagehaul: "Yes (16k domain blocklist, Peter Lowe's List)",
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
      pagehaul: "Yes (--format=html, DOMPurified)",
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

// ─── CVE verification ─────────────────────────────────────────────────────

function cveVerification(results) {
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

  const cve = cveVerification(results);
  console.log(`  CVE verification: ${cve.status}`);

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
    cve_verification: cve,
  };

  const outPath = resolve(RESULTS_DIR, "aggregate.json");
  writeFileSync(outPath, JSON.stringify(aggregate, null, 2));
  console.log(`\nWrote ${outPath}`);
  console.log(`  Phase 1 matrix: ${phase1.length} URL rows`);
  console.log(`  Edge cases: ${edgeCases.length}`);
  console.log(`  Crawl: ${crawl.length}`);
  console.log(`  Formats: ${formats.length}`);
  console.log(`  Features: ${features.length}`);
}

main();
