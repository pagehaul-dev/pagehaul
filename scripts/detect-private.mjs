#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * detect-private.mjs — Git hook scanner for private content.
 *
 * 3-layer detection:
 *   1. File path patterns  (filenames that should never be tracked)
 *   2. Secret patterns     (inline API keys, tokens, private keys)
 *   3. Entropy check       (long high-entropy strings = likely secret)
 *
 * Usage:
 *   node scripts/detect-private.mjs --staged          # pre-commit
 *   node scripts/detect-private.mjs                   # pre-push (all tracked)
 *   node scripts/detect-private.mjs --staged --fix    # auto-remove offenders
 *   node scripts/detect-private.mjs file1.mjs ...     # scan specific files
 */

import { readFileSync, existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { extname } from "node:path";

// ── CLI args ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const FIX = args.includes("--fix");
const STAGED = args.includes("--staged");
const QUIET = args.includes("--quiet");
const FILES = args.filter((a) => !a.startsWith("--"));

// ── File path patterns ──────────────────────────────────────────────────────
// Match if the tracked file path contains any of these (case-insensitive).

const SENSITIVE_PATH_PATTERNS = [
  // Env files (exact .env + .env.* variants)
  /(^|\/)\.env(\.|$)/i,
  // Private directories
  /(^|\/)\.ssh\//i,
  /(^|\/)\.gnupg\//i,
  /(^|\/)\.aws\//i,
  /(^|\/)\.kube\//i,
  /(^|\/)\.password-store\//i,
  // Key / cert files
  /\.pem$/i,
  /\.key$/i,
  /\.cert$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /id_rsa/i,
  /id_ed25519/i,
  /id_ecdsa/i,
  // Config files that commonly hold secrets
  /(^|\/)credentials/i,
  /(^|\/)secrets(\.|$)/i,
  // Kilo AI agent state
  /(^|\/)\.kilo\//i,
  // Private vault and internal docs
  /(^|\/)\.vault\//i,
  /(^|\/)\.claude\//i,
  /(^|\/)\.agents\//i,
  /(^|\/)\.execution\//i,
  /(^|\/)\.codegraph\//i,
  /(^|\/)\.superpowers\//i,
  /(^|\/)docs\/superpowers\//i,
  /(^|\/)security-audit-plan\.md$/i,
  /(^|\/)CLAUDE-SESSION\.md$/i,
];

// ── Inline secret patterns ──────────────────────────────────────────────────

const SECRET_PATTERNS = [
  // Private key blocks (full PEM or single-line)
  /-----BEGIN\s+(RSA|EC|DSA|OPENSSH|PGP|PRIVATE)\s+KEY-----/i,
  // AWS
  /AKIA[0-9A-Z]{16}/,
  // OpenAI
  /sk-[a-zA-Z0-9]{20,}/,
  // Anthropic
  /sk-ant-[a-zA-Z0-9-]{20,}/,
  // GitHub
  /ghp_[a-zA-Z0-9]{36}/,
  /github_pat_[a-zA-Z0-9_]{20,}/,
  // Internal path references (vault, superpowers, internal docs)
  /\.vault\/[A-Za-z0-9_./-]+\.md/,
  /docs\/superpowers\//,
  /security-audit-plan\.md/,
  /CLAUDE-SESSION\.md/,
  // Generic high-confidence tokens (stop at URL delimiters & | to avoid query string FPs)
  /(?:api[_-]?key|apikey)\s*[:=]\s*["']?[a-zA-Z0-9_-]{16,}/i,
  /(?:token|secret|password|passwd|pwd)\s*[:=]\s*["']?[^\s"'&|]{12,}/i,
  /(?:access[_-]?key|secret[_-]?key)\s*[:=]\s*["']?[a-zA-Z0-9_-]{12,}/i,
];

// ── Allowlist: safe files that match sensitive patterns but should be tracked ─

const ALLOWLIST_PATTERNS = [
  /\.env\.example$/i,
  // These files legitimately reference internal paths (vault sync, gitignore config, docs)
  /\.gitignore$/i,
  /\.dockerignore$/i,
  /CLAUDE\.md$/i,
  /AGENTS\.md$/i,
  /scripts\/sync-docs\.mjs$/i,
  /scripts\/detect-private\.mjs$/i,
];

// ── Binary file extensions (skip content scanning — path patterns still apply) ─

const BINARY_EXT = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".tiff",
  ".svg",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".zip",
  ".tar",
  ".gz",
  ".bz2",
  ".xz",
  ".7z",
  ".rar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".mp3",
  ".mp4",
  ".avi",
  ".mov",
  ".webm",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".sqlite",
  ".db",
  ".heapsnapshot",
]);

// ── Known false-positive exclusions (content patterns) ──────────────────────

const FP_EXCLUSIONS = [
  // SHA hashes (64 hex chars) — common in checksums, build artifacts
  /\b[0-9a-f]{64}\b/i,
  // UUIDs
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
  // License hashes / integrity fields in package manifests
  /integrity\s+(?:sha\d+-)/i,
];

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Get tracked files from git, optionally filtered to staged changes. */
function getGitFiles(staged) {
  if (staged) {
    // Added, copied, modified, or renamed (catches renames to sensitive paths)
    return execFileSync(
      "git",
      ["diff", "--cached", "--name-only", "--diff-filter=ACMR"],
      {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      },
    )
      .split("\n")
      .filter(Boolean);
  }
  return execFileSync("git", ["ls-files"], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  })
    .split("\n")
    .filter(Boolean);
}

/** Check if a file path matches any sensitive path pattern (allowlist excluded). */
function matchesPathPattern(filePath) {
  // Allowlist: safe files that match sensitive patterns but are intentionally tracked
  if (ALLOWLIST_PATTERNS.some((p) => p.test(filePath))) return null;

  for (const pattern of SENSITIVE_PATH_PATTERNS) {
    if (pattern.test(filePath)) return pattern;
  }
  return null;
}

/** Check if a file is binary (by extension). */
function isBinary(filePath) {
  return BINARY_EXT.has(extname(filePath).toLowerCase());
}

/** Check content for secret patterns. Returns first matching line number or null. */
function findSecretPattern(content) {
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(lines[i])) return i + 1;
    }
  }
  return null;
}

/** Check for high-entropy strings that look like credentials. Returns line numbers. */
function findHighEntropyStrings(content) {
  const results = [];
  const lines = content.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Match strings that look like credential values:
    //   key = "abc123..." or token: 'xyz789...'
    const credentialLike = line.match(/["']([a-zA-Z0-9_-]{32,})["']/g);
    if (!credentialLike) continue;

    for (const match of credentialLike) {
      const value = match.slice(1, -1);
      // Skip UUIDs and SHA hashes
      if (FP_EXCLUSIONS.some((p) => p.test(value))) continue;
      // Must have mixed case + digits (not just lowercase hex)
      const hasUpper = /[A-Z]/.test(value);
      const hasLower = /[a-z]/.test(value);
      const hasDigit = /[0-9]/.test(value);
      const hasSpecial = /[_-]/.test(value);
      // At least 3 of 4 character classes = likely not a simple hex hash
      const classes = [hasUpper, hasLower, hasDigit, hasSpecial].filter(
        Boolean,
      ).length;
      if (classes >= 3) {
        results.push(i + 1);
        break; // one report per line
      }
    }
  }
  return results;
}

/** Print formatted violation. */
function printViolation(filePath, type, detail) {
  const prefix = FIX ? "[fix]" : "[blocked]";
  console.error(`  ${prefix} ${filePath}`);
  console.error(`       ${type}: ${detail}`);
}

// ── Main ────────────────────────────────────────────────────────────────────

const targetFiles =
  FILES.length > 0
    ? FILES.filter((f) => existsSync(f) && statSync(f).isFile())
    : getGitFiles(STAGED);

if (targetFiles.length === 0) {
  // Nothing to check — clean exit
  process.exit(0);
}

const violations = [];

for (const filePath of targetFiles) {
  // 1. Path pattern check (all files, including binary)
  const pathMatch = matchesPathPattern(filePath);
  if (pathMatch) {
    violations.push({
      file: filePath,
      type: "sensitive file",
      detail: `matches pattern: ${pathMatch}`,
    });
    continue; // path match = skip content scan
  }

  // 2. Binary files — skip content scanning
  if (isBinary(filePath)) continue;

  // 3. Files that legitimately reference internal paths in their content
  if (ALLOWLIST_PATTERNS.some((p) => p.test(filePath))) continue;

  // 4. Content scanning — in staged mode, read the index blob (not the worktree)
  //    to prevent TOCTOU: a file can be staged with secrets then scrubbed in worktree
  try {
    let content;
    if (STAGED) {
      try {
        content = execFileSync("git", ["show", `:${filePath}`], {
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch {
        // File staged for deletion or not in index — skip content scan
        continue;
      }
    } else {
      content = readFileSync(filePath, "utf8");
    }

    const secretLine = findSecretPattern(content);
    if (secretLine) {
      violations.push({
        file: filePath,
        type: "secret pattern",
        detail: `line ${secretLine}`,
      });
      continue;
    }

    const entropyLines = findHighEntropyStrings(content);
    if (entropyLines.length > 0) {
      violations.push({
        file: filePath,
        type: "high-entropy string",
        detail: `line${entropyLines.length > 1 ? "s" : ""} ${entropyLines.join(", ")}`,
      });
    }
  } catch (err) {
    // Permissions or other read errors — warn loudly (security guard must not fail open)
    if (!QUIET) {
      console.error(`  [warn] Could not scan ${filePath}: ${err.message}`);
    }
  }
}

// ── Handle results ──────────────────────────────────────────────────────────

if (violations.length === 0) {
  process.exit(0);
}

// Print violations
if (!QUIET) {
  console.error("");
  console.error("╔══════════════════════════════════════════════════════════╗");
  console.error("║  PRIVATE CONTENT DETECTED                               ║");
  console.error("╚══════════════════════════════════════════════════════════╝");
  console.error("");

  for (const v of violations) {
    printViolation(v.file, v.type, v.detail);
  }

  console.error("");
}

// Fix mode: remove violating files from git tracking
if (FIX) {
  for (const v of violations) {
    if (v.type === "sensitive file") {
      execFileSync("git", ["rm", "--cached", "--", v.file], { stdio: "pipe" });
      if (!QUIET) {
        console.error(`  [fixed] Removed "${v.file}" from staging`);
      }
    }
  }

  const unfixed = violations.filter((v) => v.type !== "sensitive file");
  if (unfixed.length > 0) {
    if (!QUIET) {
      console.error("");
      console.error(
        "  Content violations require manual fix — review the files above.",
      );
      console.error("  Secrets should be removed and credentials rotated.");
    }
    process.exit(1);
  }

  if (!QUIET) {
    console.error("");
    console.error("  Fix applied. Review with: git diff --cached");
  }
  process.exit(0);
}

// Non-fix mode: block with guidance
if (!QUIET) {
  console.error("  How to fix:");
  console.error("");
  console.error("    Option A — Remove from staging:");
  console.error("      git reset HEAD <file>       # unstage");
  console.error('      echo "file" >> .gitignore   # prevent re-tracking');
  console.error("");
  console.error("    Option B — Auto-fix (path violations only):");
  console.error("      node scripts/detect-private.mjs --staged --fix");
  console.error("");
  console.error("    Option C — Bypass (use with caution):");
  console.error("      SKIP_SIMPLE_GIT_HOOKS=1 git commit");
  console.error("");
  console.error("    ⚠ If secrets are real: ROTATE them immediately.");
  console.error("");
}

process.exit(1);
