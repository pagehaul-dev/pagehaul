#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/leak-probe.mjs
 *
 * 50-iteration leak detector for long-run RSS growth.
 *
 * Usage (must run with --expose-gc):
 *   node --expose-gc benchmark/leak-probe.mjs --iterations 50 --tier balanced
 *
 * Protocol:
 *   1. Warm-up: 3 scrapes, global.gc(), record rss_0.
 *   2. For i=1..N: scrape fixture page (rotating), global.gc(), sample rss + heap stats.
 *   3. Linear regress rss vs i. Classify: leak if slope>100KB/iter AND R²>0.7.
 *
 * Emits one JSON object on stdout.
 */

import { readdirSync, readFileSync } from "node:fs";

// ─── /proc PPID closure (same as tree-rss.mjs) ──────────────────────────────

function ppidMap() {
  const map = new Map();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    let stat;
    try {
      stat = readFileSync(`/proc/${name}/stat`, "utf8");
    } catch {
      continue;
    }
    const close = stat.indexOf(")");
    if (close < 0) continue;
    const fields = stat.slice(close + 2).split(/\s+/);
    const ppid = Number(fields[1]);
    if (!Number.isFinite(ppid)) continue;
    const children = map.get(ppid) || [];
    children.push(Number(name));
    map.set(ppid, children);
  }
  return map;
}

function vmRssKb(pid) {
  try {
    const line = readFileSync(`/proc/${pid}/status`, "utf8")
      .split("\n")
      .find((l) => l.startsWith("VmRSS:"));
    return line ? Number(line.match(/\d+/)[0]) : 0;
  } catch {
    return 0;
  }
}

function treeRssKb(rootPid) {
  const map = ppidMap();
  const pids = [rootPid];
  for (let i = 0; i < pids.length; i++) {
    for (const child of map.get(pids[i]) || []) pids.push(child);
  }
  return pids.reduce((sum, pid) => sum + vmRssKb(pid), 0);
}

// ─── Linear regression ──────────────────────────────────────────────────────

function linearRegress(xs, ys) {
  const n = xs.length;
  const sumX = xs.reduce((a, b) => a + b, 0);
  const sumY = ys.reduce((a, b) => a + b, 0);
  const sumXY = xs.reduce((s, x, i) => s + x * ys[i], 0);
  const sumX2 = xs.reduce((s, x) => s + x * x, 0);
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return { slope: 0, intercept: ys[0] || 0, r2: 0 };
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;
  const ssTot = ys.reduce((s, y) => s + (y - meanY) ** 2, 0);
  const ssRes = ys.reduce(
    (s, y, i) => s + (y - (slope * xs[i] + intercept)) ** 2,
    0,
  );
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return { slope, intercept, r2 };
}

// ─── Probe ───────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const iterIdx = args.indexOf("--iterations");
const N = iterIdx >= 0 ? Number(args[iterIdx + 1]) || 50 : 50;
const tierIdx = args.indexOf("--tier");
const tier = tierIdx >= 0 ? args[tierIdx + 1] : "balanced";

const PAGES = [
  "/pages/static.html",
  "/pages/article.html",
  "/pages/spa.html",
  "/docs/",
  "/challenge",
  "/waf",
  "/spa-heavy",
  "/redirect-chain/1",
  "/large",
];
const BASE = "http://127.0.0.1:17717";

const { scrapeUrl } = await import("../src/lib/scrape.mjs");
const { closeWarmPool } = await import("../src/lib/browser.mjs");
const v8 = await import("node:v8");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Warm-up: 3 scrapes
// scrapeUrl signature is (url, tier, format, opts) — tier/format are positional.
for (let i = 0; i < 3; i++) {
  try {
    await scrapeUrl(BASE + PAGES[i], tier, "markdown", { skipThrottle: true });
  } catch {
    /* warmup failure doesn't invalidate probe */
  }
}
if (global.gc) global.gc();
const rss0 = Math.round(process.memoryUsage().rss / 1024);

const samples = [];
for (let i = 1; i <= N; i++) {
  const page = PAGES[i % PAGES.length];
  try {
    await scrapeUrl(BASE + page, tier, "markdown", { skipThrottle: true });
  } catch {
    /* record failure but continue */
  }
  if (global.gc) global.gc();
  const heap = v8.getHeapStatistics();
  const rssKb = Math.round(process.memoryUsage().rss / 1024);
  const treeKb = treeRssKb(process.pid);
  samples.push({
    i,
    rss_kb: rssKb,
    tree_kb: treeKb,
    detached: heap.number_of_detached_contexts,
    native: heap.number_of_native_contexts,
  });
  if (i % 10 === 0)
    console.error(
      `[leak-probe] ${i}/${N} rss=${rssKb}KB tree=${treeKb}KB detached=${heap.number_of_detached_contexts}`,
    );
}

// Regress rss + tree vs iteration — tree catches Chromium child leaks that
// main-process rss misses on browser tiers.
const xs = samples.map((s) => s.i);
const ys = samples.map((s) => s.rss_kb);
const ysTree = samples.map((s) => s.tree_kb);
const { slope, intercept, r2 } = linearRegress(xs, ys);
const treeReg = linearRegress(xs, ysTree);

// Classify
const isLeak = slope > 100 && r2 > 0.7;
const isTreeLeak = treeReg.slope > 100 && treeReg.r2 > 0.7;
const detachedTrend =
  samples[0]?.detached != null
    ? samples[samples.length - 1].detached - samples[0].detached
    : 0;

const result = {
  iterations: N,
  tier,
  rss_0_kb: rss0,
  slope_kb_per_iter: Math.round(slope * 10) / 10,
  r_squared: Math.round(r2 * 100) / 100,
  intercept_kb: Math.round(intercept),
  tree_slope_kb_per_iter: Math.round(treeReg.slope * 10) / 10,
  tree_r_squared: Math.round(treeReg.r2 * 100) / 100,
  tree_intercept_kb: Math.round(treeReg.intercept),
  classification: isLeak || isTreeLeak ? "LEAK" : "PLATEAU",
  rss_leak: isLeak,
  tree_leak: isTreeLeak,
  detached_contexts_start: samples[0]?.detached ?? null,
  detached_contexts_end: samples[samples.length - 1]?.detached ?? null,
  detached_contexts_trend: detachedTrend,
  browser_leak_suspect: detachedTrend > 5,
  samples: samples.filter((_, i) => i % 5 === 0 || i === samples.length - 1), // every 5th + last
};

console.log(JSON.stringify(result, null, 2));
try {
  await closeWarmPool();
} catch {
  /* best-effort */
}
process.exit(0);
