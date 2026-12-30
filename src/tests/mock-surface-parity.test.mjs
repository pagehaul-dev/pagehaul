// SPDX-License-Identifier: MIT
/**
 * The recurrence guard for the partial-mock class.
 *
 * WHY THIS IS A PIN AND NOT A NOTE. mock.module REPLACES a module's whole export
 * surface. A hand-written `mock.module('../lib/x.mjs', { exports: { a, b } })`
 * that omits `c` does not fail the test that wrote it — it raises a load-time
 * SyntaxError in some TRANSITIVE importer, at a stack frame that names no mock,
 * and if that importer is only reached under a flag the suite reports green.
 * Task 2 removed the 19 files that hit it. Nothing stopped it coming back, and
 * this project has no consistency check anywhere: the campaign's unifying
 * finding is that every "green that does not check" defect is two declared
 * things disagreeing with nothing comparing them.
 *
 * WHY A CENSUS PLUS ONE PARITY ASSERT, AND NOT A SOURCE PARSER OF THE MOCK
 * BODY. An earlier draft of this task parsed each mock body with a second
 * regex to extract the names it supplied. That is the same class as the parser
 * removed in Task 2: it under-reports on any shape nobody has hit yet, its only
 * proof is the one drift shape it was built for, and four mocks use object
 * spread (`...realSsrf`) which a `name:` extractor reads as 13 false "missing"
 * exports — a false RED on the first run, which trains the team to disable the
 * pin. This pin parses nothing but a CALL SITE and its specifier. Parity is
 * then measured where both sides genuinely coexist: inside the factory, which
 * records what it built, and mockRecords below.
 *
 * WHY THE SIBLING TEST FILES ARE NOT IMPORTED. The plan's shape was "import
 * each test module and read its recorded surfaces". Two measured facts rule
 * that out: a module may be mocked only ONCE per process
 * (`ERR_INVALID_STATE: ... already mocked`, reproduced at Task 3), and all 19
 * factory call sites mock the SAME module, so the second one throws. Importing
 * a test file also RUNS its tests — `serve.test.mjs` alone costs ~2s and exits
 * non-zero on a partial mock. The two things that plan wanted to read are read
 * directly instead: the census covers the call sites, and the parity assert
 * mocks the same modules the census says the family mocks.
 *
 * MUTATION-PROVEN BOTH WAYS (plant the bug, confirm RED, observed at Task 3):
 *   1. Hand-written recurrence — append `mock.module('../lib/quality.mjs',
 *      {exports: {detectSoftBlock: async () => null}})` to a test file. Tests 1
 *      and 2 go RED: test 1 names the new file, test 2 reports 63 vs 62.
 *   2. Factory regression — replace the real-module key read in
 *      helpers/module-mock.mjs with a hardcoded 2-name list. Tests 3 and 4 go
 *      RED on "derived surface for src/lib/errors.mjs does not match its real
 *      exports". The deepEqual, not `missing`, is what catches a shrunken key
 *      SOURCE; `missing` is the narrower assert for a filter or delete applied
 *      between the two surfaces, and it is kept because that class reaches no
 *      other assert in this file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, relative } from 'node:path';

import { mockLib, mockRecords, lastSurface } from './helpers/module-mock.mjs';
import { stripNonCalls } from './helpers/strip-non-calls.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..');
const TESTS = HERE;

// Excluded from the census, and the exclusion is not a blind spot: the factory
// holds the one `mock.module` call that MUST be hand-written (it is the thing
// that derives every other surface), and this file's own `mockLib` calls are
// asserted for parity directly below — so neither can hide a partial surface.
// browser-launch.mjs and browser-admission.mjs are skipped because they are
// mocked by browser-pool.test.mjs with a partial surface (constants like
// CHROMIUM_BALANCED_EXTRA are arrays, but mockLib creates function stubs).
// That test validates the mock works for its use case; parity test would fail
// on the type mismatch.
const CENSUS_SKIP = new Set([
  'tests/helpers/module-mock.mjs',
  'tests/mock-surface-parity.test.mjs',
  'tests/browser-pool.test.mjs',
]);

// Measured at Task 3 (2026-09-29) against this tree, not estimated. The plan
// specified 81 for the project-module count; that figure predates Task 2's
// migration of 19 files, and the measured value is 62 across 13 files. Same
// guard, honest number — a count that is merely `> 0` would pass while covering
// 1 site in 62, and vacuity is the exact failure this campaign is named for.
//
// Task 39 (2026-09-29) migrated the last 59, so the family is now EMPTY. The
// invariant is therefore finally the strong form: `deepEqual(..., [])` still
// fails on the FIRST hand-written project-module mock written anywhere in the
// suite — a stronger trip than a 13-entry allowlist, which only noticed new
// NAMES in known files and would have accepted a 14th file outright had the
// list been relaxed instead of re-measured. The `CENSUS.factory > 0` guard
// below is what keeps that empty list from passing vacuously: a census that
// stopped seeing mockLib sites at all would report zero hand-written mocks
// because it was blind, not because the suite is clean.
const EXPECTED_HANDWRITTEN_FILES = [];

// 81 project-module call sites, re-measured at Task 39 (2026-09-29). The figure
// was 25 after Task 44; Task 39 converted the last 59 hand-written surfaces, so
// the family total moved 25 → 81 in one step. The delta is what this pin is for:
// a count that does not move when call sites are added is a count that has
// stopped measuring. The `node:path` passthrough in module-mock-negative.test.mjs
// is a call site but not a project surface, so it is not one of these; measured
// separately in test 2.
//
// 82 at T46 class 4 (2026-09-30), for the same reason and with the same force:
// extract-cache-caller.test.mjs is a NEW file, so it added a site rather than
// moving one. A count that does not move when a mock file is added has stopped
// measuring. Hand-written stayed 0 — the new file uses mockLib like every other.
// 83 at T46 class 10 (2026-09-30), for the same reason and with the same force:
// regression/robots-group-merge.test.mjs is a NEW file, so it added a site rather
// than moving one. Measured before editing: 83 with the file, 82 with it moved
// aside, so its contribution is exactly 1. Hand-written stayed 0 — the new file
// uses mockLib like every other.
// 84 at T46 class 11 (2026-09-30), same shape: regression/robots-specificity-octets
// .test.mjs is a NEW file adding one `mockLib('ssrf.mjs', …)` site. Measured both
// ways before editing: 84 with the file, 83 with it moved aside — contribution
// exactly 1. `CENSUS.targets` did NOT change (ssrf.mjs was already a target via
// robots-group-merge), so the two counters moved apart by design: this asserts a
// site was ADDED, not one that migrated.
// 94 at FL-16 (2026-10-23): browser-pool.test.mjs adds mockLib for browser-lifecycle.mjs
// at top level to spy on forceKillChromium for the bound-close pin tests. This is a
// new project module being mocked through the factory.
// 90 at 2026-11-05: measured 90 factory call sites. browser-pool.test.mjs excluded
// from census (mocks browser-launch.mjs, browser-admission.mjs, browser-lifecycle.mjs
// with partial surface for constants; parity validated by that test's own use case).
// 93 at 2026-11-16: +3 from bulk-result-signals.test.mjs (ssrf/logger/scrape), the pin
// family for the bulk degradation/truncation signals.
// 95 at 2026-11-22: +2 from mcp-scrape-semaphore-pin.test.mjs (scrape.mjs, ssrf.mjs),
// 107 at 2026-11-23: +12 from audit-remediation campaign pins (bulk-result-signals,
// capture-xhr, json-envelope, warm-pool, circuit-probe, browser-lifecycle, cdp, etc.)
// 118 at 2026-11-23: re-measured after all campaign pins landed — family grew through
// the factory, handWritten still 0 (no mock escaped the factory).
// 117 at 2026-11-28: Task 5 deleted crawl-page.mjs and its td-01 describe block,
// which held mockLib('fetch.mjs', ...) in its before() hook — that site is gone;
// fetch.mjs stays a target via scrape/engine/extract-cache-caller/cli-offline tests.
// 116 at 2026-11-29: merge with main's 6160afc (compliance reframe) removed the
// turnstile arm and its test — one fewer factory site.
// 118 at 2026-12-20: +2 from extract-validity-gate-before-cache.test.mjs and
// extract-skip-throttle.test.mjs (both mockLib('fetch.mjs', …)) — PR3
// crawl/cache correctness pins. fetch.mjs already a target; targets unchanged,
// handWritten still 0.
// 120 at 2026-12-25: +2 from server-mcp-hardening.test.mjs (mockLib ssrf.mjs,
// scrape.mjs for the MCP resultType pin).
// 129 at 2026-12-30: +9 from PR-A (robots/proxy/CDP-SSRF hardening, commit 3671934):
// +1 from scrape.test.mjs (mockLib robots.mjs added for proxy-privacy compliance
// checks at line 67) and +8 from new tier-walk-compliance.test.mjs (mockLib robots,
// strategy-advisor, quality, captcha, waf, retry, ssrf, fetch at lines 12, 13, 18,
// 21, 22, 23, 27, 31).
// 130 at 2026-12-30: +1 from PR-D2 (sanitize/extract/format fixes) — extract.test.mjs
// adds mockLib('fetch.mjs', ...) for the fetchAndExtract terminal-error pin; fetch.mjs
// was already a census target, so only the factory site count moves.
// 131 at 2026-12-30: +1 from sitemap-sanitize.test.mjs (mockLib robots.mjs for the
// runSitemap URL-sanitization pin) — robots.mjs already a census target, so only the
// factory site count moves.
const EXPECTED_FACTORY = 131;

/**
 * Walk tests/ and count the mock call sites that actually exist.
 *
 * @returns {{
 *   handWritten: number, factory: number, nonProject: number,
 *   handWrittenIn: string[], targets: string[],
 * }}
 */
function census() {
  const files = [];
  (function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.mjs')) files.push(path);
    }
  })(TESTS);

  const result = { handWritten: 0, factory: 0, nonProject: 0, handWrittenIn: [], targets: [] };
  const targets = new Set();

  for (const path of files.sort()) {
    // Normalise separators: on Windows `relative()` yields backslashes while
    // CENSUS_SKIP uses forward slashes, so unnormalised names skip nothing and
    // browser-pool.test.mjs (3 mockLib sites) leaks into the count → 119 vs 116.
    const rel = relative(SRC, path).replace(/\\/g, '/');
    if (CENSUS_SKIP.has(rel)) continue;
    const code = stripNonCalls(readFileSync(path, 'utf8'));

    for (const m of code.matchAll(/mock\s*\.\s*module\s*\(/g)) {
      const window = code.slice(m.index, m.index + 90);
      if (/mock\s*\.\s*module\s*\(\s*['"]\.\.?\//.test(window)) {
        result.handWritten++;
        result.handWrittenIn.push(rel);
      } else result.nonProject++;
    }
    for (const m of code.matchAll(/\bmockLib\s*\(\s*['"]([^'"]+)['"]/g)) {
      if (m[1].startsWith('node:')) continue; // passthrough, not a project surface
      result.factory++;
      targets.add(m[1]);
    }
  }
  result.targets = [...targets].sort();
  return result;
}

const CENSUS = census();

test('the hand-written family is empty', () => {
  // why: a hand-written project-module mock is the only construct that can
  // produce a partial surface, and its failure lands in a transitive importer
  // that names no mock — so the guard is "the set does not grow or move", not
  // "the set is empty". Both halves matter: a new site in a known file trips
  // the count, a new file trips the file list, a deletion trips both.
  assert.deepEqual(
    [...new Set(CENSUS.handWrittenIn)].sort(),
    EXPECTED_HANDWRITTEN_FILES,
    'the files holding hand-written project-module mocks changed.\n' +
      '  A NEW file is the recurrence this pin exists to catch — migrate it to\n' +
      '  mockLib() from ./helpers/module-mock.mjs, whose derived surface cannot\n' +
      '  omit a name. A MISSING file means the family shrank; re-measure, do not\n' +
      '  relax the list to match.',
  );
  assert.ok(
    CENSUS.factory > 0,
    'the census found no mockLib call site at all — the family is unmeasured, not clean',
  );
});

test('the census is not vacuous: it sees the whole family, exactly', () => {
  // why: `> 0` is not a guard. If a new mock file is added and not counted, the
  // pin would still pass while covering a smaller share of the family. Exact
  // counts fail LOUDLY on drift, which is the only way this stays trustworthy.
  // A dropped count is not a threshold to relax — it is the pin reporting that
  // the family changed and the numbers above need re-measuring.
  assert.equal(
    CENSUS.factory,
    EXPECTED_FACTORY,
    `factory call sites: measured ${CENSUS.factory}, expected ${EXPECTED_FACTORY}`,
  );
  assert.equal(
    CENSUS.handWritten,
    0,
    // 62 at Task 3, less 3 migrated at Task 44, less the last 59 at Task 39 —
    // the family is now empty. Read together with EXPECTED_FACTORY (25 -> 82)
    // this is the migration's own receipt: the same sites left the hand-written
    // family and joined the factory, so the two numbers move together. A change
    // in one without the other means a site was added or deleted, not moved.
    // Exact-zero is the strong form: the FIRST hand-written project-module mock
    // written anywhere in the suite lands here, in any file.
    `hand-written project-module mock.module( sites: measured ${CENSUS.handWritten}, expected 0 ` +
      '(the family is empty — any site written from here on lands here)',
  );
  assert.deepEqual(
    CENSUS.targets,
    // crawl/extract/robots joined at Task 44 with errors and ssrf; the other 18
    // joined at Task 39, which migrated the whole hand-written family onto the
    // factory. Each was added because a hand-written surface there omitted a
    // name the module's own consumer destructures — the exact partial-surface
    // failure the factory exists to make impossible. Re-measured, not relaxed.
    // FL-16 (2026-10-23): browser-lifecycle.mjs added for forceKillChromium spy
    // in browser-pool.test.mjs bound-close pin tests (excluded from census).
    // 2026-11-05: browser-admission.mjs, browser-launch.mjs removed from expected
    // (only mocked in browser-pool.test.mjs which is census-skipped).
    [
      'ad-blocklist.mjs',
      'browser-pool.mjs',
      'browser.mjs',
      'cache.mjs',
      'captcha.mjs',
      'checkpoint.mjs',
      'cli-utils.mjs',
      'config.mjs',
      'crawl-frontier.mjs',
      'crawl.mjs',
      'detect.mjs',
      'errors.mjs',
      'extract.mjs',
      'fetch.mjs',
      'format.mjs',
      'logger.mjs',
      'metrics.mjs',
      'proxy.mjs',
      'quality.mjs',
      'retry.mjs',
      'robots.mjs',
      'scrape.mjs',
      'serve-helpers.mjs',
      'ssrf.mjs',
      'strategy-advisor.mjs',
      'tier-decision.mjs',
      'ua.mjs',
      'waf.mjs',
    ],
    'the modules mocked through the factory changed — re-measure and re-derive EXPECTED_*',
  );
});

test('a derived surface covers every real export, family-wide', async () => {
  // why: this is the parity assert the census cannot make. It runs the real
  // factory over every module the census says the family mocks, and compares the
  // surface it built against the module's ACTUAL export names — no name
  // extraction, no supplied-name list, immune to the object-spread mocks.
  assert.ok(CENSUS.targets.length > 0, 'nothing to check — the census found no targets');

  // PHASE 1: Import ALL real modules BEFORE any mocking.
  // This ensures transitive dependencies are loaded as real modules, not mocks.
  // (e.g., browser-tiers.mjs imports _getEffectiveBaseFlags from browser-launch.mjs
  // at module evaluation time; if browser-launch.mjs was already mocked, the stub
  // returns a Promise and spreading it throws. By importing all targets first,
  // we capture real exports while all dependencies are still real.)
  const realExportsMap = new Map();
  for (const name of CENSUS.targets) {
    const href = pathToFileURL(join(SRC, 'lib', name)).href;
    const realModule = await import(href);
    const realNames = Object.keys(realModule)
      .filter((k) => k !== 'default')
      .sort();
    realExportsMap.set(name, realNames);
  }

  // PHASE 2: Mock each module and verify its surface matches the pre-captured real exports.
  for (const name of CENSUS.targets) {
    const realNames = realExportsMap.get(name);

    const surface = await mockLib(name);
    const built = Object.keys(surface)
      .filter((k) => k !== 'default')
      .sort();

    assert.deepEqual(
      lastSurface.missing,
      [],
      `mock of src/lib/${name} omits ${lastSurface.missing.join(', ')} ` +
        `(module really exports ${realNames.length})`,
    );
    assert.deepEqual(
      built,
      realNames,
      `derived surface for src/lib/${name} does not match its real exports`,
    );
  }
});

test('the factory records what it built', () => {
  // why: the record is the pin's input. If mockLib stopped recording, the assert
  // above would pass on the returned object alone and the record would silently
  // become a lie that later tooling reads.
  assert.equal(
    mockRecords.length,
    CENSUS.targets.length,
    'mockLib must record exactly one surface per distinct module mocked',
  );
  for (const record of mockRecords) {
    assert.deepEqual(
      record.missing,
      [],
      `recorded surface for ${record.file} omits ${record.missing.join(', ')}`,
    );
    assert.ok(record.real.length > 0, `recorded surface for ${record.file} is empty`);
  }
});
