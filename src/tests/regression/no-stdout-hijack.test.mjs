// SPDX-License-Identifier: MIT
// ─── No test may hijack process.stdout ──────────────────────────────────────
// Regression: scrape-dispatch.test.mjs replaced `process.stdout.write` to observe
// what `runSitemap` wrote. stdout was the ONLY thing that function emitted, so a
// test had no other way in — but the replacement is process-global, and node:test
// reports through that same global.
//
// Measured on Node 25.0.0, running the file through the sanctioned runner:
//   • clean run reported `tests 23 / suites 6 / pass 23` — two of runSitemap's
//     three tests were simply absent from the tally, with no marker of any kind.
//   • an `assert.fail()` planted as the first statement of the absent test
//     produced `tests 22 / suites 5 / pass 22 / fail 0`. The suite line read
//     `✖ runSitemap` and the process exited 1, so the GATE was never fooled —
//     but the summary claimed zero failures while a hard assertion had thrown.
//   • the describe reported one child where it had registered three.
//
// Mechanism, proven rather than inferred: keeping the registrations and
// replacing only the two hijacking bodies with no-ops restored `tests 25 /
// suites 6`. Isolated to the mock flag — `--test-force-exit` changed nothing.
// NOT the mechanism, recorded so it is not re-tried: the reporter writing to
// the swallowed stream. `--test-reporter-destination=stderr` still reported 23.
//
// The fix is a sink parameter on `runSitemap`, so the test observes the return
// of a passed-in writer and process.stdout is never touched. THIS pin is what
// stops the next person from reintroducing the same shape in a new file — at
// the time of writing scrape-dispatch.test.mjs was the ONLY offender, so a
// pin naming it would have caught nothing that a source read would not, and
// would have been silently vacuous the moment a second file did it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const TESTS = join(HERE, '..');
const SRC = join(TESTS, '..');
const HANDLERS = join(SRC, 'lib', 'cli-handlers.mjs');

// Matches an ASSIGNMENT to the global, not a read of it. `\s*=[^=]` excludes
// `==` and `=>`. A pure read (`const orig = process.stdout.write`) is not a
// hijack; the save-and-restore pair around one is exactly the hijack.
const HIJACK = /process\.stdout\.write\s*=[^=]/;

// This file names the pattern in a sanity string, so the scan finds itself. One
// exclusion, for a stated reason, asserted to be exactly this file below — an
// open-ended self-exclusion is the vacuity this campaign keeps finding.

function testFiles() {
  const out = [];
  (function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.mjs')) out.push(p);
    }
  })(TESTS);
  return out;
}

/**
 * Extract one function's full text by counting braces.
 *
 * why not `slice(start, indexOf('\n}'))`: the first line-start `}` is not reliably
 * the function's end, and a slice that stops early produces an assert that silently
 * covers less — which is worse than no assert, because it still reads as one.
 * Known limit: a brace inside a string or regex literal would skew the count. This
 * function's body has none, and the length check below catches a bad extraction.
 *
 * @param {string} src - File contents
 * @param {string} name - Function name
 * @returns {string} From `async function <name>(` to its matching `}` inclusive
 */
function fnBody(src, name) {
  const start = src.indexOf(`async function ${name}(`);
  if (start < 0) throw new Error(`async function ${name} not found`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}`);
}

describe('T48 class 1 — no test hijacks process.stdout', () => {
  it('no test file assigns process.stdout.write', () => {
    const offenders = testFiles()
      .filter((p) => p !== fileURLToPath(import.meta.url))
      .filter((p) => HIJACK.test(readFileSync(p, 'utf8')))
      .map((p) => relative(SRC, p));
    assert.deepEqual(
      offenders,
      [],
      'these test files replace process.stdout.write process-wide, which corrupts ' +
        "node:test's own reporting:\n" +
        offenders.map((f) => `  ${f}`).join('\n') +
        '\n  Inject the sink instead. `runSitemap(merged, write)` takes one; if the ' +
        'function under test emits only to stdout and has no seam, add the seam — ' +
        'do not reach for the global.',
    );
  });

  it('the scan is not vacuous, and its one exclusion is this file', () => {
    // why: a scan that walks no files, or one whose pattern cannot match, passes
    // forever and looks identical to a clean suite. The offender file used to
    // exist, so the pattern demonstrably CAN match a real hijack — that is what
    // makes it worth asserting the live cases rather than a `> 0` count.
    const files = testFiles();
    assert.ok(files.length > 50, `scan found only ${files.length} test files`);
    assert.equal(
      files.filter((p) => p === fileURLToPath(import.meta.url)).length,
      1,
      'the self-exclusion must match exactly this file and nothing else',
    );

    // the two shapes that must be flagged
    assert.ok(HIJACK.test('process.stdout.write = fn;'), 'a bare assignment must match');
    assert.ok(
      HIJACK.test('const o = process.stdout.write; process.stdout.write = o;'),
      'save-and-restore IS the hijack and must match — this is the exact shape that ' +
        'corrupted the tally, so a pattern that missed it would be decorative',
    );
    // the shapes that must NOT be flagged
    assert.ok(!HIJACK.test('const o = process.stdout.write;'), 'a pure read is not a hijack');
    assert.ok(!HIJACK.test('if (a === b) {}'), '== must not match as an assignment');
  });

  it('runSitemap declares an injectable sink', () => {
    // why: this is a SHAPE check, not a behavioral one, and is labelled as such.
    // Driving the real runSitemap needs the mock harness in scrape-dispatch.test.mjs,
    // where the behavioral half of this pin lives; duplicating that harness here to
    // assert a signature would be the heavier of two bad trades. What this guards is
    // the thing that makes the fix POSSIBLE — if the parameter is renamed away or
    // dropped, the scan above starts failing again on the next observer, and this
    // says so at the seam rather than at the symptom.
    const src = readFileSync(HANDLERS, 'utf8');
    assert.match(
      src,
      // The bind is required, not decorative: `process.stdout.write` extracted and
      // invoked bare throws on Node 25 (`_writableState` of undefined), because the
      // receiver is gone. It shipped once and crashed every successful `pagehaul map`
      // while the suite stayed green — no test called the function without a sink.
      /async function runSitemap\(merged,\s*write\s*=\s*process\.stdout\.write\.bind\(process\.stdout\)\)/,
      'runSitemap must keep its injectable writer parameter, defaulting to a BOUND ' +
        'process.stdout.write — without it, observing its output means hijacking the ' +
        'global again, and with an unbound default the default path throws',
    );
    // Brace-counted, not sliced to the first `\n}`. That slice was the reviewer's
    // LOW: a comment or a nested literal containing a line-start `}` would shrink
    // the scanned region without failing, so the assert could go quiet while the
    // sink stopped being used — a pin that can stop covering its subject is the
    // exact failure this campaign exists to close.
    const body = fnBody(src, 'runSitemap');
    assert.ok(body.length > 400, `runSitemap body looks truncated (${body.length} chars)`);
    assert.doesNotMatch(
      body,
      /process\.stdout\.write\s*\(/,
      'runSitemap still writes to the global directly — the sink is declared but not used',
    );
  });
});
