#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Static analysis: memory leak patterns, unbounded state, concurrency bugs.
// Run: node scripts/audit-memory.mjs [src/lib/]
// Exit 0 = clean, exit 1 = issues found.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const dir = process.argv[2] || "src/lib/";
const issues = [];

function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".mjs") && !f.endsWith(".test.mjs")) check(p);
  }
}

function check(file) {
  const src = readFileSync(file, "utf8");
  const rel = relative(process.cwd(), file);
  const lines = src.split("\n");

  lines.forEach((line, i) => {
    const n = i + 1;

    // P0: release() called without acquired-flag guard
    if (/finally\s*\{[\s\S]*?release\(\)/.test(line)) {
      // Check if the surrounding try has an acquired guard
      const prev = lines.slice(Math.max(0, i - 20), i).join("\n");
      if (
        !prev.includes("acquired") &&
        !prev.includes("Release") &&
        !prev.includes("_scrapeRelease")
      ) {
        // Only flag if this is a raw semaphore.release(), not a wrapper
        if (
          line.includes("semaphore.release()") ||
          line.includes("crawlSemaphore.release()")
        ) {
          issues.push({
            file: rel,
            line: n,
            msg: "Semaphore release() without acquired-flag guard — can go negative",
          });
        }
      }
    }

    // P1: Unbounded Map without eviction
    // Exclude: Maps bounded by small known sets (circuit breakers by engine count,
    // proxy weights by proxy list size). Focus on Maps that accumulate from network/input.
    const KNOWN_BOUNDED_PATTERNS =
      /circuitBreaker|_activeBrowsers|weights|engines/;
    if (
      /new Map\(\)/.test(line) &&
      !line.includes("//") &&
      !KNOWN_BOUNDED_PATTERNS.test(line)
    ) {
      // Check if there's a cap/eviction within 30 lines
      const next = lines.slice(i, Math.min(lines.length, i + 30)).join("\n");
      if (
        !next.includes("size >=") &&
        !next.includes("MAX_") &&
        !next.includes("delete(") &&
        !next.includes("clear()")
      ) {
        issues.push({
          file: rel,
          line: n,
          msg: "Unbounded Map — no cap or eviction found within 30 lines",
        });
      }
    }

    // P1: await import() in finally without try/catch
    if (/finally\s*\{[\s\S]*?await\s+import\(/.test(line)) {
      const next = lines.slice(i, Math.min(lines.length, i + 5)).join("\n");
      if (!next.includes("try") && !next.includes("catch")) {
        issues.push({
          file: rel,
          line: n,
          msg: "await import() in finally without try/catch — can skip cleanup",
        });
      }
    }

    // P1: Static delimiter in MCP framing
    if (
      file.includes("mcp.mjs") &&
      /\[END PAGEHAUL/.test(line) &&
      !line.includes("randomUUID") &&
      !line.includes("_frameNonce")
    ) {
      issues.push({
        file: rel,
        line: n,
        msg: "Static framing delimiter — use random nonce to prevent injection",
      });
    }

    // P2: dns.lookupSync outside startup
    if (/dns\.lookupSync/.test(line) && !file.includes("config.mjs")) {
      issues.push({
        file: rel,
        line: n,
        msg: "dns.lookupSync() blocks event loop — use async dns.promises.lookup",
      });
    }

    // P2: RegExp created inside function (hot path)
    if (/new RegExp\(/.test(line)) {
      const prev = lines.slice(Math.max(0, i - 5), i).join("\n");
      if (
        prev.includes("function ") &&
        !prev.includes("module") &&
        !prev.includes("class ")
      ) {
        const funcName = prev.match(/function\s+(\w+)/)?.[1] || "anonymous";
        issues.push({
          file: rel,
          line: n,
          msg: `new RegExp() inside function ${funcName} — move to module level if hot path`,
        });
      }
    }
  });
}

walk(dir);

if (issues.length === 0) {
  console.log("✅ No memory/concurrency issues found");
  process.exit(0);
}

console.log(`\n❌ Found ${issues.length} issue(s):\n`);
for (const { file, line, msg } of issues) {
  console.log(`  ${file}:${line} — ${msg}`);
}
process.exit(1);
