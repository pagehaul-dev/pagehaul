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

// -- marks end of options: everything after the first `--` is a positional
// file path, never a flag. Without this a repo file literally named
// `--staged` would flip scanner modes (argument injection).
const dashDashIdx = args.indexOf("--");
let positional, options;
if (dashDashIdx !== -1) {
  // `--` ends options: everything after it is a positional file path.
  options = args.slice(0, dashDashIdx);
  positional = args.slice(dashDashIdx + 1);
} else {
  // No `--`: `--*` args are options with their values, everything else
  // is a file path. Keep the full args (values included) so a flag's
  // value is readable at options[idx + 1] — filtering to `--`-prefixed
  // args made --at-commit/--since read the *next flag* as their value.
  options = args;
  positional = args.filter((a) => !a.startsWith("--"));
}
const FIX = options.includes("--fix");
const STAGED = options.includes("--staged");
const QUIET = options.includes("--quiet");

// --at-commit mode: scan pushed blobs instead of worktree
const AT_COMMIT_IDX = options.indexOf("--at-commit");
const AT_COMMIT = AT_COMMIT_IDX !== -1 ? options[AT_COMMIT_IDX + 1] : null;
const SINCE_IDX = options.indexOf("--since");
const SINCE = SINCE_IDX !== -1 ? options[SINCE_IDX + 1] : null;

const FILES = positional.filter((a) => a !== AT_COMMIT && a !== SINCE);

// ── File path patterns ──────────────────────────────────────────────────────
// Match if the tracked file path contains any of these (case-insensitive).

const SENSITIVE_PATH_PATTERNS = [
  // Env files (exact .env + .env.* variants)
  /(^|\/)\.env(\.|$)/i,
  // direnv rc — often holds exported secrets, never commit
  /(^|\/)\.envrc$/i,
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
  // secrets/ directory + secrets.* files (any extension)
  /(^|\/)secrets(\/|\.|$)/i,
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
  // Provider-specific token prefixes (issued/rotated tokens, not generic words)
  // Every prefix requires 20+ trailing chars so the bare prefix token (which
  // appears in this scanner's own source and in ci.yml's commit-message regex)
  // does not self-match.
  /(?:sk_live_[A-Za-z0-9_-]{20,}|gho_[A-Za-z0-9_-]{20,}|ghu_[A-Za-z0-9_-]{20,}|ghs_[A-Za-z0-9_-]{20,}|ghr_[A-Za-z0-9_-]{20,}|xox[bpo]-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9_-]{20,}|glpat-[A-Za-z0-9_-]{20,}|whsec_[A-Za-z0-9_-]{20,}|SG\.[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9_-]{20,}|ya29\.[A-Za-z0-9_-]{20,}|dop_v1_[A-Za-z0-9_-]{20,})/,
  // JSON-key secret form: "api_key": "value..." / 'password': '...'
  /"(?:api[_-]?key|apikey|token|secret|password|passwd|private_key|access_token|refresh_token|client_secret|client_id)"\s*:\s*["'][A-Za-z0-9_-]{12,}["']/i,
];

// ── Allowlists ──────────────────────────────────────────────────────────────
// Two separate concerns, not one:

// PATH_ALLOWLIST: files that collide with SENSITIVE_PATH_PATTERNS but are
// intentionally tracked. Exempt from path-pattern violation (not content scan).
const PATH_ALLOWLIST_PATTERNS = [
  /\.env\.example$/i,
  /\.gitignore$/i,
  /\.dockerignore$/i,
  // root-only entries are not allowlisted (nested doc pairs excluded)
  /^(?:\.\/)?CLAUDE\.md$/i,
  /^(?:\.\/)?AGENTS\.md$/i,
  /scripts\/detect-private\.mjs$/i,
];

// CONTENT_SKIP: files exempt from content scanning entirely.
// Intentionally empty: no file is blanket-exempt. A real credential pasted
// into .env.example or a .test.mjs is caught by the pattern/entropy scan.
// Per-line false-positive shapes are handled by VALUE_SHAPE_EXCLUSIONS (F6)
// instead of exempting whole files.
const CONTENT_SKIP_PATTERNS = [];

// Generated public outputs — by construction these must NEVER contain a
// private doc dir path reference or an internal-only marker. The generator strips
// the markers; the shipped-docs sync copies from already-clean root docs. A leak
// here means private content reached the public surface. Narrow scope on purpose:
// a repo-wide private-doc content scan would false-positive on the sync scripts
// and on this scanner's own path patterns, which legitimately name the private dir.
const GENERATED_PUBLIC_OUTPUTS =
  /^(?:\.\/)?(?:CLAUDE|AGENTS|CHANGELOG)\.md$|^src\/(?:README|SECURITY|QUICKSTART|SKILL)\.md$|^src\/(?:NOTICE|THIRD_PARTY_LICENSES\.md)$/;

const VAULT_LEAK_PATTERNS = [/\.vault\//i, /<!--\s*\/?VAULT-ONLY/i];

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

// ── Local-user-path leak patterns ─────────────────────────────────────────
// Concrete paths that reveal the operator's local username:
//   /home/<user>/..., /Users/<user>/..., C:\Users\<user>\...,
//   /mnt/c/Users/<user>/..., \\wsl$ and \\wsl.localhost UNC roots
// Case-insensitive, unanchored: run against scanned content, never against
// file paths themselves.
//
// The captured segment is checked against the segment allowlist, so generic
// or placeholder segments (pagehaul, root, username, user, example, <...>)
// are not flagged.
const LOCAL_USER_PATH_FAMILIES = [
  /(?:^|[/\\])(?:home|Users)[/\\]([^/\\]+)(?:[/\\]|$)/i,
  /(?:^|[/\\])mnt[/\\]wsl[/\\]/i,
  /\\\\wsl\$[/\\]/i,
  /\\\\wsl\.localhost[/\\]/i,
];

const LOCAL_USER_PATH_ALLOWLIST = new Set([
  "pagehaul",
  "root",
  "username",
  "user",
  "example",
]);

/** First line containing a concrete local-user path, else null. */
function findLocalUserPath(content) {
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const pat of LOCAL_USER_PATH_FAMILIES) {
      const m = pat.exec(lines[i]);
      if (!m) continue;
      const seg = m[1];
      // Families without a capture group (wsl) flag on match alone.
      if (seg === undefined) return i + 1;
      // <...> placeholders are allowlisted; the capture group can swallow
      // trailing text, so a segment starting with "<" is treated as a
      // placeholder and skipped.
      if (seg.startsWith("<")) continue;
      if (LOCAL_USER_PATH_ALLOWLIST.has(seg.toLowerCase())) continue;
      return i + 1;
    }
  }
  return null;
}

// Value-shape exclusions: (file, line-shape) pairs exempt from the secret
// patterns. A real credential on any other line of the same file is still
// caught — only the specific line shape that produced a false positive is exempt.
const VALUE_SHAPE_EXCLUSIONS = [
  // scoring.test.mjs:134 — test fixture assigns a FAKE `sk-...` OpenAI-style
  // token to `api_key`. It's example data, not a credential we hold. Anchored
  // on the fake hex token so a real key on another line is still caught.
  {
    file: /scoring\.test\.mjs$/i,
    line: /api_key=sk-[0-9a-f]{32}/,
  },
  // redact-urls-in-text.test.mjs:155 — test assertion matching `token=SCH\b`,
  // example data in a redaction test, not a credential.
  {
    file: /redact-urls-in-text\.test\.mjs$/i,
    line: /token=SCH\\b/,
  },
  // ssrf-edge.test.mjs:93 and xhr-capture.test.mjs:559 — example URLs containing
  // `token=secret#section` (a URL fragment, not a credential). Anchored on the
  // `token=secret#` shape so a real token on another line is still caught.
  {
    file: /ssrf-edge\.test\.mjs$/i,
    line: /token=secret#/,
  },
  {
    file: /xhr-capture\.test\.mjs$/i,
    line: /token=secret#/,
  },
  // detect-private.mjs:217 — a comment quoting `token=secret#section` as an
  // example URL fragment (not a credential). Anchored on the exact quoted shape.
  {
    file: /scripts\/detect-private\.mjs$/i,
    line: /token=secret#section/,
  },
  // redact-urls-in-text.test.mjs:302 — test fixture assigns `code[i].match(...)`
  // to a local `token` variable, not a credential we hold. Anchored on
  // `token = code[` so a real credential assigned to a `token` variable on
  // another line is still caught.
  {
    file: /redact-urls-in-text\.test\.mjs$/i,
    line: /token\s*=\s*code\[i\]/,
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
    // Unquoted credential values: key = abc123... or key: xyz789...
    // (catching credentials written without surrounding quotes)
    const unquoted = line.match(
      /[A-Za-z_][A-Za-z0-9_]*\s*[:=]\s*([A-Za-z0-9_-]{32,})/g,
    );
    if (!unquoted || results.includes(i + 1)) continue;
    for (const match of unquoted) {
      const value = match.replace(/^[A-Za-z_][A-Za-z0-9_]*\s*[:=]\s*/, "");
      // Skip UUIDs and SHA hashes
      if (FP_EXCLUSIONS.some((p) => p.test(value))) continue;
      const hasUpper = /[A-Z]/.test(value);
      const hasLower = /[a-z]/.test(value);
      const hasDigit = /[0-9]/.test(value);
      const hasSpecial = /[_-]/.test(value);
      const classes = [hasUpper, hasLower, hasDigit, hasSpecial].filter(
        Boolean,
      ).length;
      if (classes >= 3) {
        results.push(i + 1);
        break;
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
const readErrors = [];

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
        // File not in this commit — skip content scan (expected)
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
      try {
        content = readFileSync(filePath, "utf8");
      } catch (err) {
        // Permissions or other read errors — collect and fail closed at the end
        // (a security guard must not skip a file it cannot read).
        readErrors.push({ file: filePath, err: err.message });
        continue;
      }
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

    // Local-user path leak (/home/<user>, C:\Users\<user>, \\wsl$ and \\wsl.localhost UNC roots).
    const localPathLine = findLocalUserPath(content);
    if (localPathLine) {
      violations.push({
        file: filePath,
        type: "local user path",
        detail: `line ${localPathLine}`,
      });
      continue;
    }

    // Public-output backstop: generated public outputs must be clean of
    // private-doc references and internal-only residue. Reuses the line scanner;
    // the VALUE_SHAPE_EXCLUSIONS are keyed on other files and never skip these.
    if (GENERATED_PUBLIC_OUTPUTS.test(filePath)) {
      const leakLine = findSecretPattern(
        content,
        VAULT_LEAK_PATTERNS,
        filePath,
      );
      if (leakLine) {
        violations.push({
          file: filePath,
          type: "vault-content leak",
          detail: `line ${leakLine}`,
        });
        continue;
      }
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
    // Permissions or other read errors — collect and fail closed (never skip).
    readErrors.push({ file: filePath, err: err.message });
  }
}

// ── Handle results ──────────────────────────────────────────────────────────

if (violations.length === 0 && readErrors.length === 0) {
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

// Read errors — files we could not scan. Fail closed: an unreadable file
// may contain private content we never got to check.
if (readErrors.length > 0) {
  if (!QUIET) {
    console.error("");
    console.error("  UNSCANNABLE FILES (could not read — fail closed):");
    for (const r of readErrors) {
      console.error(`    ${r.file}: ${r.err}`);
    }
    console.error("");
  }
  process.exit(1);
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
