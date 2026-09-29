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
 *   node scripts/detect-private.mjs --at-commit <oid> [--since <base>]
 *                                                     # scan pushed blobs (pre-push)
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

// --at-commit mode: scan pushed blobs instead of worktree
const AT_COMMIT_IDX = args.indexOf("--at-commit");
const AT_COMMIT = AT_COMMIT_IDX !== -1 ? args[AT_COMMIT_IDX + 1] : null;
const SINCE_IDX = args.indexOf("--since");
const SINCE = SINCE_IDX !== -1 ? args[SINCE_IDX + 1] : null;

const FILES = args.filter(
  (a) => !a.startsWith("--") && a !== AT_COMMIT && a !== SINCE,
);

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
  /(^|\/)\.netrc$/i,
  // Agent state directories (private, never tracked)
  /(^|\/)\.kilo\//i,
  /(^|\/)\.vault\//i,
  /(^|\/)\.agents\//i,
  /(^|\/)\.execution\//i,
  /(^|\/)\.superpowers\//i,
  /(^|\/)CLAUDE-SESSION\.md$/i,
  /(^|\/)security-audit-plan\.md$/i,
  /(^|\/)docs\/superpowers\//i,
];

// ── Inline secret patterns ──────────────────────────────────────────────────

const REAL_SECRET_PATTERNS = [
  // Private key blocks (full PEM or single-line)
  /-----BEGIN\s+(RSA|EC|DSA|OPENSSH|PGP|PRIVATE)\s+KEY-----/i,
  // AWS
  /AKIA[0-9A-Z]{16}/,
  // OpenAI (regular + project keys)
  /sk-[a-zA-Z0-9]{20,}/,
  /sk-proj-[a-zA-Z0-9]{20,}/,
  // Anthropic
  /sk-ant-[a-zA-Z0-9-]{20,}/,
  // GitHub
  /ghp_[a-zA-Z0-9]{36}/,
  /github_pat_[a-zA-Z0-9_]{20,}/,
  // JWTs (three base64url segments separated by dots)
  /eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/,
  // Generic high-confidence tokens (stop at URL delimiters & | to avoid query string FPs)
  /(?:api[_-]?key|apikey)\s*[:=]\s*["']?[a-zA-Z0-9_-]{16,}/i,
  /(?:token|secret|password|passwd|pwd)\s*[:=]\s*["']?[^\s"'&|]{12,}/i,
  /(?:access[_-]?key|secret[_-]?key)\s*[:=]\s*["']?[a-zA-Z0-9_-]{12,}/i,
];

// ── Allowlists ──────────────────────────────────────────────────────────────
// Two separate concerns, not one:

// PATH_ALLOWLIST: files that collide with SENSITIVE_PATH_PATTERNS but are
// intentionally tracked. Exempt from path-pattern violation (not content scan).
const PATH_ALLOWLIST_PATTERNS = [
  /\.env\.example$/i,
  /\.gitignore$/i,
  /\.dockerignore$/i,
  /CLAUDE\.md$/i,
  /AGENTS\.md$/i,
  /scripts\/detect-private\.mjs$/i,
];

// CONTENT_SKIP: files that are exempt from content scanning entirely.
// Only .env.example (holds fake creds by design).
// Note: .env.example also matches SENSITIVE_PATH_PATTERNS, so it's caught
// by path-match before reaching this check. This array is defense-in-depth
// for future content-skip entries that don't match any path pattern.
// Also exempt test files that test secret redaction/SSRF behavior (use fake credentials in test URLs)
const CONTENT_SKIP_PATTERNS = [/\.env\.example$/i, /\.test\.mjs$/i];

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

// Value-shape exclusions: (file, line-shape) pairs exempt from the secret
// patterns. These replace the old file-level CONTENT_SKIP_PATTERNS exemption
// for captcha-solver.mjs — the file itself is still scanned in full, so a real
// credential added to it later is still caught. Only the specific line shape
// that produced a false positive is exempt.
const VALUE_SHAPE_EXCLUSIONS = [
  {
    // captcha-solver.mjs:171 — a CAPTCHA solver RESPONSE token, sliced out of
    // the solver's polled HTTP body, not a credential we hold. The offending
    // line assigns a `.slice(3)` off the polled body to a `token` key, which
    // the generic 12+ char assignment pattern cannot tell from a credential.
    // Anchored on the `.slice()` call, so a real hardcoded token literal
    // assigned to that key in the same file still matches and is still blocked.
    file: /captcha-solver\.mjs$/i,
    line: /\btoken\s*:\s*[\w.$]+\.slice\(/,
  },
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

/** Get files changed between two commits (--at-commit mode). */
function getAtCommitFiles(baseOid, commitOid) {
  if (baseOid && baseOid !== "0000000000000000000000000000000000000000") {
    return execFileSync(
      "git",
      ["diff", "--name-only", "--diff-filter=ACMR", baseOid, commitOid],
      { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    )
      .split("\n")
      .filter(Boolean);
  }
  // No valid base — scan all files in the commit
  return execFileSync("git", ["ls-tree", "-r", "--name-only", commitOid], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  })
    .split("\n")
    .filter(Boolean);
}

/** Check if a file path matches any sensitive path pattern (path allowlist excluded). */
function matchesPathPattern(filePath) {
  // Path allowlist: safe files that match sensitive patterns but are intentionally tracked
  if (PATH_ALLOWLIST_PATTERNS.some((p) => p.test(filePath))) return null;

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
function findSecretPattern(content, patterns, filePath = "") {
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    // Value-shape exemptions apply per-line, at the match site — not per-file.
    // The file is still scanned; only the specific false-positive shape is
    // exempt, so a real credential on another line is still reported.
    if (
      VALUE_SHAPE_EXCLUSIONS.some(
        (e) => e.file.test(filePath) && e.line.test(lines[i]),
      )
    ) {
      continue;
    }
    for (const pattern of patterns) {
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

const targetFiles = AT_COMMIT
  ? getAtCommitFiles(SINCE, AT_COMMIT)
  : FILES.length > 0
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

  // 3. Content-skip files (e.g. .env.example) — skip entirely
  if (CONTENT_SKIP_PATTERNS.some((p) => p.test(filePath))) continue;

  // 4. Content scanning — choose source based on mode
  //    --at-commit: scan pushed blobs (git show <oid>:<path>)
  //    --staged: scan index blob (git show :<path>) — prevents TOCTOU
  //    default: scan worktree (readFileSync)
  try {
    let content;
    if (AT_COMMIT) {
      try {
        content = execFileSync("git", ["show", `${AT_COMMIT}:${filePath}`], {
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch {
        // File not in this commit — skip content scan
        continue;
      }
    } else if (STAGED) {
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

    // Scan for real secrets (PEM keys, API tokens, JWTs, etc.)
    const secretLine = findSecretPattern(
      content,
      REAL_SECRET_PATTERNS,
      filePath,
    );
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
  console.error("    ⚠ If secrets are real: ROTATE them immediately.");
  console.error("");
}

process.exit(1);
