// SPDX-License-Identifier: MIT
/**
 * preflight.mjs — pre-push guardrail battery runner.
 *
 * Usage: node scripts/preflight.mjs [--fast] [--fix]
 *
 * Runs the guardrail battery in order, runs ALL checks (no stop-at-first),
 * prints per-check PASS/FAIL to stderr with file:line + fix command where
 * available, and exits 0 when every check passes and 1 when any check fails.
 *
 * Battery order:
 *   1. leak-scan    detect-private over tracked + untracked worktree files
 *                     (ALWAYS first, never skippable)
 *   2. internal-tokens public root docs free of internal PR/T/FL/OC/H3 tokens
 *   3. docs-sync    .vault/scripts/sync-docs.mjs --check
 *                     + scripts/sync-shipped-docs.mjs --check
 *                     (drift auto-heals via the generators under --fast/--fix;
 *                     full battery without either flag stays strict)
 *   4. lint-format  npm run lint + format:check in src/ (Prettier drift
 *                     auto-heals via `npm run format` under --fast/--fix so a
 *                     style-only failure can never deadlock the Bash gate)
 *   5. release-gate node scripts/release-gate-check.mjs
 *   6. tests        npm test in src/ (full mode only — skipped under --fast)
 *
 * A failing check is rerun once; a second failure blocks. A check that passes
 * on its rerun is reported PASS with a "flaky" warning on stderr.
 *
 * Test seam: PREFLIGHT_TEST_CHECKS=1 plus PREFLIGHT_TEST_CHECKS_LIST pointing
 * at a JSON file of stubbed { name, cmd, fast } entries replaces the real
 * registry, so the runner can be tested without running npm test/lint/etc.
 */

import { spawnSync } from "node:child_process";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const SRC = join(REPO_ROOT, "src");

const FAST = process.argv.includes("--fast");
// --fix: explicit self-heal (same heal the --fast hook gate applies).
const FIX = process.argv.includes("--fix");
// --check: strict verification — mutually exclusive with --fix (heal).
const CHECK = process.argv.includes("--check");
if (CHECK && FIX) {
  process.stderr.write("error: --check and --fix are mutually exclusive\n");
  process.exit(1);
}
// Heal only under explicit --fix, never under --check or --fast alone.
const HEAL = FIX && !CHECK;
const QUICK_TIMEOUT_MS = 60_000; // per-check cap for spawned quick checks
const TESTS_TIMEOUT_MS = 10 * 60_000; // the full suite needs the whole budget

const TEST_SEAM = process.env.PREFLIGHT_TEST_CHECKS === "1";
const CHECKS_LIST_PATH = process.env.PREFLIGHT_TEST_CHECKS_LIST;

// One battery entry: { name, cmd, fast }.
// cmd is either a spawnable string[] or a no-arg function returning
// { ok: boolean, detail?: string }. fast: true → skipped under --fast.
const CHECKS = (() => {
  if (TEST_SEAM) {
    if (!CHECKS_LIST_PATH) {
      throw new Error(
        "PREFLIGHT_TEST_CHECKS=1 requires PREFLIGHT_TEST_CHECKS_LIST",
      );
    }
    return JSON.parse(readFileSync(CHECKS_LIST_PATH, "utf8"));
  }
  return [
    { name: "leak-scan", cmd: leakScanCmd(), fast: false },
    { name: "internal-tokens", cmd: internalTokensCheck, fast: false },
    { name: "docs-sync", cmd: docsSyncCheck, fast: false },
    { name: "lint-format", cmd: lintFormatCheck, fast: false },
    { name: "release-gate", cmd: releaseGateCheck, fast: true },
    { name: "tests", cmd: testsCheck, fast: true },
  ];
})();

// ── Check 1: leak scan (detect-private, tracked + untracked worktree files) ─

function untrackedFiles() {
  try {
    const out = execFileSync(
      "git",
      ["ls-files", "--others", "--exclude-standard"],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    return out.split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function leakScanCmd() {
  let tracked;
  try {
    tracked = execFileSync("git", ["ls-files"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    })
      .split("\n")
      .filter(Boolean);
  } catch {
    tracked = [];
  }
  return [
    "node",
    "scripts/detect-private.mjs",
    "--",
    ...tracked,
    ...untrackedFiles(),
  ];
}

// ── Check 2: internal tokens in public root docs ───────────────────────────

// Same four root shadows the unit pin (src/tests/deinternalize-tokens.test.mjs)
// covers — the battery-level counterpart of that check.
const PUBLIC_ROOT_DOCS = [
  "CLAUDE.md",
  "AGENTS.md",
  "README.md",
  "QUICKSTART.md",
];

// Mirror of src/tests/deinternalize-tokens.test.mjs: the battery-level
// counterpart keeping internal PR/T/FL/OC/H3/campaign tokens out of public docs.
const INTERNAL_TOKENS = [
  /\bPR[1-5]\b/,
  /\bT\d{2}\b/,
  /\bFL-\d+\b/,
  /\bOC\d\b/,
  /\bH3\b/,
  /\bPhase \d/,
  /campaign[ -]v[34]/,
  /\(V[14]\)/,
  /\(ingested\)/,
  /\(council follow-ups\)/,
  /council 20\d\d-\d\d-\d\d/,
  /`(?![0-9]{7}`)[0-9a-f]{7}`/,
];

function internalTokensCheck() {
  const offenders = [];
  for (const name of PUBLIC_ROOT_DOCS) {
    const path = join(REPO_ROOT, name);
    if (!existsSync(path)) continue;
    const lines = readFileSync(path, "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      for (const pat of INTERNAL_TOKENS) {
        if (pat.test(lines[i])) offenders.push(`${name}:${i + 1}`);
      }
    }
  }
  if (offenders.length === 0) return { ok: true };
  return {
    ok: false,
    detail: `internal tokens leaked into public docs:\n  ${offenders.join(
      "\n  ",
    )}`,
  };
}

// ── Check 3: docs sync ─────────────────────────────────────────────────────

function docsSyncCheck() {
  const problems = [];
  const vaultScript = join(REPO_ROOT, ".vault", "scripts", "sync-docs.mjs");
  const steps = [
    {
      cmd: ["node", join(".vault", "scripts", "sync-docs.mjs"), "--check"],
      skip: !existsSync(vaultScript),
      skipNote:
        ".vault/scripts/sync-docs.mjs not present — local-only maintainer tooling",
    },
    { cmd: ["node", "scripts/sync-shipped-docs.mjs", "--check"] },
  ];
  for (const step of steps) {
    if (step.skip) {
      process.stderr.write(`PASS docs-sync (skipped: ${step.skipNote})\n`);
      continue;
    }
    const res = spawnSync(step.cmd[0], step.cmd.slice(1), {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: QUICK_TIMEOUT_MS,
    });
    if (res.status !== 0) {
      problems.push((res.stderr || res.stdout || "").trim().split("\n")[0]);
    }
  }
  // Self-heal (council option F extended to docs-sync, 2026-12-08): generated
  // docs drift deterministically from their sources, and the per-Bash hook
  // blocks the generator command that fixes it — same deadlock class as the
  // lint-format heal. Under --fast (per-Bash hook) or --fix, regenerate once
  // and re-check. Full battery without either flag stays strict (pre-push
  // gate). Vault sync is local-only maintainer tooling; heal it only if present.
  if (
    problems.length > 0 &&
    HEAL &&
    existsSync(join(REPO_ROOT, "scripts", "sync-shipped-docs.mjs"))
  ) {
    const heal = (args) =>
      spawnSync("node", args, {
        cwd: REPO_ROOT,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: QUICK_TIMEOUT_MS,
      });
    const vaultScriptPath2 = join(
      REPO_ROOT,
      ".vault",
      "scripts",
      "sync-docs.mjs",
    );
    const vault = existsSync(vaultScriptPath2)
      ? heal([join(".vault", "scripts", "sync-docs.mjs")])
      : null;
    const shipped = heal(["scripts/sync-shipped-docs.mjs"]);
    if ((vault === null || vault.status === 0) && shipped.status === 0) {
      let recheckVault = null;
      if (vault !== null) {
        recheckVault = spawnSync(
          "node",
          [join(".vault", "scripts", "sync-docs.mjs"), "--check"],
          {
            cwd: REPO_ROOT,
            encoding: "utf8",
            stdio: ["pipe", "pipe", "pipe"],
            timeout: QUICK_TIMEOUT_MS,
          },
        );
      }
      const recheckShipped = spawnSync(
        "node",
        ["scripts/sync-shipped-docs.mjs", "--check"],
        {
          cwd: REPO_ROOT,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
          timeout: QUICK_TIMEOUT_MS,
        },
      );
      if (
        (recheckVault === null || recheckVault.status === 0) &&
        recheckShipped.status === 0
      ) {
        process.stderr.write(
          "  docs-sync: generated docs auto-healed (sync-shipped-docs)\n",
        );
        return { ok: true };
      }
    }
  }
  if (problems.length === 0) return { ok: true };
  return {
    ok: false,
    detail: `docs sync drift:\n  ${problems.join("\n  ")}`,
  };
}

// ── Check 4: lint + format ─────────────────────────────────────────────────

function lintFormatCheck() {
  const run = (script) =>
    spawnSync("npm", ["run", script], {
      cwd: SRC,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 180_000,
    });
  const lint = run("lint");
  if (lint.status !== 0) {
    return { ok: false, detail: (lint.stderr || lint.stdout || "").trim() };
  }
  let fmt = run("format:check");
  if (fmt.status === 0) return { ok: true };
  // Self-heal (council option F, 2026-12-08): a style-only failure must never
  // deadlock the Bash gate — the formatter IS the fix, and the hook blocks the
  // very command that would run it. Under --fast (per-Bash hook) or --fix,
  // heal Prettier drift deterministically, then re-check once. Full battery
  // without either flag stays strict (pre-push gate). Leak-scan unaffected.
  if (!HEAL) {
    return { ok: false, detail: (fmt.stderr || fmt.stdout || "").trim() };
  }
  const healed = run("format");
  if (healed.status !== 0) {
    return { ok: false, detail: (healed.stderr || healed.stdout || "").trim() };
  }
  fmt = run("format:check");
  if (fmt.status !== 0) {
    return { ok: false, detail: (fmt.stderr || fmt.stdout || "").trim() };
  }
  process.stderr.write(
    "  lint-format: Prettier drift auto-healed (npm run format)\n",
  );
  return { ok: true };
}

// ── Check 5: release gate ──────────────────────────────────────────────────

function releaseGateCheck() {
  const res = spawnSync("node", ["scripts/release-gate-check.mjs"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 300_000,
  });
  return {
    ok: res.status === 0,
    detail: (res.stdout || res.stderr || "").trim(),
  };
}

// ── Check 6: tests (full mode only) ────────────────────────────────────────

function testsCheck() {
  const res = spawnSync("npm", ["test"], {
    cwd: SRC,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: TESTS_TIMEOUT_MS,
  });
  return {
    ok: res.status === 0,
    detail: (res.stdout || res.stderr || "").trim(),
  };
}

// ── Runner ─────────────────────────────────────────────────────────────────

function runCheck(check) {
  if (typeof check.cmd === "function") {
    try {
      const out = check.cmd();
      return { ok: out.ok === true, output: out.detail || "" };
    } catch (err) {
      return { ok: false, output: err.message };
    }
  }
  try {
    const res = spawnSync(check.cmd[0], check.cmd.slice(1), {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: QUICK_TIMEOUT_MS,
    });
    return {
      ok: res.status === 0,
      output: (res.stdout || "") + (res.stderr || ""),
    };
  } catch (err) {
    // e.g. missing binary (ENOENT) — report clean FAIL instead of crashing
    return { ok: false, output: err.message };
  }
}

const FIX_COMMANDS = {
  "leak-scan":
    "review the flagged files; path-only violations: node scripts/detect-private.mjs --staged --fix",
  "internal-tokens": "remove the internal token from each named file:line",
  "docs-sync":
    "node .vault/scripts/sync-docs.mjs && node scripts/sync-shipped-docs.mjs",
  "lint-format": "cd src && npm run lint:fix && npm run format",
  "release-gate":
    "fix the checks reported by node scripts/release-gate-check.mjs",
  tests: "cd src && npm test and fix the failing tests",
};

function fixCommand(check) {
  return FIX_COMMANDS[check.name] ?? `review the failing check: ${check.name}`;
}

// Extract a file:line locator (e.g. CLAUDE.md:42) from check output, if any.
function fileLineLocator(output) {
  const m = output.match(/\b([A-Za-z0-9_./-]+\.[A-Za-z0-9]+:\d+)\b/);
  return m ? m[1] : null;
}

const failures = [];

for (const check of CHECKS) {
  if (FAST && check.fast) continue;

  let result = runCheck(check);
  if (!result.ok && !CHECK) {
    result = runCheck(check);
    if (result.ok) {
      process.stderr.write(
        `  flaky: ${check.name} — first run failed, reran once, passed\n`,
      );
      process.stderr.write(`PASS ${check.name}\n`);
      continue;
    }
  }

  if (result.ok) {
    process.stderr.write(`PASS ${check.name}\n`);
  } else {
    failures.push(check);
    const locator = fileLineLocator(result.output);
    process.stderr.write(
      `FAIL ${check.name}${locator ? ` — ${locator}` : ""}\n`,
    );
    const body = result.output.trim();
    if (body) {
      process.stderr.write(`  ${body.split("\n").slice(-12).join("\n  ")}\n`);
    }
    process.stderr.write(`  fix: ${fixCommand(check)}\n`);
  }
}

if (failures.length === 0) {
  if (FAST) process.stderr.write("quick check passed\n");
  process.exit(0);
}

process.stderr.write(
  `\n${failures.length} check(s) FAILED — preflight blocked\n`,
);
process.exit(1);
