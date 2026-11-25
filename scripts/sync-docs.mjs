// SPDX-License-Identifier: MIT
// Sync vault docs to project root, stripping VAULT-ONLY sections.
// Modes: (default) sync, --check (drift detection), --diff (show changes)

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const SYNC_MAP = {
  ".vault/CLAUDE.md": "CLAUDE.md",
  ".vault/AGENTS.md": "AGENTS.md",
};

function stripVaultSections(content) {
  // Remove VAULT-ONLY blocks (inclusive of both comment lines)
  let result = content.replace(
    /<!-- VAULT-ONLY:.*?-->\n[\s\S]*?<!-- \/VAULT-ONLY:.*?-->\n?/g,
    "",
  );
  // Fail closed: any leftover opener means a VAULT-ONLY block had no matching
  // closer — shipping stripped output would leak private vault content.
  if (/<!-- VAULT-ONLY/.test(result)) {
    process.stderr.write(
      "stripVaultSections: unclosed VAULT-ONLY block detected\n",
    );
    process.exit(1);
  }
  // Collapse 3+ consecutive blank lines to 2
  result = result.replace(/\n{4,}/g, "\n\n\n");
  return result;
}

function readVault(key) {
  const vaultPath = resolve(ROOT, key);
  if (!existsSync(vaultPath)) {
    process.stderr.write(`Vault file not found: ${vaultPath}\n`);
    process.exit(1);
  }
  return readFileSync(vaultPath, "utf8");
}

function readRoot(key) {
  const rootPath = resolve(ROOT, SYNC_MAP[key]);
  return existsSync(rootPath) ? readFileSync(rootPath, "utf8") : "";
}

function diffLines(a, b) {
  const aLines = a.split("\n");
  const bLines = b.split("\n");
  const diffs = [];
  const max = Math.max(aLines.length, bLines.length);
  for (let i = 0; i < max; i++) {
    if (aLines[i] !== bLines[i]) {
      const line = i + 1;
      if (aLines[i] !== undefined) diffs.push(`- ${line}: ${aLines[i]}`);
      if (bLines[i] !== undefined) diffs.push(`+ ${line}: ${bLines[i]}`);
    }
  }
  return diffs;
}

const mode = process.argv[2] || "sync";
const showDiff = mode === "--diff";
const checkOnly = mode === "--check" || showDiff;

// why: public clones have no .vault/ — there is nothing to sync or check.
// Exiting 1 here bricked every commit on a clone (pre-commit hook) and
// failed npm test (docs-drift canary). Absence is a clean no-op, not drift.
if (checkOnly && !existsSync(resolve(ROOT, ".vault"))) {
  process.stdout.write("no vault — nothing to check\n");
  process.exit(0);
}
if (!existsSync(resolve(ROOT, ".vault"))) {
  process.stderr.write("no .vault/ — nothing to sync (public clone?)\n");
  process.exit(0);
}

let drifted = false;

for (const [vaultKey, rootFile] of Object.entries(SYNC_MAP)) {
  const vaultContent = readVault(vaultKey);
  // Banner is part of the generated output — check mode compares against it too,
  // so a hand-edited root file reports as drift even if the vault is unchanged.
  const stripped = `<!-- GENERATED from private docs source — do not edit. Edit the source, then run: node scripts/sync-docs.mjs -->\n${stripVaultSections(vaultContent)}`;
  const existing = readRoot(vaultKey);
  const inLines = vaultContent.split("\n").length;
  const outLines = stripped.split("\n").length;

  if (checkOnly) {
    if (stripped !== existing) {
      drifted = true;
      process.stdout.write(
        `DRIFT: ${rootFile} (${inLines} vault → ${outLines} stripped, ${existing.split("\n").length} current)\n`,
      );
      if (showDiff) {
        const diffs = diffLines(existing, stripped);
        for (const d of diffs) process.stdout.write(`  ${d}\n`);
      }
    } else {
      process.stdout.write(`OK: ${rootFile}\n`);
    }
  } else {
    const rootPath = resolve(ROOT, rootFile);
    writeFileSync(rootPath, stripped);
    process.stdout.write(`${rootFile}: ${inLines} vault → ${outLines} lines\n`);
  }
}

if (checkOnly && drifted) process.exit(1);
