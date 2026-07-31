#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Vault-to-root doc sync.
 *
 * Reads .vault/AGENTS.md and .vault/CLAUDE.md (source of truth),
 * strips VAULT-ONLY blocks and AUTO-MANAGED markers, writes clean
 * OSS copies to the repo root.
 *
 * Usage:
 *   node scripts/sync-docs.mjs          # write root copies
 *   node scripts/sync-docs.mjs --check  # dry-run: exits 1 if root would change
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const FILES = ["AGENTS.md", "CLAUDE.md"];
const check = process.argv.includes("--check");

/**
 * Strip vault-only content and auto-managed markers from vault source.
 * Produces a clean community-facing copy.
 */
function stripVaultContent(src) {
  const lines = src.split("\n");
  const out = [];
  const vaultStack = []; // stack of nesting depth for nested VAULT-ONLY blocks

  for (const raw of lines) {
    let line = raw;
    // --- VAULT-ONLY block handling (stack-based for nesting) ---
    // Only skip lines where VAULT-ONLY is the primary subject (starts with it)
    // Lines with inline VAULT-ONLY markers need special processing below
    if (/^\s*<!--\s*VAULT-ONLY:/.test(line)) {
      if (/<!--\s*\/VAULT-ONLY/.test(line)) {
        // Entire block opens and closes on one line — skip it
        continue;
      }
      // Opening tag — push onto stack, skip this line
      vaultStack.push(true);
      continue;
    }
    if (vaultStack.length > 0) {
      if (line.includes("<!-- /VAULT-ONLY")) {
        // Closing tag — pop from stack, skip this line
        vaultStack.pop();
        continue;
      }
      // Inside vault-only block — skip content lines
      continue;
    }
    // Inline VAULT-ONLY markers within a line — strip the marker pairs, keep content
    if (
      line.includes("<!-- VAULT-ONLY:") ||
      line.includes("<!-- /VAULT-ONLY")
    ) {
      line = line
        .replace(/<!--\s*VAULT-ONLY[^>]*-->\s*/g, "")
        .replace(/<!--\s*\/VAULT-ONLY[^>]*-->\s*/g, "");
      // After stripping inline markers, clean up leftover artifacts
      line = line
        .replace(/,\s*,/g, ",")
        .replace(/\s+,/g, ",")
        .replace(/\(\s*\)/g, "");
    }

    // --- AUTO-MANAGED marker stripping (keep content) ---
    // Remove opening, closing, and END markers but keep the lines between
    if (/<!--\s*\/?(?:END\s+)?AUTO-MANAGED(?::\s*\S+)?\s*-->/.test(line)) {
      continue;
    }

    // --- Lines where .vault/ is the primary subject ---
    // Table rows: | `.vault/...` | description |
    if (/^\s*\|\s*`\.vault\//.test(line)) continue;
    // List items starting with .vault/ reference
    if (/^\s*[-*]\s+`\.vault\//.test(line)) continue;
    // Numbered steps referencing .vault/ (but not .gitignore mentions)
    if (
      /^\s*\d+\.\s+.*`\.vault\//.test(line) &&
      !/Excludes|ignores|gitignore/i.test(line)
    )
      continue;

    // --- Inline .vault/ and internal path references in prose ---
    // Strip parenthetical references to docs/superpowers with trailing context
    // e.g. (docs/superpowers/specs/foo.md, superseded by .vault/plans/bar.md)
    line = line.replace(/\(docs\/superpowers\/[^)]+\.md[^)]*\)/g, "");
    // Strip "see .vault/..." references (inline prose, includes trailing sentence)
    line = line.replace(/\s*—?\s*see\s+\.vault\/[^\s]+\.md\.?/g, "");
    // Strip "see docs/superpowers/..." references
    line = line.replace(/\s*—?\s*see\s+docs\/superpowers\/[^\s]+\.md\.?/g, "");
    // Strip any remaining .vault/...md path references (including in backticks)
    line = line.replace(/\.vault\/[A-Za-z0-9_./-]+\.md/g, "");
    // Strip any remaining docs/superpowers/ path references (including in backticks)
    line = line.replace(/docs\/superpowers\/[A-Za-z0-9_./-]+\.md/g, "");
    // Strip "see security-audit-plan.md" references
    line = line.replace(/\s*—?\s*see\s+security-audit-plan\.md[.,]?/g, "");

    out.push(line);
  }

  let result = out.join("\n").replace(/\n{3,}/g, "\n\n");

  // Clean orphaned punctuation left by VAULT-ONLY stripping
  result = result.replace(/,\s*,/g, ",");
  result = result.replace(/\s+,/g, ",");
  result = result.replace(/\(\s*\)/g, "");
  result = result.replace(/\[[ \t]+\]/g, "[]");
  // Clean trailing ".md" left after stripping vault refs
  result = result.replace(/(\S)\.md\)/g, "$1)");
  // Clean "superseded by )→" orphaned text from partial stripping
  result = result.replace(/,\s*superseded\s+by\s+\)/g, ")");

  // Safety assertion: no full internal file paths should survive into public output
  // (bare dir names like ".vault/" in the publish guard rule text are allowed)
  const leaks = [];
  if (/\.vault\/[A-Za-z0-9_./-]+\.md/.test(result)) leaks.push(".vault/...md");
  if (/docs\/superpowers\/[A-Za-z0-9_./-]+\.md/.test(result))
    leaks.push("docs/superpowers/...md");
  if (leaks.length > 0) {
    throw new Error(
      `[sync-docs] LEAK: internal paths in output: ${leaks.join(", ")}`,
    );
  }

  return result;
}

let dirty = false;

// Gate on vault presence — external contributors won't have .vault/
if (!existsSync(join(ROOT, ".vault"))) {
  if (check) {
    console.log(
      "[sync-docs] No .vault/ directory — skipping (external contributor?)",
    );
  } else {
    console.log("[sync-docs] No .vault/ directory — nothing to sync");
  }
  process.exit(0);
}

for (const file of FILES) {
  const src = readFileSync(join(ROOT, ".vault", file), "utf8");
  const clean = stripVaultContent(src);
  const dest = join(ROOT, file);

  if (check) {
    const existing = readFileSync(dest, "utf8");
    if (clean !== existing) {
      console.error(
        `[sync-docs] ${file} would change — run without --check to apply`,
      );
      dirty = true;
    } else {
      console.log(`[sync-docs] ${file} is up to date`);
    }
  } else {
    writeFileSync(dest, clean);
    console.log(
      `[sync-docs] wrote ${file} (${clean.split("\n").length} lines)`,
    );
  }
}

if (check && dirty) process.exit(1);
