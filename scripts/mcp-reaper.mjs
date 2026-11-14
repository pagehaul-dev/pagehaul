// SPDX-License-Identifier: MIT
// Reaps orphaned/accumulating MCP server processes to prevent WSL memory drain.
//
// Use:
//   node scripts/mcp-reaper.mjs         # dry run — list what would be killed
//   node scripts/mcp-reaper.mjs --apply # kill them
//
// Only reaps processes that are BOTH:
//   (a) matched by MCP name patterns, AND
//   (b) reparented to PID 1 (true orphans — live MCPs have Claude Code as parent)
//   (c) alive for >= IDLE_MS (30 minutes)
//
// Cron suggestion (run as your user, every 10 min):
//   */10 * * * * node /home/light/projects/pagehaul/scripts/mcp-reaper.mjs --apply >> /tmp/mcp-reaper.log 2>&1
import { execFileSync } from "node:child_process";

const APPLY = process.argv.includes("--apply");
const IDLE_MS = 30 * 60 * 1000; // 30 minutes

const MCP_PATTERNS = [
  "codegraph",
  "playwright-mcp",
  "chrome-devtools-mcp",
  "@playwright/mcp",
];

// Cmdline substrings that protect a process even if it matches above.
const SPARE = ["--test", "npm test", "node --test", "mcp-reaper"];

function isMcpProcess(cmd) {
  const c = cmd.toLowerCase();
  return MCP_PATTERNS.some((p) => c.includes(p));
}

function isSpared(cmd) {
  const c = cmd.toLowerCase();
  return SPARE.some((s) => c.includes(s.toLowerCase()));
}

function main() {
  const list = execFileSync("ps", ["-eo", "pid,ppid,etimes,cmd"], {
    encoding: "utf8",
  }).trim();

  const lines = list.split("\n");
  const targets = [];

  for (const line of lines.slice(1)) {
    const parts = line.trim().split(/\s+/);
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    const etimes = Number(parts[2]);
    const cmd = parts.slice(3).join(" ");
    if (!pid || !cmd) continue;
    if (!isMcpProcess(cmd)) continue;
    if (isSpared(cmd)) continue;
    if (ppid !== 1) continue; // has a live parent — not an orphan
    if (etimes * 1000 < IDLE_MS) continue; // not been around long enough
    targets.push({ pid, ppid, etimes, cmd });
  }

  if (targets.length === 0) {
    console.log("No orphaned MCP processes found.");
    return 0;
  }

  console.log(
    `${targets.length} orphaned MCP process(es) alive >= 30 min (parent=PID 1):`,
  );
  for (const t of targets) {
    const h = Math.floor(t.etimes / 3600);
    const m = Math.floor((t.etimes % 3600) / 60);
    const s = t.etimes % 60;
    console.log(
      `  pid=${t.pid} ppid=${t.ppid} alive=${h}h${m}m${s}s  ${t.cmd.slice(0, 120)}`,
    );
  }

  if (!APPLY) {
    console.log("\nDry run — pass --apply to kill.");
    return 0;
  }

  let killed = 0;
  for (const t of targets) {
    try {
      process.kill(t.pid, "SIGTERM");
      console.log(`  SIGTERM pid=${t.pid}`);
      killed++;
    } catch (e) {
      console.log(`  failed pid=${t.pid}: ${e.message}`);
    }
  }
  console.log(`\nSent SIGTERM to ${killed} process(es).`);
  return 0;
}

process.on("uncaughtException", (e) => {
  console.error("FATAL:", e.message);
  process.exit(2);
});

main();
