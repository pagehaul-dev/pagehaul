#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/tree-rss.mjs
 *
 * Process-tree RSS sampler for the clean-room benchmark audit.
 *
 * Spawns a target command, then every 100 ms walks /proc for the PPID closure
 * of the child PID (child + every grandchild, great-grandchild, ...), reads
 * VmRSS from /proc/<pid>/status for each, and sums them. Reports peak tree RSS
 * alongside the child's own ru_maxrss (wait4) so a sampler that silently misses
 * descendants is detectable -- the bug this audit exists to fix.
 *
 * Usage:
 *   node benchmark/tree-rss.mjs -- <command> [args...]
 *     Example:
 *       node benchmark/tree-rss.mjs -- node scrape.mjs scrape \
 *           http://127.0.0.1:17717/static.html --tier=ultralight --format=markdown
 *   node benchmark/tree-rss.mjs --json-merge -- <command> [args...]
 *     Parse child's JSON stdout and merge driver fields with tree-rss metrics.
 *     tree-rss metrics (wall_ms, tree_peak_kb, etc.) win on conflict.
 *   node benchmark/tree-rss.mjs --test
 *     Assert a forked grandchild shows up in the tree sum.
 *
 * Emits one JSON object on stdout:
 *   { command, parent_peak_kb, tree_peak_kb, samples, wall_ms,
 *     ru_maxrss_kb, exit_code, success, error, output_chars, output_bytes }
 */

import { spawn, execSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const SAMPLE_INTERVAL_MS = 100;

// ─── /proc PPID closure ─────────────────────────────────────────────────────

/** Build ppid -> [child pids] by scanning /proc once per sample batch. */
function ppidMap() {
  const map = new Map();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    let stat;
    try {
      stat = readFileSync(`/proc/${name}/stat`, "utf8");
    } catch {
      continue; // process vanished between readdir() and stat read
    }
    const close = stat.indexOf(")");
    if (close < 0) continue;
    // stat layout after ") ": state ppid ...
    const fields = stat.slice(close + 2).split(/\s+/);
    const ppid = Number(fields[1]);
    if (!Number.isFinite(ppid)) continue;
    const children = map.get(ppid) || [];
    children.push(Number(name));
    map.set(ppid, children);
  }
  return map;
}

/** Every pid in the subtree rooted at rootPid (root included), BFS over map. */
function subtree(rootPid, map) {
  const pids = [rootPid];
  for (let i = 0; i < pids.length; i++) {
    for (const child of map.get(pids[i]) || []) pids.push(child);
  }
  return pids;
}

/** VmRSS in kB for one pid; 0 if the pid is gone or unreadable. */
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

/** Summed VmRSS of the whole process tree rooted at rootPid. */
function treeRssKb(rootPid, map) {
  return subtree(rootPid, map).reduce((sum, pid) => sum + vmRssKb(pid), 0);
}

// ─── measurement ────────────────────────────────────────────────────────────

/** Spawn command, sample tree RSS every 100 ms until exit, report peaks. */
async function measureRun(command, args) {
  const child = spawn(command, args, {
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (d) => (stdout += d));
  child.stderr?.on("data", (d) => (stderr += d));

  let parentPeakKb = 0;
  let treePeakKb = 0;
  let samples = 0;
  const timer = setInterval(() => {
    // Rebuild every sample: grandchildren are forked after spawn and must be
    // discovered, not captured in a stale map taken before they existed.
    const map = ppidMap();
    parentPeakKb = Math.max(parentPeakKb, vmRssKb(child.pid));
    treePeakKb = Math.max(treePeakKb, treeRssKb(child.pid, map));
    samples++;
  }, SAMPLE_INTERVAL_MS);
  // Don't keep the process alive past the child's exit.
  timer.unref?.();

  const start = performance.now();
  let closeInfo;
  await new Promise((resolve) => {
    child.on("close", (code) => {
      clearInterval(timer);
      closeInfo = { code };
      resolve();
    });
    child.on("error", (err) => {
      clearInterval(timer);
      closeInfo = { code: null, error: err.message };
      resolve();
    });
  });
  // Final sample right after exit (captures anything between the last tick
  // and reaping; gone pids read as 0 and contribute nothing).
  const finalMap = ppidMap();
  parentPeakKb = Math.max(parentPeakKb, vmRssKb(child.pid));
  treePeakKb = Math.max(treePeakKb, treeRssKb(child.pid, finalMap));
  samples++;

  const rusage = child.resourceUsage?.() || {};
  const result = {
    command: [command, ...args].join(" "),
    parent_peak_kb: parentPeakKb,
    tree_peak_kb: treePeakKb,
    samples,
    wall_ms: Math.round(performance.now() - start),
    ru_maxrss_kb: rusage.ru_maxrss || 0,
    exit_code: closeInfo?.code ?? -1,
    success: closeInfo?.code === 0,
    error: closeInfo?.error || null,
    output_chars: stdout.length,
    output_bytes: Buffer.byteLength(stdout, "utf8"),
  };

  // --json-merge: parse child's JSON stdout and merge driver fields with tree-rss metrics.
  // tree-rss metrics win on conflict (wall_ms, success, etc.).
  // shortcut: JSON.parse fails on non-JSON stdout → falls back to tree-rss-only output.
  if (argv.includes("--json-merge") && stdout.trim()) {
    try {
      const parsed = JSON.parse(stdout);
      if (typeof parsed === "object" && parsed !== null) {
        return { ...parsed, ...result };
      }
    } catch {
      /* not JSON — use tree-rss-only output */
    }
  }
  return result;
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);

if (argv.includes("--test")) {
  // Self-check: the child forks /bin/sh -c sleep 0.3 via execSync, so the
  // tree sum MUST exceed the child's own RSS at some sample.
  const result = await measureRun(process.execPath, [
    "-e",
    "import { execSync } from 'node:child_process'; execSync('sleep 0.3');",
  ]);
  console.log(JSON.stringify(result, null, 2));
  const ok =
    result.success &&
    result.samples >= 2 &&
    result.tree_peak_kb > result.parent_peak_kb;
  console.log(
    ok
      ? "SELF-CHECK PASS: grandchild appears in tree RSS sum"
      : "SELF-CHECK FAIL: tree_peak <= parent_peak",
  );
  process.exit(ok ? 0 : 1);
}

const sep = argv.indexOf("--");
if (sep < 0 || sep === argv.length - 1) {
  console.error(
    "Usage: node tree-rss.mjs -- <command> [args...]\n  or: node tree-rss.mjs --test",
  );
  process.exit(2);
}

const [command, ...args] = argv.slice(sep + 1);
const result = await measureRun(command, args);
console.log(JSON.stringify(result, null, 2));
process.exit(result.success ? 0 : 1);
