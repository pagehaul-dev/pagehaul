// SPDX-License-Identifier: MIT
// Sync the docs that SHIP inside the npm package (src/*.md) from the repo root.
//
// why this exists: README, SECURITY, QUICKSTART and SKILL were hand-copied into src/
// and drifted hard — SECURITY.md in the package omitted CVE mitigations the root copy
// carried, and src/SKILL.md claimed "4 MCP tools" where mcp.mjs registers 6. The fork
// was wrong; the root was right.
//
// why checked in rather than generated at pack time: src/.npmrc sets ignore-scripts=true
// and CI runs only lint/format/test. A prepack generator never executes on any automatic
// path, so these stay committed and tests/shipped-docs-parity.test.mjs is the live control.
//
// CHANGELOG is deliberately absent: release-please owns src/CHANGELOG.md and a
// root->src generator would fight the release bot on every release.
//
// Modes: (default) sync, --check (drift detection), --diff (show changes)

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

// The four shipped docs, root -> src. CHANGELOG excluded (release-please owns it).
const SHIPPED_DOCS = ["README.md", "SECURITY.md", "QUICKSTART.md", "SKILL.md"];

// Legal attribution, root -> src, copied BYTE-IDENTICAL: no generator banner and no
// link rewriting. Apache-2.0 §4(d) requires the NOTICE text be carried into the
// distribution unchanged — injecting our own marker into it is a licence-compliance
// risk for the four Apache-2.0 deps we ship (patchright, patchright-core, impit,
// @mozilla/readability). Same root cause as the docs: src/ is what npm packs, and
// `files[]` cannot reach above the package root.
const SHIPPED_BARE = ["NOTICE", "THIRD_PARTY_LICENSES.md"];

const DOCS_BASE = "https://github.com/pagehaul-dev/pagehaul/blob/main/";
// Rendered pages need blob/; an <img src> pointing at blob/ renders GitHub's HTML
// wrapper instead of the SVG, so images need the raw host.
const RAW_BASE =
  "https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/";

/**
 * Root-level markdown targets that exist in the repo but not in the tarball: `files[]`
 * ships lib/, two bins, the config example and eight named docs — nothing else.
 */
const UNSHIPPED_LINKS =
  /\]\((CLAUDE\.md|CODE_OF_CONDUCT\.md|docs\/COMPATIBILITY\.md|docs\/TESTING\.md|CONTRIBUTING\.md|benchmark\/corpus\/README\.md)\)/g;

/** HTML `<img src="assets/...">` / `<source srcset="assets/...">` tags in the README.
 * srcset entries need the same raw-host rewrite, else the shipped copy carries a
 * relative URL to an asset that isn't in the tarball. */
const UNSHIPPED_IMAGES = /\b(src(?:set)?)=(")(assets\/[A-Za-z0-9_./-]+)(")/g;

/**
 * Rewrite relative links into docs/ as absolute GitHub URLs.
 *
 * why: docs/ is NOT in package.json `files[]`, so it does not exist inside the installed
 * package. A byte-identical copy of the root README leaves 21 dead `docs/...` links on
 * npm. The previous hand-maintained fork already rewrote these to absolute URLs; keeping
 * that is what makes a generated copy correct rather than merely faithful.
 *
 * ponytail: two closed lists plus docs/, and only inside markdown link targets. A general
 * link rewriter is not warranted — these are the paths that ship without their referents.
 */
function absolutizeLinks(content) {
  return (
    content
      .replace(
        /\]\((docs\/[A-Za-z0-9_./-]+\.md)\)/g,
        (_, p) => `](${DOCS_BASE}${p})`,
      )
      .replace(UNSHIPPED_LINKS, (_, p) => `](${DOCS_BASE}${p})`)
      .replace(
        UNSHIPPED_IMAGES,
        (_, attr, q1, p, q2) => `${attr}=${q1}${RAW_BASE}${p}${q2}`,
      )
      // why: src/README.md ships INSIDE src/, so a root-relative `src/lib/...` link
      // resolves to src/src/lib/... (broken). The shipped copy must drop the `src/` prefix.
      .replace(/\]\(src\/lib\//g, "](lib/")
  );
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

const rawMode = process.argv[2];
const mode = rawMode || "sync";
const showDiff = mode === "--diff";
const checkOnly = mode === "--check" || showDiff;

const ALLOWED_MODES = new Set(["sync", "--check", "--diff", "--help"]);
if (rawMode !== undefined && !ALLOWED_MODES.has(rawMode)) {
  process.stderr.write(
    `Usage: node scripts/sync-shipped-docs.mjs [--check|--diff|--help]\n`,
  );
  process.exit(2);
}
if (mode === "--help") {
  process.stdout.write(
    "Usage: node scripts/sync-shipped-docs.mjs [--check|--diff|--help]\n",
  );
  process.exit(0);
}

let drifted = false;

for (const name of SHIPPED_DOCS) {
  const rootPath = resolve(ROOT, name);
  if (!existsSync(rootPath)) {
    process.stderr.write(`Root source not found: ${rootPath}\n`);
    process.exit(1);
  }
  const srcPath = join(ROOT, "src", name);
  // Banner is part of the generated output — check mode compares against it too, so a
  // hand-edited src/ copy reports as drift even when the root file is unchanged.
  const generated = `<!-- GENERATED from ${name} — do not edit. Edit the root file, then run: node scripts/sync-shipped-docs.mjs -->\n${absolutizeLinks(readFileSync(rootPath, "utf8"))}`;
  const existing = existsSync(srcPath) ? readFileSync(srcPath, "utf8") : "";

  if (checkOnly) {
    if (generated !== existing) {
      drifted = true;
      process.stdout.write(`DRIFT: src/${name}\n`);
      if (showDiff) {
        for (const d of diffLines(existing, generated))
          process.stdout.write(`  ${d}\n`);
      }
    } else {
      process.stdout.write(`OK: src/${name}\n`);
    }
  } else {
    writeFileSync(srcPath, generated);
    process.stdout.write(`src/${name}: synced from root\n`);
  }
}

for (const name of SHIPPED_BARE) {
  const rootPath = resolve(ROOT, name);
  if (!existsSync(rootPath)) {
    process.stderr.write(`Root source not found: ${rootPath}\n`);
    process.exit(1);
  }
  const srcPath = join(ROOT, "src", name);
  const generated = readFileSync(rootPath, "utf8");
  const existing = existsSync(srcPath) ? readFileSync(srcPath, "utf8") : "";

  if (checkOnly) {
    if (generated !== existing) {
      drifted = true;
      process.stdout.write(`DRIFT: src/${name}\n`);
    } else {
      process.stdout.write(`OK: src/${name}\n`);
    }
  } else {
    writeFileSync(srcPath, generated);
    process.stdout.write(`src/${name}: synced from root\n`);
  }
}

if (checkOnly && drifted) process.exit(1);
