#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/drive-firecrawl.mjs
 *
 * Drive Firecrawl Local against one URL; emit one JSON measurement object.
 *
 * Wraps the Rust binary's CLI (verified post-install: v0.1.1).
 * Uses `scrape --markdown` for clean markdown output (no JSON envelope),
 * comparable to pagehaul's markdown format.
 *
 * Usage:
 *   node benchmark/drive-firecrawl.mjs <url>
 */

import { execFileSync, spawnSync } from "node:child_process";

const url = process.argv[2];
// Guard: a leading '-' would be parsed as a flag by the child binary (argv
// smuggling) — a URL never starts with one, so refuse instead of forwarding.
if (!url || url.startsWith("-")) {
  console.error("usage: node benchmark/drive-firecrawl.mjs <url>");
  process.exit(1);
}
const record = {
  tool: "firecrawl",
  url,
  firecrawl_version: "unknown",
  ok: false,
  wall_ms: 0,
  body_len: 0,
  text_len: 0,
  markdown_len: 0,
  error: null,
};

const bin = "firecrawl-local";
try {
  const check = spawnSync(bin, ["--version"], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (check.status === 0) record.firecrawl_version = check.stdout.trim();
} catch {
  /* version unknown — use default */
}

const t0 = Date.now();
try {
  // `scrape --markdown <url>` prints only the markdown text to stdout.
  // Verified: `firecrawl-local scrape --help` (v0.1.1).
  const stdout = execFileSync(bin, ["scrape", "--markdown", url], {
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 10 * 1024 * 1024, // 10MB cap
  });
  record.wall_ms = Date.now() - t0;
  record.body_len = Buffer.byteLength(stdout, "utf8");
  record.text_len = stdout.length;
  record.markdown_len = stdout.length;
  record.ok = true;
} catch (exc) {
  record.error = exc?.message ?? String(exc);
  record.wall_ms = Date.now() - t0;
}

process.stdout.write(JSON.stringify(record) + "\n");
