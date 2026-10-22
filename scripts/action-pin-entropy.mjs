// SPDX-License-Identifier: MIT
// Action Pin Entropy Guard (FL-30)
// Validates GitHub Actions pins for entropy to prevent supply chain attacks.
// Rejects: short SHAs (<40 chars), branch names (main, master), mutable tags.
// Accepts: full 40-char SHAs (high entropy), semantic version tags (warn only).

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const WORKFLOWS_DIR = join(ROOT, ".github", "workflows");

/**
 * Find action pins with low SHA entropy (less than 12 distinct hex characters).
 * This is the pure, import-safe function used by the release gate.
 * @param {string} workflowText - The workflow file content
 * @param {string} _fileName - The workflow file name (for reporting; reserved)
 * @returns {Array<{line: number, ref: string, distinctChars: number}>}
 */
export function findLowEntropyPins(workflowText, _fileName) {
  const results = [];
  const lines = workflowText.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Match `- uses: owner/repo@sha` or `uses: owner/repo@tag` patterns
    // YAML list items start with `- ` followed by the key
    const usesMatch = line.match(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/);
    if (!usesMatch) continue;

    const ref = usesMatch[1];
    // Extract the part after @ (the version/ref)
    const atIndex = ref.lastIndexOf("@");
    if (atIndex === -1) continue; // No version pin

    const versionPart = ref.slice(atIndex + 1);

    // Check if it looks like a SHA (40 hex chars for full SHA, or shorter prefix)
    const shaMatch = versionPart.match(/^([a-f0-9]{7,40})$/i);
    if (!shaMatch) continue; // Not a SHA-shaped ref (branch/tag handled elsewhere)

    const sha = shaMatch[1].toLowerCase();
    // Count distinct hex characters
    const distinctChars = new Set(sha.split("")).size;

    if (distinctChars < 12) {
      results.push({
        line: i + 1,
        ref,
        distinctChars,
      });
    }
  }

  return results;
}

/**
 * Comprehensive check for a single action reference (CLI/standalone use).
 * @param {string} ref - The action reference (e.g., "actions/checkout@abc123...")
 * @returns {{ ok: boolean, reason?: string, warn?: string }}
 */
function checkPinEntropy(ref) {
  // Extract the ref part after @
  const atIndex = ref.lastIndexOf("@");
  if (atIndex === -1) {
    return { ok: false, reason: `No @ separator in action reference: ${ref}` };
  }

  const pin = ref.slice(atIndex + 1).trim();

  // Full 40-char SHA (high entropy) — PASS
  if (/^[a-f0-9]{40}$/i.test(pin)) {
    return { ok: true };
  }

  // Short SHA (<40 chars) — FAIL (low entropy, vulnerable to collision)
  if (/^[a-f0-9]{1,39}$/i.test(pin)) {
    return {
      ok: false,
      reason: `Short SHA pin (${pin.length} chars): ${pin} — use full 40-char SHA`,
    };
  }

  // Branch name (main, master, etc.) — FAIL (mutable)
  if (
    /^(main|master|develop|dev|staging|prod|production|release|v\d+)$/i.test(
      pin,
    )
  ) {
    return {
      ok: false,
      reason: `Branch name pin: ${pin} — branches are mutable, use full SHA`,
    };
  }

  // Semantic version tag (v1, v2.3.4, etc.) — WARN (mutable but common)
  if (/^v?\d+(\.\d+){0,2}(-[a-z0-9]+)?$/i.test(pin)) {
    return {
      ok: true,
      warn: `Semantic version tag: ${pin} — tags are mutable, prefer full SHA for reproducibility`,
    };
  }

  // Other tag format — WARN (mutable)
  return {
    ok: true,
    warn: `Tag pin: ${pin} — tags are mutable, prefer full SHA for reproducibility`,
  };
}

/**
 * Checks all workflow files for action pin entropy (comprehensive).
 * @returns {{ pass: boolean, results: Array<{ file: string, ref: string, ok: boolean, reason?: string, warn?: string }> }}
 */
export function checkActionPinEntropy() {
  if (!existsSync(WORKFLOWS_DIR)) {
    return { pass: true, results: [], warn: "Workflows directory not found" };
  }

  const workflowFiles = readdirSync(WORKFLOWS_DIR).filter(
    (f) => f.endsWith(".yml") || f.endsWith(".yaml"),
  );

  const results = [];
  let hasFail = false;

  for (const file of workflowFiles) {
    const filePath = join(WORKFLOWS_DIR, file);
    const content = readFileSync(filePath, "utf8");

    // Find all uses: action@ref patterns
    // Matches: uses: owner/repo@ref or uses: owner/repo@v1.2.3
    const usesRegex = /uses:\s*([^\s@]+@[^\s#]+)/g;
    let match;

    while ((match = usesRegex.exec(content)) !== null) {
      const ref = match[1].trim();
      const check = checkPinEntropy(ref);

      results.push({ file, ref, ...check });

      if (!check.ok) {
        hasFail = true;
      }
    }
  }

  return { pass: !hasFail, results };
}

/**
 * Main entry point for CLI usage.
 */
if (import.meta.url === `file://${process.argv[1]}`) {
  const { pass, results } = checkActionPinEntropy();

  for (const r of results) {
    const status = r.ok ? "✅" : "❌";
    const warn = r.warn ? ` ⚠ ${r.warn}` : "";
    const reason = r.reason ? ` — ${r.reason}` : "";
    console.log(`${status} ${r.file}: ${r.ref}${warn}${reason}`);
  }

  if (pass) {
    console.log(
      "\n✅ All action pins have sufficient entropy (full SHA or acceptable tag)",
    );
  } else {
    console.log(
      "\n❌ Some action pins have insufficient entropy — see failures above",
    );
    process.exit(1);
  }
}
