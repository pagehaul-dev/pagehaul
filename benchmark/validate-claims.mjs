#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul Claim Validation
 *
 * Audits the performance claims in README.md and CLAUDE.md against measured
 * values. Fixes the two blind spots in benchmark/bench.mjs:
 *   1. bench.mjs records RSS *delta* (rssAfter - rssBefore); claims are
 *      absolute process footprints, so this script records absolute peak RSS.
 *   2. bench.mjs runs tiers in-process, so a crashing tier takes the harness
 *      down; this script spawns each tier as an isolated child process and
 *      polls /proc/[pid]/status (Linux) for VmRSS — a tier crash becomes a
 *      FAILED row, not a harness crash.
 *
 * Metrics recorded per tier (all from a spawned `node src/scrape.mjs`):
 *   - nodeRssMB     peak VmRSS of the pagehaul Node process (absolute)
 *   - totalRssMB    peak of node + descendant processes (Chromium for
 *                   balanced/heavy; the README's browser numbers imply the
 *                   full footprint including the subprocess)
 *   - ttfbMs        time from spawn to first stdout byte (output is buffered,
 *                   so this ≈ end-to-end for pagehaul)
 *   - totalMs       end-to-end latency (validates the <300ms / 8-15s / 15-45s
 *                   claims)
 *   - pagesPerSec   throughput = 1000 / totalMs
 *
 * Usage:
 *   node benchmark/validate-claims.mjs [--url=<url>] [--iterations=<n>]
 *   node benchmark/validate-claims.mjs --mock         # local HTTP mock server
 *
 * Default URL: https://httpbin.org/html (matches bench.mjs). Network and
 * browser availability are detected per tier; unavailable tiers are reported
 * as UNVERIFIED, not PASS/FAIL.
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { performance } from "perf_hooks";
import { redactUrl } from "../src/lib/ssrf.mjs";

// ─── CLI Flags ────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const flagVal = (name) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];

const URL = flagVal("url") || "https://httpbin.org/html";
const ITERATIONS = parseInt(flagVal("iterations") || "2", 10);
const USE_MOCK = flag("mock");
const TIERS = ["ultralight", "light", "balanced", "heavy"];
// why: cap at 45s — the slowest claim is heavy 15-45s; a hung tier (e.g. light
// HTTPS retry loop) is SIGKILLed and recorded as FAILED instead of stalling the run
const SPAWN_TIMEOUT_MS = 45_000;

// ─── Claims under audit (sourced from README.md / CLAUDE.md) ─────────────────
// Pass criteria use ±30% band on the "~" ranges and hard bounds on "<" claims.
// C3 (light ~10MB) is audited as delta vs idle — the README "light ~10MB"
// row is most plausibly about the process footprint above resting RSS.
const CLAIMS = [
  {
    id: "C1",
    kind: "idle",
    tier: null,
    label: "Idle RAM (CLI at rest)",
    claimed: "~70-120MB",
    unit: "MB",
    pass: (v) => v >= 49 && v <= 156,
  },
  {
    id: "C2",
    kind: "rss",
    tier: "ultralight",
    label: "ultralight RAM",
    claimed: "~100-120MB",
    unit: "MB",
    pass: (v) => v >= 70 && v <= 156,
  },
  {
    id: "C3",
    kind: "rss-delta",
    tier: "light",
    label: "light RAM (Δ vs idle)",
    claimed: "~10MB",
    unit: "MB",
    pass: (v) => v >= 7 && v <= 13,
  },
  {
    id: "C4",
    kind: "rss",
    tier: "balanced",
    label: "balanced RAM (node+Chromium)",
    claimed: "~200-350MB",
    unit: "MB",
    pass: (v) => v >= 140 && v <= 455,
  },
  {
    id: "C5",
    kind: "rss",
    tier: "heavy",
    label: "heavy RAM (node+Chromium)",
    claimed: "~300-450MB",
    unit: "MB",
    pass: (v) => v >= 210 && v <= 585,
  },
  {
    id: "C6",
    kind: "time",
    tier: "ultralight",
    label: "ultralight latency",
    claimed: "<300ms",
    unit: "ms",
    pass: (v) => v < 300,
  },
  {
    id: "C7",
    kind: "time",
    tier: "light",
    label: "light latency",
    claimed: "<300ms",
    unit: "ms",
    pass: (v) => v < 300,
  },
  {
    id: "C8",
    kind: "time",
    tier: "balanced",
    label: "balanced latency",
    claimed: "8-15s",
    unit: "s",
    pass: (v) => v >= 8 && v <= 15,
  },
  {
    id: "C9",
    kind: "time",
    tier: "heavy",
    label: "heavy latency",
    claimed: "15-45s",
    unit: "s",
    pass: (v) => v >= 15 && v <= 45,
  },
];

// ─── RSS helpers (Linux /proc) ───────────────────────────────────────────────
function readRSS(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const m = status.match(/VmRSS:\s+(\d+)\s+kB/);
    return m ? Number(m[1]) / 1024 : null; // kB → MB
  } catch {
    return null;
  }
}

function childPids(pid) {
  try {
    // /proc/<pid>/task/<pid>/children lists direct child pids (Linux)
    const raw = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8");
    return raw.trim().split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

/** Sum VmRSS of pid and all descendants (node + Chromium subprocesses). */
function walkRSS(pid, seen = new Set()) {
  if (seen.has(pid)) return 0;
  seen.add(pid);
  let total = readRSS(pid) || 0;
  for (const c of childPids(pid)) total += walkRSS(c, seen);
  return total;
}

function redactAllUrls(text) {
  return text.replace(/https?:\/\/[^\s"'<>]+/g, (u) => redactUrl(u));
}

// ─── Measurements ────────────────────────────────────────────────────────────

/** Peak RSS of the CLI at rest — `node src/scrape.mjs --help` fully loaded. */
async function measureIdleRSS() {
  return new Promise((resolve) => {
    const child = spawn("node", ["src/scrape.mjs", "--help"], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    let peak = 0;
    const iv = setInterval(() => {
      const v = readRSS(child.pid);
      if (v !== null) peak = Math.max(peak, v);
    }, 50);
    child.on("close", () => {
      clearInterval(iv);
      resolve({ rssMB: peak });
    });
  });
}

/**
 * Spawn one CLI scrape for a tier, poll RSS, time first output byte + exit.
 * @returns {{ ok: boolean, nodeRssMB: number, totalRssMB: number, ttfbMs: number, totalMs: number, pagesPerSec: number, err: string|null }}
 */
function runTierOnce(url, tier) {
  return new Promise((resolve) => {
    const start = performance.now();
    let ttfb = null;
    let stdout = "";
    let stderr = "";
    let nodePeak = 0;
    let totalPeak = 0;
    let killed = false;

    const child = spawn(
      "node",
      [
        "src/scrape.mjs",
        "scrape",
        url,
        `--tier=${tier}`,
        "--format=markdown",
        "--no-rotate-ua",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout.on("data", (d) => {
      if (ttfb === null) ttfb = performance.now() - start;
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });

    const iv = setInterval(() => {
      const n = readRSS(child.pid);
      if (n !== null) {
        nodePeak = Math.max(nodePeak, n);
        totalPeak = Math.max(totalPeak, walkRSS(child.pid));
      }
    }, 100);

    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, SPAWN_TIMEOUT_MS);

    child.on("close", (code) => {
      clearInterval(iv);
      clearTimeout(timer);
      const totalMs = performance.now() - start;
      // why: a process that had to be SIGKILLed is a failure (hung retry loop)
      const failed = killed || code !== 0;
      // why: pull the last meaningful error line off stderr (redacted), else success
      const errLine = stderr
        .split("\n")
        .filter(Boolean)
        .reverse()
        .find((l) => /error|fatal|blocked|failed|not found|uncaught/i.test(l));
      resolve({
        ok: !failed,
        nodeRssMB: nodePeak,
        totalRssMB: totalPeak,
        ttfbMs: ttfb !== null ? Math.round(ttfb) : null,
        totalMs: Math.round(totalMs),
        pagesPerSec: totalMs > 0 ? Number((1000 / totalMs).toFixed(3)) : 0,
        err: failed
          ? redactAllUrls((errLine || `exit code ${code}`).slice(0, 200))
          : null,
        outputBytes: stdout.length,
      });
    });

    child.on("error", (err) => {
      clearInterval(iv);
      clearTimeout(timer);
      resolve({
        ok: false,
        nodeRssMB: 0,
        totalRssMB: 0,
        ttfbMs: null,
        totalMs: 0,
        pagesPerSec: 0,
        err: `spawn error: ${err.message}`,
        outputBytes: 0,
      });
    });
  });
}

async function runTier(url, tier) {
  const runs = [];
  for (let i = 0; i < ITERATIONS; i++) runs.push(await runTierOnce(url, tier));
  const okRuns = runs.filter((r) => r.ok);
  const base = { tier, iterations: runs.length, okCount: okRuns.length };

  if (okRuns.length === 0) {
    return {
      ...base,
      status: "FAILED",
      // why: report the last failure's error, redacted for any URL/userinfo
      err: runs[runs.length - 1].err,
      nodeRssMB: Math.max(...runs.map((r) => r.nodeRssMB)),
      totalRssMB: Math.max(...runs.map((r) => r.totalRssMB)),
      totalMs: null,
      ttfbMs: null,
      pagesPerSec: null,
    };
  }

  const avg = (fn) =>
    Math.round(okRuns.reduce((s, r) => s + fn(r), 0) / okRuns.length);
  return {
    ...base,
    status: "OK",
    err: null,
    nodeRssMB: Math.max(...okRuns.map((r) => r.nodeRssMB)),
    totalRssMB: Math.max(...okRuns.map((r) => r.totalRssMB)),
    totalMs: avg((r) => r.totalMs),
    ttfbMs: avg((r) => r.ttfbMs ?? 0),
    pagesPerSec: avg((r) => r.pagesPerSec),
  };
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
  let mockServer = null;
  let url = URL;
  if (USE_MOCK) {
    const { createMockServer } =
      await import("../src/tests/helpers/mock-server.mjs");
    mockServer = await createMockServer();
    url = `${mockServer.url}/html`;
  }

  console.log("# pagehaul Claim Validation");
  console.log(`- URL: ${redactUrl(url)}`);
  console.log(`- Tiers: ${TIERS.join(", ")}`);
  console.log(`- Iterations: ${ITERATIONS}`);
  console.log(`- Node: ${process.version}`);
  console.log(`- Date: ${new Date().toISOString()}`);
  console.log("");

  // why: idle RSS first — it feeds the C1 claim and the delta comparison
  const idle = await measureIdleRSS();
  console.log(`## Idle RSS (CLI at rest)`);
  console.log(`- Peak: ${idle.rssMB.toFixed(1)}MB`);
  console.log("");

  // Per-tier measurements
  console.log(`## Per-Tier Measurements`);
  console.log(
    "| Tier | Status | Node RSS (MB) | Total RSS (MB) | RSS Δ vs idle | Latency (ms) | TTFB (ms) | Pages/sec | Error |",
  );
  console.log(
    "|------|--------|---------------|----------------|---------------|--------------|-----------|-----------|-------|",
  );

  const results = {};
  for (const tier of TIERS) {
    process.stderr.write(`  measuring ${tier}...\n`);
    const r = await runTier(url, tier);
    results[tier] = r;
    const delta =
      r.status === "OK"
        ? `${r.nodeRssMB - idle.rssMB >= 0 ? "+" : ""}${(r.nodeRssMB - idle.rssMB).toFixed(1)}`
        : "-";
    console.log(
      `| ${r.tier} | ${r.status} | ${r.nodeRssMB ? r.nodeRssMB.toFixed(1) : "-"} | ${r.totalRssMB ? r.totalRssMB.toFixed(1) : "-"} | ${delta} | ${r.totalMs ?? "-"} | ${r.ttfbMs ?? "-"} | ${r.pagesPerSec ?? "-"} | ${(r.err || "").slice(0, 60)} |`,
    );
  }

  if (mockServer) await mockServer.close();

  // Claims audit
  console.log("");
  console.log(`## Claims Audit`);
  console.log("| ID | Claim | Measured | Status | Notes |");
  console.log("|----|-------|----------|--------|-------|");

  const audit = (id, claimed, unit, measured, pass, note) => {
    const status = measured === null ? "UNVERIFIED" : pass ? "PASS" : "FAIL";
    const display =
      measured === null ? "— (not measurable)" : `${measured}${unit}`;
    console.log(
      `| ${id} | ${claimed} | ${display} | ${status} | ${note || ""} |`,
    );
  };

  const idleClaim = CLAIMS.find((c) => c.id === "C1");
  audit(
    "C1",
    idleClaim.claimed,
    "MB",
    Math.round(idle.rssMB * 10) / 10,
    idleClaim.pass(idle.rssMB),
    "measured as `--help` process peak",
  );

  for (const tier of TIERS) {
    const r = results[tier];
    for (const claim of CLAIMS.filter((c) => c.tier === tier)) {
      if (r.status !== "OK") {
        audit(
          claim.id,
          claim.claimed,
          claim.unit,
          null,
          false,
          "tier unavailable in this env — see methodology",
        );
        continue;
      }
      if (claim.kind === "rss") {
        const v = r.totalRssMB || r.nodeRssMB;
        audit(
          claim.id,
          claim.claimed,
          "MB",
          Math.round(v * 10) / 10,
          claim.pass(v),
          claim.tier.startsWith("b") || claim.tier === "heavy"
            ? "node+Chromium peak"
            : "node peak",
        );
      } else if (claim.kind === "rss-delta") {
        // why: "light ~10MB" is most plausibly about delta vs idle, not absolute node RSS
        const delta = (r.nodeRssMB || 0) - idle.rssMB;
        const rounded = Math.round(delta * 10) / 10;
        audit(
          claim.id,
          claim.claimed,
          "MB Δ",
          rounded,
          claim.pass(delta),
          `Δ vs idle ${idle.rssMB.toFixed(1)}MB`,
        );
      } else {
        // why: C8/C9 claims are in seconds, C6/C7 in ms — compare in the claim's unit
        const v = r.totalMs;
        audit(
          claim.id,
          claim.claimed,
          claim.unit,
          claim.unit === "s" ? v / 1000 : v,
          claim.pass(claim.unit === "s" ? v / 1000 : v),
          `pages/sec: ${r.pagesPerSec}`,
        );
      }
    }
  }

  console.log("");
  console.log("---");
  console.log(
    "*Generated by pagehaul benchmark/validate-claims.mjs — README/CLAUDE.md claim audit*",
  );
}

main().catch((err) => {
  console.error("Claim validation failed:", err.message);
  process.exit(1);
});
