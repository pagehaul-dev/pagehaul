#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Post-pack smoke test: verifies the npm tarball's declared bins actually work.
 * Run from repo root: node scripts/pack-bin-smoke.mjs
 * Used by Task 6 (publish gate) and Task 9 (hostile-MCP regression).
 */
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const SRC = join(ROOT, "src");

// --- helpers ---
// why: execFileSync with an argv array and shell:false — no shell quoting, so
// paths with spaces/metacharacters can't break or inject.
const run = (cmd, args, opts = {}) => {
  try {
    return execFileSync(cmd, args, {
      timeout: 120_000,
      encoding: "utf8",
      shell: false,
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
try {
  // 1. Read declared bin count from package.json (not hardcoded)
  const pkg = JSON.parse(readFileSync(join(SRC, "package.json"), "utf8"));
  const binEntries = Object.entries(pkg.bin || {});
  const expectedBins = binEntries.length;
  console.log(
    `bin-smoke: expected bins = ${expectedBins} (${binEntries.map(([k]) => k).join(", ")})`,
  );

  // 2. Create the temp dir BEFORE packing so the tarball lands there, never in src/
  tmpDir = mkdtempSync(join(tmpdir(), "ph-smoke-"));

  // 3. Pack (npm pack prints the tarball name to stdout on success)
  // why: --pack-destination keeps the .tgz in tmpDir — the old run left one in
  // src/ (gitignored but accumulating) and cleaned it up in a way that raced it.
  const tarball = run(
    "npm",
    ["pack", "--ignore-scripts", `--pack-destination=${tmpDir}`],
    {
      label: "npm pack",
    },
  )
    .trim()
    .split("\n")
    .pop();
  console.log(`bin-smoke: packed ${tarball}`);

  // 4. Install into temp prefix (the tarball now lives in tmpDir, not src/)
  // why: --prefer-offline/--no-audit/--no-fund — a cold registry can exceed the
  // 120s execSync timeout on metadata+audit round-trips alone (observed campaign
  // v3); these flags cut the network surface to the tarball's own deps.
  run(
    "npm",
    [
      "i",
      "--prefix",
      tmpDir,
      "--ignore-scripts",
      "--no-save",
      "--prefer-offline",
      "--no-audit",
      "--no-fund",
      join(tmpDir, tarball),
    ],
    { label: "npm install tarball" },
  );

  // 5. Resolve each declared bin to its JS entry in the installed package so the
  // bins run on any platform: a Windows .cmd shim can't be exec'd directly
  // (EINVAL on Node 22/24) and a shebang needs a POSIX shell, so invoke the JS
  // entry through node instead of the shim.
  const installedPkg = JSON.parse(
    readFileSync(
      join(tmpDir, "node_modules", pkg.name, "package.json"),
      "utf8",
    ),
  );
  const installedBins = Object.entries(installedPkg.bin || {});
  const binJs = (name) => {
    const entry = installedBins.find(([binName]) => binName === name);
    assert(entry, `${name}: not declared in installed ${pkg.name} bin field`);
    return join(tmpDir, "node_modules", pkg.name, entry[1]);
  };

  let passed = 0;
  for (const [name] of binEntries) {
    const binJsPath = binJs(name);

    // 4a. --version or --help must exit 0 + produce output
    // mcp.mjs has no --version handler (it's a JSON-RPC-only server), so skip
    // the flag test for pagehaul-mcp — it would hang waiting on stdin.
    if (name !== "pagehaul-mcp") {
      let out = "";
      try {
        out = run(process.execPath, [binJsPath, "--version"], {
          label: `${name} --version`,
          cwd: tmpDir,
        }).trim();
      } catch {
        out = run(process.execPath, [binJsPath, "--help"], {
          label: `${name} --help`,
          cwd: tmpDir,
        }).trim();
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
      const mcpOut = run(process.execPath, [binJsPath], {
        label: `${name} jsonrpc`,
        cwd: tmpDir,
        input: jsonrpc,
        timeout: 15_000,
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
  // why: no process.exit(0) — it would skip the finally cleanup below; falling
  // through keeps exit code 0 and still removes tmpDir.
} catch (err) {
  console.error(`bin-smoke: FAIL — ${err.message}`);
  // why: process.exitCode (not process.exit(1)) so the finally cleanup runs.
  process.exitCode = 1;
} finally {
  // why: maxRetries/retryDelay ride out Windows EBUSY/EPERM while the installer
  // releases handles; force tolerates an already-gone tmpDir.
  if (tmpDir)
    rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
}
