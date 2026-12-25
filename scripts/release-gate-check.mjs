#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Release gate checks — runs before npm publish to catch issues CI doesn't cover.
// Usage: node scripts/release-gate-check.mjs

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { checkActionPinEntropy } from "./action-pin-entropy.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "src");
const _WORKFLOW_GLOB = ".github/workflows/*.{yml,yaml}"; // eslint-disable-line no-unused-vars -- reserved for T43
const results = [];

function check(name, fn) {
  try {
    const ok = fn();
    results.push({ name, ok, detail: ok ? "PASS" : "FAIL" });
    console.log(`${ok ? "✅" : "❌"} ${name}`);
  } catch (err) {
    results.push({ name, ok: false, detail: err.message });
    console.log(`❌ ${name}: ${err.message}`);
  }
}

// --- 1. Version sync ---
check("Version sync (package.json ↔ CHANGELOG)", () => {
  const pkg = JSON.parse(readFileSync(join(SRC, "package.json"), "utf8"));
  // release-please writes to src/CHANGELOG.md (relative to package dir)
  const changelog = readFileSync(join(SRC, "CHANGELOG.md"), "utf8");
  if (!changelog.includes(pkg.version)) {
    throw new Error(`Version ${pkg.version} not found in CHANGELOG.md`);
  }
  return true;
});

// --- 1b. VERSION constant sync ---
check("VERSION constant sync (package.json ↔ version.mjs)", () => {
  const pkg = JSON.parse(readFileSync(join(SRC, "package.json"), "utf8"));
  const versionSrc = readFileSync(join(SRC, "lib", "version.mjs"), "utf8");
  const match = versionSrc.match(/VERSION\s*=\s*['"]([^'"]+)['"]/);
  if (!match) throw new Error("Could not parse VERSION from version.mjs");
  if (match[1] !== pkg.version) {
    throw new Error(
      `version.mjs VERSION "${match[1]}" ≠ package.json version "${pkg.version}"`,
    );
  }
  return true;
});

// --- 2. npm pack --dry-run ---
check("npm pack --dry-run", () => {
  const output = execSync("npm pack --dry-run 2>&1", {
    cwd: SRC,
    encoding: "utf8",
  });
  if (output.includes("ERR!")) throw new Error(output.slice(0, 200));
  // Fail on forbidden tarball prefixes (anchored per line — a bare substring match
  // false-positives on 'latest/', 'contest/', etc. npm pack lists one path per line).
  for (const prefix of ["tests/", "coverage/", ".vault/", "scripts/"]) {
    const leaked = output
      .split("\n")
      .some((line) => line.trimStart().startsWith(prefix));
    if (leaked) throw new Error(`Forbidden tarball prefix: ${prefix}`);
  }
  return true;
});

// --- 3. License audit (GPL/AGPL) ---
check("License audit (no GPL/AGPL deps)", () => {
  const nmDir = join(SRC, "node_modules");
  if (!existsSync(nmDir)) throw new Error("node_modules not found");
  const pkgs = readdirSync(nmDir).filter((d) => !d.startsWith("."));
  const bad = [];
  for (const pkg of pkgs) {
    const pkgDir = join(nmDir, pkg);
    // Recurse into @scope dirs — a scoped GPL/AGPL dep (e.g. @scope/foo) is
    // otherwise silently skipped by the one-level readdir.
    const targets = pkg.startsWith("@")
      ? readdirSync(pkgDir)
          .filter((d) => !d.startsWith("."))
          .map((sub) => join(pkgDir, sub))
      : [pkgDir];
    for (const target of targets) {
      try {
        const meta = JSON.parse(
          readFileSync(join(target, "package.json"), "utf8"),
        );
        const lic = (meta.license || "").toString().toLowerCase();
        if (lic.includes("gpl") || lic.includes("agpl")) {
          bad.push(`${target.replace(nmDir + "/", "")}: ${meta.license}`);
        }
      } catch {
        /* skip unreadable */
      }
    }
  }
  if (bad.length) throw new Error(`GPL/AGPL deps: ${bad.join(", ")}`);
  return true;
});

// --- 4. Lockfile integrity ---
check("Lockfile integrity", () => {
  const lockfile = join(SRC, "package-lock.json");
  if (!existsSync(lockfile)) throw new Error("package-lock.json missing");
  execSync("npm ls --json 2>&1", { cwd: SRC, encoding: "utf8" });

  // npm ls returns exit 0 when all deps resolve
  return true;
});

// --- 5. Dangerous pattern grep ---
check("No eval/Function/vm/child_process in src/**", () => {
  const libFiles = readdirSync(join(SRC, "lib")).filter((f) =>
    f.endsWith(".mjs"),
  );
  // prepend "lib/" so join(SRC, file) resolves src/lib/<file>, not src/<file>
  const srcFiles = [
    ...libFiles.map((f) => `lib/${f}`),
    "scrape.mjs",
    "serve.mjs",
  ];
  // execFileSync/spawnSync are safe (no shell). Match only dangerous APIs.
  const dangerous =
    /\beval\s*\(|new\s+Function\s*\(|child_process\.(exec|execSync)\s*\(|vm\.run(InContext|InThisContext)\s*\(/;
  const found = [];
  for (const file of srcFiles) {
    const filePath = join(SRC, file);
    if (!existsSync(filePath)) continue;
    const content = readFileSync(filePath, "utf8");
    if (dangerous.test(content)) found.push(file);
  }
  if (found.length)
    throw new Error(`Dangerous patterns in: ${found.join(", ")}`);
  return true;
});

// --- 6. Security tests ---
check("Security tests (subset)", () => {
  const securityDir = join(SRC, "tests", "security");
  if (!existsSync(securityDir)) {
    console.log("  ⚠ security tests directory not found — skipping");
    return true;
  }
  const output = execSync(
    "node --test-force-exit --test tests/security/server-security.test.mjs tests/security/supply-chain.test.mjs tests/security/test-hardening.test.mjs tests/security/security-regression.test.mjs tests/security/workflow-interpolation.test.mjs 2>&1",
    { cwd: SRC, encoding: "utf8", timeout: 60_000 },
  );
  // "ℹ fail 0" is normal — only fail on non-zero count
  const failMatch = output.match(/ℹ fail (\d+)/);
  if (failMatch && parseInt(failMatch[1], 10) > 0) {
    throw new Error(`Security tests failed: ${failMatch[1]} failures`);
  }
  return true;
});

// --- 7. CHANGELOG entry ---
check("CHANGELOG has version entry", () => {
  // release-please writes to src/CHANGELOG.md (relative to package dir)
  const changelog = readFileSync(join(SRC, "CHANGELOG.md"), "utf8");
  const pkg = JSON.parse(readFileSync(join(SRC, "package.json"), "utf8"));
  // Look for ## [version] or ## version pattern
  // why: escape every regex metacharacter in the version, not just dots — a
  // version containing any metachar must not break the CHANGELOG match pattern.
  const escapedVersion = pkg.version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`##\\s*\\[?${escapedVersion}\\]?`, "i");
  if (!pattern.test(changelog)) {
    throw new Error(`No CHANGELOG entry for version ${pkg.version}`);
  }
  return true;
});

// --- 8. Action Pin Entropy (FL-30) ---
check("Action pin entropy (FL-30)", () => {
  const { pass, results } = checkActionPinEntropy();
  if (!pass) {
    const failures = results.filter((r) => !r.ok);
    throw new Error(
      `Action pin entropy failures: ${failures.map((f) => `${f.file}: ${f.ref} — ${f.reason}`).join("; ")}`,
    );
  }
  // Log warnings for semantic version tags
  const warnings = results.filter((r) => r.warn);
  if (warnings.length > 0) {
    for (const w of warnings) {
      console.log(`  ⚠ ${w.file}: ${w.ref} — ${w.warn}`);
    }
  }
  return true;
});

// --- Summary ---
console.log("\n" + "─".repeat(50));
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
console.log(`${passed}/${results.length} checks passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nFailed checks:");
  for (const r of results.filter((r) => !r.ok)) {
    console.log(`  • ${r.name}: ${r.detail}`);
  }
}
process.exit(failed > 0 ? 1 : 0);
