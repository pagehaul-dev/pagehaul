#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Post-pack smoke test: verifies the npm tarball's declared bins actually work.
 * Run from repo root: node scripts/pack-bin-smoke.mjs
 * Used by Task 6 (publish gate) and Task 9 (hostile-MCP regression).
 */
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const SRC = join(ROOT, "src");

// --- helpers ---
const run = (cmd, opts = {}) => {
  try {
    return execSync(cmd, {
      timeout: 120_000,
      encoding: "utf8",
      cwd: SRC,
      ...opts,
    });
  } catch (err) {
    const msg = `${opts.label || cmd} failed: exit ${err.status} signal=${err.signal ?? "none"} — ${(err.stderr || err.stdout || "").slice(0, 500)}`;
    throw Object.assign(new Error(msg), { cause: err });
  }
};
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

let tmpDir;
let packedTarball; // cleanup target — npm pack drops the .tgz into src/, gitignored but accumulating
try {
  // 1. Read declared bin count from package.json (not hardcoded)
  const pkg = JSON.parse(readFileSync(join(SRC, "package.json"), "utf8"));
  const binEntries = Object.entries(pkg.bin || {});
  const expectedBins = binEntries.length;
  console.log(
    `bin-smoke: expected bins = ${expectedBins} (${binEntries.map(([k]) => k).join(", ")})`,
  );

  // 2. Pack (npm pack prints the tarball name to stdout on success)
  const tarball = run("npm pack --ignore-scripts", { label: "npm pack" })
    .trim()
    .split("\n")
    .pop();
  packedTarball = tarball;
  console.log(`bin-smoke: packed ${tarball}`);

  // 3. Install into temp prefix
  // why: --prefer-offline/--no-audit/--no-fund — a cold registry can exceed the
  // 120s execSync timeout on metadata+audit round-trips alone (observed campaign
  // v3); these flags cut the network surface to the tarball's own deps.
  tmpDir = mkdtempSync(join(tmpdir(), "ph-smoke-"));
  run(
    `npm i --prefix "${tmpDir}" --ignore-scripts --no-save --prefer-offline --no-audit --no-fund "${join(SRC, tarball)}"`,
    { label: "npm install tarball" },
  );

  let passed = 0;
  for (const [name] of binEntries) {
    const binPath = join(tmpDir, "node_modules", ".bin", name);

    // 4a. --version or --help must exit 0 + produce output
    // mcp.mjs has no --version handler (it's a JSON-RPC-only server), so skip
    // the flag test for pagehaul-mcp — it would hang waiting on stdin.
    if (name !== "pagehaul-mcp") {
      let out = "";
      try {
        out = run(`"${binPath}" --version`).trim();
      } catch {
        out = run(`"${binPath}" --help`).trim();
      }
      assert(out.length > 0, `${name}: --version/--help returned empty stdout`);
      console.log(`bin-smoke: ${name} --version → ${out.slice(0, 60)}`);
    }

    // 4b. MCP-specific: pipe JSON-RPC initialize + tools/list, assert tools in output
    if (name === "pagehaul-mcp") {
      const jsonrpc = [
        '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}',
        '{"jsonrpc":"2.0","method":"notifications/initialized"}',
        '{"jsonrpc":"2.0","id":2,"method":"tools/list"}',
      ].join("\n");
      const mcpOut = execSync(`"${binPath}"`, {
        input: jsonrpc,
        timeout: 15_000,
        encoding: "utf8",
      });
      const hasTools = mcpOut.split("\n").some((l) => l.includes('"tools"'));
      assert(
        hasTools,
        "pagehaul-mcp: tools/list returned no tools array in stdout",
      );
      console.log(`bin-smoke: ${name} tools/list → ok`);
    }

    passed++;
  }

  console.log(`bin-smoke: PASS (${passed}/${expectedBins} bins)`);
  process.exit(0);
} catch (err) {
  console.error(`bin-smoke: FAIL — ${err.message}`);
  process.exit(1);
} finally {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  // why: npm pack leaves the tarball in src/ — gitignored (invisible), but it
  // accumulates across runs/version bumps. Remove what this run created.
  if (packedTarball) rmSync(join(SRC, packedTarball), { force: true });
}
