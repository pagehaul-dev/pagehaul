// SPDX-License-Identifier: MIT
// ─── The blocklist generator must not resurrect what T26 removed ─────────────
// Regression (Task 36): two defects, both shipped.
//
// (a) The generator was half-migrated. 9942ce3 converted the module to lazy JSON
//     loading but left the script's emit block writing the OLD inline-Set form,
//     so re-running the script silently reverted 55607cb (dead export) and the
//     whole of T26. Anyone following the documented "re-run the generator"
//     workflow got a different module than the one under test.
//
// (b) Both licence labels were false. A permissive SPDX id was asserted for a
//     source that grants none (Peter Lowe's page states no licence at all) and
//     for one that is non-commercial with attribution required (Dan Pollock's
//     hosts file). A false copyright-management identifier is an affirmative
//     falsehood, not an omission — a materially different exposure from a
//     missing label. The literals are deliberately NOT quoted here: the plan's
//     Verify greps for them across scripts/ and src/, and documenting the
//     regression must not make that gate fail.
//
// FL-46 (Task 36 follow-up): The generator is now a REPORTER ONLY — it fetches,
// diffs, and REPORTS domain counts but writes NOTHING. The ad-blocklist module
// is hand-maintained and matches a user-supplied hosts file via PAGEHAUL_BLOCKLIST_FILE.
// These are source-shape pins, so every assertion is family-parametrized: the
// export is checked in BOTH files that could carry it, licence labels are
// checked across ALL sources rather than the two named ones.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GEN = path.join(ROOT, 'scripts', 'build-blocklist.mjs');
const MODULE = path.join(ROOT, 'src', 'lib', 'ad-blocklist.mjs');

const gen = readFileSync(GEN, 'utf8');
const mod = readFileSync(MODULE, 'utf8');

/** Permissive identifiers we must never assert about a source we cannot verify. */
const PERMISSIVE_SPDX =
  /^(MPL-2\.0|MIT|BSD(-\d\.\d)?(-\w+)?|Apache-2\.0|GPL(-\d\.\d)?(-\w+)?|ISC|Unlicense|CC0(-\d\.\d)?|CC-BY(-\d\.\d)?(-\w+)?)$/;

describe('T36 — blocklist generator is honest about what it emits', () => {
  it('the dead inline-Set export exists in neither the generator nor the module', () => {
    // why the family loop: 55607cb deleted the export from the MODULE while the
    // GENERATOR kept emitting it. Pinning only the file the bug was reported in
    // is the sibling-drift shape this campaign has hit three times.
    for (const [name, src] of [
      ['scripts/build-blocklist.mjs', gen],
      ['src/lib/ad-blocklist.mjs', mod],
    ]) {
      assert.ok(
        !src.includes('AD_TRACKER_DOMAINS'),
        `${name} still references AD_TRACKER_DOMAINS — re-running the generator would resurrect a deleted export`,
      );
    }
  });

  it('writes NO ad-blocklist.json and never the hand-maintained module (FL-46: reporter only)', () => {
    // FL-46: the generator is a reporter — it fetches, diffs, reports, but writes NOTHING.
    // The ad-blocklist module is hand-maintained; the loader reads PAGEHAUL_BLOCKLIST_FILE.
    // This test asserts NO writeFileSync calls to ad-blocklist.json or ad-blocklist.mjs.
    const bindings = new Map(
      [...gen.matchAll(/const\s+(\w+)\s*=\s*join\(([^;]*)\);/g)].map((m) => [m[1], m[2]]),
    );
    const targets = [...gen.matchAll(/writeFileSync\(\s*([^,]+),/g)].map(
      (m) =>
        // an unresolvable identifier is kept verbatim rather than dropped — a target
        // we cannot read must still be checked, not silently skipped
        bindings.get(m[1].trim()) ?? m[1].trim(),
    );

    // The generator must not write ad-blocklist.json or ad-blocklist.mjs
    // It may have NO writeFileSync calls at all (reporter only)
    for (const t of targets) {
      assert.ok(
        !t.includes('ad-blocklist.mjs'),
        `generator still writes the hand-maintained module (${t}) — re-running it reverts T26`,
      );
      assert.ok(
        !t.includes('ad-blocklist.json'),
        `generator writes ad-blocklist.json (${t}) — FL-46 requires reporter-only, no writes`,
      );
    }
    // It's valid for targets to be empty (reporter writes nothing)
    // but if there ARE writes, they must not be to the blocklist files
  });

  it('every source carries a licence label, and no label asserts a grant we cannot verify', () => {
    // CONTROL ARM, and the reason this pin is not decorative: the two absence
    // greps below pass trivially if SOURCES is emptied or deleted wholesale.
    // This asserts the positive first — one label per source — so deleting the
    // whole block turns the pin RED instead of GREEN.
    const labels = [...gen.matchAll(/license:\s*"([^"]*)"/g)].map((m) => m[1]);
    const sources = [...gen.matchAll(/^\s*url:\s*"https?:\/\//gm)].length;

    // ABSOLUTE floors first. The relation `labels.length === sources` is NOT a
    // control on its own: deleting the whole SOURCES block drives both counts to
    // zero, so 0 === 0 passes and the pin reports GREEN over a generator that
    // names no source at all. Measured — that mutation was green until these two
    // lines were added. A control whose two sides move together proves nothing.
    assert.ok(
      sources >= 1,
      'SOURCES names no source — every absence check below now passes vacuously',
    );
    assert.ok(
      labels.length >= 1,
      'no licence label survives — the two absence greps would pass on a deleted block',
    );

    assert.equal(
      labels.length,
      sources,
      `expected one licence label per source (${sources}), found ${labels.length} — ` +
        'the label block was emptied or deleted, which the absence checks alone would pass',
    );

    for (const label of labels) {
      assert.ok(label.trim().length > 0, 'a source has an empty licence label');
      assert.ok(
        !PERMISSIVE_SPDX.test(label.trim()),
        `false licence grant: "${label}" states terms upstream never granted — ` +
          'record what upstream says, not what redistribution would need',
      );
    }
  });
});
