// SPDX-License-Identifier: MIT
// ─── No doc or warning may send a user to `.env` ────────────────────────────
// Nothing in `src/` reads a dotenv file: no `dotenv`, no `loadEnvFile`, no
// `--env-file`. Twelve documentation sites and one startup warning told users to
// set variables there, and following them did nothing — silently. The sharpest
// case: `docs/BROWSERS.md` told a user to append `CHROMIUM_PATH` to `.env` to fix
// "no browser found", which costs the balanced and heavy tiers with no diagnostic.
//
// WHY BOTH HALVES: a markdown-only scan leaves the warning strings free to
// regress, and a warning is what a user hits first. The code half is also the
// shape this repo already shipped a bug through — the redaction scan read
// `src/lib/*.mjs` only and missed four raw sites in `scrape.mjs` / `serve.mjs`,
// one directory up. Same directory-granularity hole, so this scans the entry
// points too.
//
// MUTATION-PROVEN 2026-11-17: re-inserting "set CHROMIUM_PATH in .env" into
// `docs/FAQ.md` failed case 1, and into `detect.mjs`'s warning failed case 2.
// A scan pin that was never planted is decorative.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(SRC, '..');

// why this regex and not a plain `/\.env/`: `process.env` is everywhere in the
// code and `.env.example` is legitimate documentation of variable NAMES. The
// lookbehind drops the first, the lookahead drops the second; everything else —
// "in .env", ">> .env", "`.env` file" — is a claim pagehaul will not honour.
const ENV_CLAIM = /(?<![\w-])\.env(?![.\w-])/;

/** The root docs a user reads first, plus every markdown file under `docs/`. */
function markdownFiles() {
  const roots = ['README.md', 'QUICKSTART.md', 'SECURITY.md', 'CONTRIBUTING.md'];
  const out = roots.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f));
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.md')) out.push(p);
    }
  };
  walk(path.join(ROOT, 'docs'));
  return out;
}

/** Files that emit user-facing text — `lib/` plus the two root entry points. */
function codeFiles() {
  const lib = fs
    .readdirSync(path.join(SRC, 'lib'))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => path.join(SRC, 'lib', f));
  return [...lib, path.join(SRC, 'scrape.mjs'), path.join(SRC, 'serve.mjs')];
}

function offenders(files) {
  const hits = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (ENV_CLAIM.test(line)) hits.push(`${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  return hits;
}

describe('no doc or warning sends a user to .env', () => {
  it('markdown documents name the mechanism that exists', () => {
    const hits = offenders(markdownFiles());
    assert.deepEqual(
      hits,
      [],
      `these docs send users to a file pagehaul never reads:\n${hits.join('\n')}`,
    );
  });

  it('user-facing strings name the mechanism that exists', () => {
    const hits = offenders(codeFiles());
    assert.deepEqual(
      hits,
      [],
      `these source lines send users to a file pagehaul never reads:\n${hits.join('\n')}`,
    );
  });
});
