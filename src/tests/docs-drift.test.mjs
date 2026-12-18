// SPDX-License-Identifier: MIT
// Public docs-drift canary — guards the PUBLIC surface (tracked docs). Runs on
// a fresh clone with zero private-vault references. The maintainer's private
// docs are guarded separately by a gitignored canary that is not shipped.
//
// Prevents the observed public regression failure modes:
//   1. stale test-count claims in authority docs (~1,305 vs real ~1,400)
//   2. root shadows edited directly then clobbered by sync-docs
//   3. tracked docs linking to tracked files that don't exist (broken
//      relative links after renames/moves)
//   4. a live doc still advertising the removed 16k bundled blocklist
// All checks are LIVE-DERIVED: the test recomputes truth from disk every run.
// A snapshot number here would rot exactly like the docs it guards.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SUBCOMMANDS, SUBCOMMAND_FLAGS } from '../lib/args.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const TESTS_DIR = join(REPO_ROOT, 'src', 'tests');

// Live-derived: count it() calls recursively across all test dirs the
// runner's npm-test glob covers (tests/*.mjs + regression/adversarial/
// security/integration/performance/edge-cases/e2e/reliability).
function countItCalls(dir = TESTS_DIR, total = 0) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total = countItCalls(full, total);
    else if (entry.name.endsWith('.mjs')) {
      const src = readFileSync(full, 'utf8');
      total += (src.match(/^\s*(?:it|test)\(/gm) || []).length;
    }
  }
  return total;
}

// Tracked markdown, from git rather than the filesystem — the same reason as
// the link check below: readdirSync also returns gitignored scratch that no
// clone has.
function trackedMarkdown() {
  return execFileSync('git', ['ls-files', '--', '*.md'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .split('\n')
    .filter(Boolean);
}

// Dated records are excluded from count checks because their numbers were
// TRUE at publication — rewriting them falsifies history.
//
// This exclusion list is the load-bearing half of the design. The previous
// hardcoded COUNT_DOCS was a closed list of 4 files, which fails OPEN: a new
// doc carrying a count was never scanned. Deriving the scanned set from
// `git ls-files` inverts it: a new doc is covered the day it lands, and only
// escapes if someone adds it HERE, with a stated reason.
const DATED_RECORDS = new Set(['CHANGELOG.md', 'src/CHANGELOG.md', 'docs/BENCHMARK-REPORT.md']);

// Docs carrying test-count claims, derived from tracked markdown (the vault
// trio is gitignored and guarded by the private canary instead).
const COUNT_DOCS = trackedMarkdown()
  .filter((p) => !DATED_RECORDS.has(p))
  .map((p) => join(REPO_ROOT, p));

const liveIts = countItCalls();

describe('docs-drift canary: counts live-derived, never snapshot', () => {
  it('authority docs claim a test count within 5% of live count', () => {
    assert.ok(liveIts > 500, `live it() count implausible: ${liveIts}`);
    const drift = [];
    for (const doc of COUNT_DOCS) {
      if (!existsSync(doc)) continue;
      const text = readFileSync(doc, 'utf8');
      // ~1,305 it() calls / 1,404 tests / badge ~1889 — count claims tied to
      // the test suite. Negative lookbehind keeps "$3,120/mo savings" out.
      //
      // `{1,2},?[0-9]{3}` requires FOUR digits, so 3-digit claims are invisible.
      // That looks like a gap worth closing. It is not — widening to `{0,2}`
      // matches `208 test files` (a FILE count) as a test count: 208 vs live
      // 1889 is 89% off, failing a correct doc on the first run. The 4-digit
      // floor is what keeps file/case counts out. If a 3-digit TEST-count claim
      // ever appears, fix it with a narrower unit token (`it\(\)` only), not by
      // widening the digits.
      const claims = [
        ...text.matchAll(/(?<!\$)~?([0-9]{1,2},?[0-9]{3})\s*(?:it\(\)\s*calls?|tests?\b|-blue)/g),
      ].map((m) => Number(m[1].replace(',', '')));
      for (const claim of claims) {
        const ratio = Math.abs(claim - liveIts) / liveIts;
        if (ratio > 0.05) {
          drift.push(
            `${relative(REPO_ROOT, doc)}: claims ${claim}, live ${liveIts} (${Math.round(ratio * 100)}% off)`,
          );
        }
      }
    }
    assert.deepStrictEqual(
      drift,
      [],
      `stale test-count claims (live count: ${liveIts}):\n${drift.join('\n')}`,
    );
  });

  it('tracked docs have no broken relative links (runs on clones too)', () => {
    // why: this guards PUBLIC docs — it must pass on a fresh clone. Two broken
    // `../README.md#comparison` links survived in comparisons/ for weeks because
    // nothing checked link targets. Anchors (#foo) are NOT validated — GitHub
    // regenerates them from headings and only the file existence is statically
    // checkable here.
    //
    // why `git ls-files` and not readdirSync: readdirSync is a FILESYSTEM glob, so
    // it also picked up gitignored scratch (plan.md, .gitignore:11) — files absent
    // on every clone, which is exactly the condition this check's name promises.
    const tracked = execFileSync('git', ['ls-files', '--', '*.md'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
      .split('\n')
      .filter(Boolean);
    const docDirs = ['', 'docs', 'docs/recipes', 'docs/migration', 'docs/comparisons'];
    // `d === ''` means "top level only" — NOT "everything". Without the
    // segment check, '' prefixes every path and pulls in src/, whose links are
    // relative to src/ and resolve against a different root.
    const inDocDirs = (p) =>
      docDirs.some((d) => (d === '' ? !p.includes('/') : p.startsWith(`${d}/`)));
    const broken = [];
    for (const relPath of tracked.filter(inDocDirs)) {
      const doc = join(REPO_ROOT, relPath);
      // Strip fenced code blocks, then inline-code spans: documented
      // examples like `[text](url)` and template placeholders inside
      // ``` blocks are prose, not links. Fences first — the inline-span
      // regex alone can pair a fence's backticks across a whole block
      // and swallow real links outside it.
      const text = readFileSync(doc, 'utf8')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`]*`/g, '');
      // [text](target) — relative links only; http(s)://, mailto:, and
      // bare-anchor links are out of scope. Strip anchors before checking.
      for (const m of text.matchAll(/\]\(([^)]+)\)/g)) {
        const raw = m[1].trim();
        if (/^(?:[a-z]+:)?\/\/|^mailto:|^#/.test(raw)) continue;
        const target = raw.split('#')[0];
        if (!target) continue; // bare anchor, covered by the # case above
        const resolved = resolve(dirname(doc), target);
        if (!existsSync(resolved)) {
          broken.push(`${relative(REPO_ROOT, doc)}: ${raw} not found`);
        }
      }
    }
    assert.deepStrictEqual(
      broken,
      [],
      `broken relative links in tracked docs:\n${broken.join('\n')}`,
    );
  });

  // Shared by the next two tests: a line that still advertises the removed
  // bundled list, vs. one that correctly explains why it is gone. Both can
  // contain "16k" — the discriminator is the REMOVAL MARKER, never the token.
  const BLOCKLIST_CLAIM = /\b16[,.]?000\b|\b16k\b/i;
  const REMOVAL_MARKER = /\b(removed|deleted|no longer|ships no|no bundled|not shipped)\b/i;

  // Clause scope, not line scope. A whole-LINE marker check fails OPEN on a line
  // that both explains the removal and keeps asserting the list — mutation-proven:
  // planting `pagehaul has a 16k-domain blocklist; it was removed last month and
  // still blocks 16k domains.` into a tracked doc stayed GREEN, because the marker
  // and the stale claim shared a line.
  //
  // The marker exempts the CLAIM IT SITS WITH, so the unit is the clause: every
  // clause carrying a claim must carry its own marker. Note the direction — an
  // "any clause has both" rule does NOT work, because the planted line carries a
  // claim in BOTH clauses and the marked second clause would exempt the unmarked
  // first. Boundaries are sentence terminators, the em dash, and the pipe that
  // separates markdown table cells (the shape a stale CONTRIBUTING row takes).
  const claimClauses = (line) => line.split(/(?<=[.;!?])\s+|\s+—\s+|\|/);
  const advertisesList = (line) =>
    BLOCKLIST_CLAIM.test(line) &&
    claimClauses(line).some((c) => BLOCKLIST_CLAIM.test(c) && !REMOVAL_MARKER.test(c));

  it('no live doc still claims pagehaul ships a bundled domain list', () => {
    // why: the vendored 16k-domain blocklist was deleted — it carried no author,
    // URL or licence. A scan that reported 3 of 6 was the entire failure, so this
    // walks every TRACKED markdown file rather than a list somebody chose.
    //
    // Dated records are exempt: their numbers were TRUE at publication and
    // rewriting them falsifies history (same rule as the count canary above).
    const offenders = [];
    for (const relPath of trackedMarkdown()) {
      if (DATED_RECORDS.has(relPath)) continue;
      readFileSync(join(REPO_ROOT, relPath), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (advertisesList(line)) {
            offenders.push(`${relPath}:${i + 1}: ${line.trim().slice(0, 140)}`);
          }
        });
    }
    assert.deepStrictEqual(
      offenders,
      [],
      `docs still advertise the bundled domain list that was removed. Either the ` +
        `claim is stale (rewrite it: pagehaul ships NO domain list; supply one via ` +
        `PAGEHAUL_BLOCKLIST_FILE) or it is a genuine removal note that needs the ` +
        `marker word removed/deleted/no longer/ships no:\n${offenders.join('\n')}`,
    );
  });

  it('the removal-note exemption still holds for the docs that legitimately say 16k', () => {
    // Control, and the reason the scan above is safe to keep. Two tracked docs
    // MUST keep saying "16k" — CLAUDE.md and the benchmark corpus note both use
    // it to explain why the list was deleted. A scan that flagged those would be
    // "fixed" by deleting true documentation, which is strictly worse than the
    // stale claims it replaced. So the exemption is pinned, not incidental.
    //
    // The premise assertion is load-bearing: if someone legitimately removes the
    // line, this fails with "premise changed" instead of passing vacuously.
    for (const relPath of ['CLAUDE.md', 'benchmark/corpus/README.md']) {
      const claims = readFileSync(join(REPO_ROOT, relPath), 'utf8')
        .split('\n')
        .filter((l) => BLOCKLIST_CLAIM.test(l));
      assert.ok(
        claims.length > 0,
        `${relPath} no longer mentions the removed list — this control's premise ` +
          'changed. Update it deliberately; do not delete the assertion.',
      );
      for (const line of claims) {
        // Same predicate the scan uses, so this is a control of THAT scan. A
        // control that re-implemented the rule would drift from it silently and
        // keep passing while the scan it guards changed underneath.
        assert.ok(
          !advertisesList(line),
          `${relPath} mentions the removed list as a live capability, so the ` +
            `claim scan flags it: ${line.trim().slice(0, 140)}`,
        );
      }
    }
  });
});

// ── Recipe command surface ──────────────────────────────────────────────────
// why: the auth recipe taught `--tier=heavy --session=myapp` followed by "log in
// through the headed Chromium window". No headed mode exists — every launch is
// headless: true — so the documented workflow was impossible to perform. It also
// passed --header with no tier floor, and tier 0 drops custom headers entirely.
// Neither defect fails a build: a page describing a mode nobody can reach still
// renders perfectly. That is why this is a doc pin and not a code pin.
describe('recipes describe commands that exist', () => {
  const RECIPES = join(REPO_ROOT, 'docs', 'recipes');
  const recipes = () => readdirSync(RECIPES).filter((f) => f.endsWith('.md'));

  // Logical commands, not physical lines: a `\` continuation puts the subcommand
  // and its flags on different physical lines, which is exactly where a per-line
  // scan goes blind.
  const logicalLines = (text) => {
    const out = [];
    for (const line of text.split('\n')) {
      if (out.length > 0 && out[out.length - 1].endsWith('\\')) {
        out[out.length - 1] = `${out[out.length - 1].slice(0, -1)} ${line.trim()}`;
      } else out.push(line);
    }
    return out;
  };

  it('no recipe advertises a headed browser window', () => {
    const offenders = [];
    for (const f of recipes()) {
      readFileSync(join(RECIPES, f), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/\bheaded\b/i.test(line))
            offenders.push(`docs/recipes/${f}:${i + 1}: ${line.trim()}`);
        });
    }
    assert.deepStrictEqual(
      offenders,
      [],
      'every browser launch is headless: true — a recipe cannot ask the reader to ' +
        `interact with a window:\n${offenders.join('\n')}`,
    );
  });

  it('every flag in a recipe command is accepted by that subcommand', () => {
    // Family loop: every recipe, not just the one that broke. The defect that
    // motivated this pin was a flag the subcommand ACCEPTED but never read, so
    // "it parses without error" is not the bar — the flag has to be in the
    // subcommand's advertised set.
    const subs = [...SUBCOMMANDS].sort((a, b) => b.length - a.length);
    const subRe = new RegExp(`pagehaul\\s+(${subs.join('|')})\\b`);
    const offenders = [];
    for (const f of recipes()) {
      for (const line of logicalLines(readFileSync(join(RECIPES, f), 'utf8'))) {
        const m = line.match(subRe);
        if (!m) continue;
        for (const g of line.matchAll(/--([a-z0-9-]+)/g)) {
          const flag = g[1];
          if (flag === 'help' || flag === 'no-rotate-ua') continue;
          if (!SUBCOMMAND_FLAGS[m[1]]?.includes(flag)) {
            offenders.push(`docs/recipes/${f}: pagehaul ${m[1]} --${flag}`);
          }
        }
      }
    }
    assert.deepStrictEqual(
      offenders,
      [],
      'recipes name flags their subcommand does not accept — the reader runs them ' +
        `and the flag reaches nothing:\n${offenders.join('\n')}`,
    );
  });

  it('batch recipes point --out at a directory, never a file', () => {
    // why: runBatch hard-fails with "--out in batch mode must be a directory (one file
    // per URL)". Three shipped docs passed a filename, so every reader following them
    // hit exit 1 on the first command. The flag exists and parses — only the VALUE is
    // wrong, which is why the flag pin above cannot see it.
    const offenders = [];
    for (const f of recipes()) {
      for (const line of logicalLines(readFileSync(join(RECIPES, f), 'utf8'))) {
        if (!line.includes('--batch=')) continue;
        const out = line.match(/--out=(\S+)/);
        if (out && !out[1].endsWith('/')) {
          offenders.push(`docs/recipes/${f}: --out=${out[1]} (batch mode needs a directory)`);
        }
      }
    }
    assert.deepStrictEqual(
      offenders,
      [],
      `batch mode writes one file per URL, so --out must be a directory:\n${offenders.join('\n')}`,
    );
  });
});
