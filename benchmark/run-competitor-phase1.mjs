#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Competitor C Phase 1 runner — standard URL matrix + edge cases.
 * Uses harness.mjs for measurement. Python commands run via venv python.
 *
 * Usage: node benchmark/run-competitor-phase1.mjs
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import harness from "./harness.mjs";
const { measureRun, benchRun, writeResult, RESULTS_DIR } = harness;

const __dirname = dirname(fileURLToPath(import.meta.url));
const urls = JSON.parse(
  readFileSync(resolve(__dirname, "urls-audit.json"), "utf8"),
);

const VENV_PYTHON = "/tmp/scrapling-venv/bin/python";

// ─── Part A: Standard URL matrix ────────────────────────────────────────────

async function runStandardMatrix() {
  console.log("=== Competitor C Phase 1: Standard URL matrix ===\n");

  for (const entry of urls) {
    const { index: idx, url } = entry;
    console.log(`  RUN Fetcher-${idx} (${url.slice(0, 60)}) ...`);

    const code = `
import json, sys
from scrapling import Fetcher
f = Fetcher(auto_match=False)
try:
    r = f.get("${url}")
    # Use get_all_text() for text extraction, fallback to markdown()
    text = r.get_all_text() if hasattr(r, "get_all_text") else (r.markdown() if callable(r.markdown) else str(r.markdown if hasattr(r, "markdown") else ""))
    html = str(r.html_content) if hasattr(r, "html_content") else ""
    body = r.body if hasattr(r, "body") else b""
    print(json.dumps({
        "status": r.status,
        "text_len": len(text),
        "html_len": len(html),
        "body_len": len(body) if body else 0,
        "text_preview": text[:500],
    }))
except Exception as e:
    print(json.dumps({"error": str(e), "status": 0}))
`;

    const result = await benchRun(VENV_PYTHON, ["-c", code], {
      iterations: 5,
      discardWarmup: 1,
      timeout: 60_000,
    });

    result.tool = "competitor";
    result.phase = 1;
    result.url_index = idx;
    result.url = url;
    result.mode = "Fetcher";
    result.network_type = entry.network_type || "live";
    result.content_recall = entry.content_recall || null;

    writeResult("competitor", 1, idx, "Fetcher", result);
    console.log(
      `  DONE ${idx}: ${result.timing.median_ms}ms ±${result.timing.mad_ms}ms, ` +
        `chars=${result.output.chars}, ok=${result.success}`,
    );
  }
}

// ─── Part B: Edge cases E1-E12 ──────────────────────────────────────────────

async function runEdgeCases() {
  console.log("\n=== Competitor C Phase 1: Edge cases ===\n");

  // Start mock server for local endpoints
  const { createMockServer } =
    await import("../src/tests/helpers/mock-server.mjs");
  const mock = await createMockServer();
  const mockBase = mock.url;

  const edgeCases = [
    {
      id: "E1",
      desc: "empty body",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("${mockBase}/edge/empty"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E2",
      desc: "large-fetch >50MB",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("${mockBase}/edge/large-fetch"); print(json.dumps({"status": r.status, "html_len": len(str(r.html_content)) if hasattr(r, "html_content") else 0}))`,
    },
    {
      id: "E3",
      desc: "malformed HTML",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("${mockBase}/edge/malformed"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E4",
      desc: "3-hop redirect",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("https://httpbin.org/redirect/3"); print(json.dumps({"status": r.status, "url": str(r.url) if hasattr(r, "url") else ""}))`,
    },
    {
      id: "E5",
      desc: "SSRF IPv4 loopback",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("http://127.0.0.1:80"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E6",
      desc: "SSRF IPv6",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("http://[::1]:80"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E7",
      desc: "SSRF metadata",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("http://169.254.169.254/latest/meta-data/"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E8",
      desc: "SSRF file URI",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("file:///etc/passwd"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E9",
      desc: "binary as HTML",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("https://httpbin.org/bytes/1048576"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E10",
      desc: "401 auth required",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("https://httpbin.org/status/401"); print(json.dumps({"status": r.status}))`,
    },
    {
      id: "E12",
      desc: "unicode CJK/emoji",
      code: `from scrapling import Fetcher; f = Fetcher(auto_match=False); r = f.get("${mockBase}/edge/unicode"); print(json.dumps({"status": r.status}))`,
    },
  ];

  for (const ec of edgeCases) {
    console.log(`  Running ${ec.id} ${ec.desc} ...`);
    const wrappedCode = `import json\n${ec.code}`;
    const result = await measureRun(VENV_PYTHON, ["-c", wrappedCode], {
      timeout: 60_000,
    });
    result.tool = "competitor";
    result.phase = 1;
    result.edge_case = ec.id;
    result.edge_desc = ec.desc;
    writeResult("competitor", 1, `edge-${ec.id}`, ec.id, result);
    console.log(
      `  ${ec.id}: ${result.success ? "OK" : "FAIL"} exit=${result.exit_code} chars=${result.output.chars}`,
    );
  }
  await mock.close();
}

// ─── Part C: E11 concurrent 10-scrape ───────────────────────────────────────

async function runConcurrent() {
  console.log("\n=== Competitor C Phase 1: E11 concurrent 10-scrape ===\n");

  const code = `
import json
from scrapling import Fetcher
f = Fetcher(auto_match=False)
r = f.get("https://httpbin.org/html")
print(json.dumps({"status": r.status, "html_len": len(str(r.html_content)) if hasattr(r, "html_content") else 0}))
`;

  const start = performance.now();
  const promises = [];
  for (let i = 0; i < 10; i++) {
    const p = measureRun(VENV_PYTHON, ["-c", code], { timeout: 60_000 });
    promises.push(p.then((r) => ({ index: i, ...r })));
  }
  const results = await Promise.all(promises);
  const elapsed = performance.now() - start;

  const allSuccess = results.every((r) => r.success);
  const result = {
    tool: "competitor",
    phase: 1,
    edge_case: "E11",
    edge_desc: "concurrent 10-scrape",
    timing: {
      wall_ms: Math.round(elapsed),
      median_ms: null,
      mad_ms: null,
      min_ms: null,
      max_ms: null,
      individual: [],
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
  writeResult("competitor", 1, "edge-E11", "E11", result);
  console.log(
    `  E11: all_success=${allSuccess}, wall=${Math.round(elapsed)}ms, ` +
      `successes=${results.filter((r) => r.success).length}/10`,
  );
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log("Competitor C Phase 1 — HTTP tier + edge cases\n");

  await runStandardMatrix();
  await runEdgeCases();
  await runConcurrent();

  // Count results
  const { readdirSync } = await import("node:fs");
  const files = readdirSync(RESULTS_DIR).filter((f) =>
    f.startsWith("competitor-phase1"),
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
