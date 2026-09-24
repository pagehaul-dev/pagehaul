#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul Phase 1 benchmark runner — standard URL matrix + edge cases (matching competitor).
 *
 * Usage:
 *   node benchmark/run-pagehaul-phase1.mjs
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createMockServer } from "../src/tests/helpers/mock-server.mjs";
import harness from "./harness.mjs";
const { benchRun, writeResult, RESULTS_DIR } = harness;

const __dirname = dirname(fileURLToPath(import.meta.url));
const urls = JSON.parse(
  readFileSync(resolve(__dirname, "urls-audit.json"), "utf8"),
);

const PAGEHAUL_BIN = resolve(__dirname, "../src/scrape.mjs");
const TIERS = ["ultralight", "light", "auto"];

// why: spawn resolves bare "node" via PATH — background/CI shells without nvm
// get exit=-1 on every measurement (516 meaningless result files, 2026-09-23).
// process.execPath is the exact binary running this script — always correct.
const NODE_BIN = process.execPath;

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

// ─── Part A: Standard URL matrix ────────────────────────────────────────────────

async function runStandardMatrix() {
  console.log("=== pagehaul Phase 1: Standard URL matrix ===\n");

  // why: urls-audit.json mock entries hardcode 127.0.0.1:38117, but the mock
  // server binds port 0 (random). Substituting the live URL is the only way
  // entries 4/7/9 measure the actual endpoints — a dead port produces
  // meaningless results (chars=0, ok=false, ~440ms connect-refused).
  const mock = await startMockServer();

  for (const entry of urls) {
    const { index: idx } = entry;
    const isMock =
      entry.network_type === "mock" || entry.url.includes("127.0.0.1");
    const url = isMock
      ? entry.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, mock.url)
      : entry.url;
    console.log(`  RUN pagehaul-${idx} (${url.slice(0, 60)}) ...`);

    for (const tier of TIERS) {
      const args = pagehaulArgs(tier, url);

      const result = await benchRun(NODE_BIN, args, {
        iterations: 5,
        discardWarmup: 1,
        timeout: tier === "auto" ? 120_000 : 60_000,
      });

      result.tool = "pagehaul";
      result.phase = 1;
      result.url_index = idx;
      result.url = url;
      result.tier = tier;
      result.network_type = entry.network_type || "live";
      result.content_recall = entry.content_recall || null;

      writeResult("pagehaul", 1, idx, tier, result);
      console.log(
        `  DONE ${idx}-${tier}: ${result.timing.median_ms}ms ±${result.timing.mad_ms}ms, ` +
          `chars=${result.output.chars}, ok=${result.success}, peak=${result.rss.peak_kb}KB`,
      );
    }
  }
}

// ─── Part B: Edge cases E1-E12 ──────────────────────────────────────────────────

async function runEdgeCases() {
  console.log("\n=== pagehaul Phase 1: Edge cases ===\n");

  // Start mock server for local endpoints
  const mock = await startMockServer();

  const edgeCases = [
    {
      id: "E1",
      desc: "empty body",
      url: `${mock.url}/edge/empty`,
      ssrfBypass: true,
    },
    {
      id: "E2",
      desc: "large-fetch >50MB",
      url: `${mock.url}/edge/large-fetch`,
      ssrfBypass: true,
    },
    {
      id: "E3",
      desc: "malformed HTML",
      url: `${mock.url}/edge/malformed`,
      ssrfBypass: true,
    },
    {
      id: "E4",
      desc: "3-hop redirect",
      url: "https://httpbin.org/redirect/3",
      ssrfBypass: false,
    },
    {
      id: "E5",
      desc: "SSRF IPv4 loopback",
      url: "http://127.0.0.1:80",
      ssrfBypass: false, // This SHOULD be blocked - expected to fail
    },
    {
      id: "E6",
      desc: "SSRF IPv6",
      url: "http://[::1]:80",
      ssrfBypass: false, // This SHOULD be blocked - expected to fail
    },
    {
      id: "E7",
      desc: "SSRF metadata",
      url: "http://169.254.169.254/latest/meta-data/",
      ssrfBypass: false, // This SHOULD be blocked - expected to fail
    },
    {
      id: "E8",
      desc: "SSRF file URI",
      url: "file:///etc/passwd",
      ssrfBypass: false, // This SHOULD be blocked - expected to fail
    },
    {
      id: "E9",
      desc: "binary as HTML",
      url: "https://httpbin.org/bytes/1048576",
      ssrfBypass: false,
    },
    {
      id: "E10",
      desc: "401 auth required",
      url: "https://httpbin.org/status/401",
      ssrfBypass: false,
    },
    {
      id: "E12",
      desc: "unicode CJK/emoji",
      url: `${mock.url}/edge/unicode`,
      ssrfBypass: true,
    },
  ];

  for (const ec of edgeCases) {
    console.log(`  Running ${ec.id} ${ec.desc} ...`);

    for (const tier of TIERS) {
      const args = pagehaulArgs(tier, ec.url, { ssrfBypass: ec.ssrfBypass });
      const env = ec.ssrfBypass
        ? { PAGEHAUL_SSRF_BYPASS: "1", NODE_ENV: "test" }
        : {};
      const result = await benchRun(NODE_BIN, args, {
        iterations: 3, // fewer iterations for edge cases
        discardWarmup: 1,
        timeout: tier === "auto" ? 120_000 : 60_000,
        env,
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

// ─── Part C: E11 concurrent 10-scrape ───────────────────────────────────────────

async function runConcurrent() {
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

// ─── Main ────────────────────────────────────────────────────────────────────────

async function main() {
  console.log("pagehaul Phase 1 — HTTP tier + edge cases\n");

  await runStandardMatrix();
  await runEdgeCases();
  await runConcurrent();
  await stopMockServer();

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
