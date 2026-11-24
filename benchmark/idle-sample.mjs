#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/idle-sample.mjs
 *
 * Steady-state idle RSS sampler for I-A / I-B / I-C.
 *
 * Usage (fixture server must be running on 127.0.0.1:17717 for B and C):
 *   node benchmark/idle-sample.mjs --type=A  # CLI cold idle (import + exit)
 *   node benchmark/idle-sample.mjs --type=B  # CLI single-scrape idle (Node-only)
 *   node benchmark/idle-sample.mjs --type=C  # Server warm idle (Node + parked Chromium)
 *
 * Emits one JSON object on stdout.
 */

import { spawn } from "node:child_process";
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

// ─── Helpers ─────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const selfRssKb = () => Math.round(process.memoryUsage().rss / 1024);

// ─── Idle types ──────────────────────────────────────────────────────────────

async function sampleIdleA() {
  // CLI cold idle: import scrape.mjs, wait for settle, sample.
  await import("../src/lib/scrape.mjs");
  await sleep(5000);
  return { idle_type: "I-A", rss_kb: selfRssKb() };
}

async function sampleIdleB() {
  // CLI single-scrape idle: one ultralight scrape, closeWarmPool, sample.
  const { scrapeUrl } = await import("../src/lib/scrape.mjs");
  try {
    // scrapeUrl signature is (url, tier, format, opts) — tier/format are positional.
    await scrapeUrl(
      "http://127.0.0.1:17717/pages/static.html",
      "ultralight",
      "markdown",
      { skipThrottle: true },
    );
  } catch {
    /* scrape failure doesn't invalidate idle measurement */
  }
  const { closeWarmPool } = await import("../src/lib/browser.mjs");
  closeWarmPool();
  await sleep(5000);
  return { idle_type: "I-B", rss_kb: selfRssKb() };
}

async function sampleIdleC() {
  // Server warm idle: spawn serve.mjs, issue 3 balanced scrapes (parks Chromium), sample T+5/30/60s.
  // serve.mjs expects --port=NNN (with '='), not --port NNN (space).
  const child = spawn("node", ["src/serve.mjs", "--port=17719"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let ready = false;
  // serve.mjs logs "listening" via log.info (stderr) and console.error — never stdout.
  const onData = (d) => {
    if (d.toString().includes("listening")) ready = true;
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  for (let i = 0; i < 50 && !ready; i++) await sleep(100);
  if (!ready) {
    child.kill();
    return { idle_type: "I-C", error: "server did not start in 5s" };
  }

  // Issue 3 balanced scrapes to park Chromium in warm pool
  for (let i = 0; i < 3; i++) {
    try {
      const resp = await fetch(
        "http://127.0.0.1:17719/scrape?url=http://127.0.0.1:17717/pages/static.html&tier=balanced&format=markdown",
      );
      await resp.text();
    } catch {
      /* scrape failure doesn't invalidate idle measurement */
    }
  }

  // Sample at T+5/30/60s (T+30 straddles the first warm-pool sweep tick)
  await sleep(5000);
  const t5 = treeRssKb(child.pid);
  await sleep(25000);
  const t30 = treeRssKb(child.pid);
  await sleep(30000);
  const t60 = treeRssKb(child.pid);
  child.kill();
  await sleep(500);

  const sorted = [t5, t30, t60].sort((a, b) => a - b);
  return {
    idle_type: "I-C",
    t5_kb: t5,
    t30_kb: t30,
    t60_kb: t60,
    median_kb: sorted[1],
    min_kb: sorted[0],
    max_kb: sorted[2],
  };
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const typeIdx = args.indexOf("--type");
const type = typeIdx >= 0 ? args[typeIdx + 1] : "A";

let result;
if (type === "A") result = await sampleIdleA();
else if (type === "B") result = await sampleIdleB();
else if (type === "C") result = await sampleIdleC();
else {
  console.error(`Unknown type: ${type}. Use A, B, or C.`);
  process.exit(2);
}

console.log(JSON.stringify(result, null, 2));
process.exit(0);
