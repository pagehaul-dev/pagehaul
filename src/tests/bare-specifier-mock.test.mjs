// SPDX-License-Identifier: MIT
// T46 class 5 — recurrence guard for the empty-surface bare-specifier mock.
//
// WHY THIS IS A PIN AND NOT A NOTE. mock.module REPLACES a module's whole export
// surface. For a bare npm package (e.g. 'impit') there is no src/lib file for
// mockLib to derive a surface from, so such a mock MUST be hand-written — but
// its OPTION KEY cannot be. On Node 25.0.0 the `exports` key registers a mock
// that resolves to an EMPTY surface: the mock is accepted, looks installed,
// and exports nothing. The failure lands at a TRANSITIVE importer
// (`import { Impit } from 'impit'` in lib/fetch.mjs:9) as a module-load
// SyntaxError, so the test file dies before ANY assertion runs and reports
// `tests 1 / pass 0 / fail 1` — a shape that reads as "the suite failed" but
// whose 10+ real assertions never executed.
//
// This is the SAME hazard mockLib already defends against with MOCK_NOT_APPLIED
// and its exports/namedExports probe. proxy-fallback.test.mjs was the one file
// that hand-mocked a bare specifier while bypassing that probe; mockExternal()
// in tests/helpers/module-mock.mjs now routes bare-specifier mocks through the
// same probe, and this pin stops a new one from hand-rolling the `exports` key.
//
// WHY A SOURCE SCAN AND NOT A RUNTIME MOCK. A runtime mock proves one specifier
// resolves non-empty; it cannot see the NEXT file someone writes. The failure is
// silent until an unrelated module loads, so it must be caught statically. This
// reads CALL SITES only (specifier + the literal `exports` key), never a mock
// body — mock bodies use spread, computed keys, and helper indirection that a
// regex would misread.
//
// MUTATION-PROVEN (plant the bug, confirm RED):
//   Append `mock.module('impit', { exports: { Impit: class {} } })` to any test
//   file → this pin reports the file and goes RED.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
// Reuse the shared, battle-tested comment stripper (extracted from the parity
// pin, which documents why it must NOT be imported from that test file —
// importing a test file runs its tests). A hand-rolled one would re-introduce
// the exact false-positive class this campaign exists to kill: the doc comments
// in this very file, and in proxy-fallback.test.mjs, NAME the forbidden
// `mock.module('impit', { exports })` shape, so a scan that reads comments finds
// its own documentation and goes RED forever.
import { stripNonCalls } from './helpers/strip-non-calls.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SRC = fileURLToPath(new URL('..', import.meta.url));
const TESTS = join(HERE);

/** Files that are not test sources and must not be scanned as such. */
const SKIP = new Set([join('helpers', 'module-mock.mjs')]);

/**
 * Enumerate hand-written `mock.module(bareSpecifier, { exports: ... })` sites.
 *
 * A "bare specifier" is one that is neither a `node:` builtin nor a relative
 * path — i.e. a real package name. For those, the only correct construction is
 * `mockExternal(name, surface)`, which probes the runtime key. A literal
 * `exports` key beside a bare specifier is the exact shape that ships empty.
 *
 * @returns {Array<{file: string, snippet: string}>}
 */
function findBareExportsMocks() {
  const files = [];
  (function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.mjs')) files.push(path);
    }
  })(TESTS);

  const hits = [];
  for (const path of files.sort()) {
    const rel = relative(SRC, path);
    if (SKIP.has(rel)) continue;
    const code = stripNonCalls(readFileSync(path, 'utf8'));
    // Each mock.module( call site: a window from the call to its options object.
    for (const m of code.matchAll(/mock\s*\.\s*module\s*\(\s*['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (spec.startsWith('node:') || spec.startsWith('.') || spec.startsWith('/')) continue;
      // Look at the options object that follows the specifier.
      const after = code.slice(m.index + m[0].length, m.index + m[0].length + 60);
      if (/\bexports\s*:/.test(after)) {
        hits.push({ file: rel, snippet: spec });
      }
    }
  }
  return hits;
}

const BARE_EXPORTS = findBareExportsMocks();

describe('T46 class 5 — no bare-specifier mock ships an empty surface on Node 25', () => {
  it('no test hand-writes mock.module(barePkg, { exports }) — the shape that resolves empty', () => {
    // why: a bare package has no derived surface, so its mock must be
    // hand-written — but the OPTION KEY must come from mockExternal's runtime
    // probe. `exports` resolves to an EMPTY surface on Node 25.0.0: the mock
    // registers, imports it, and the transitive importer throws a module-load
    // SyntaxError before any assertion runs. Use mockExternal() instead.
    assert.deepEqual(
      BARE_EXPORTS,
      [],
      'these files hand-write a bare-package mock with the unprobed `exports` key:\n' +
        BARE_EXPORTS.map((h) => `  ${h.file}  (${h.snippet})`).join('\n') +
        '\n  On Node 25 that mock resolves to an EMPTY surface and the file dies at\n' +
        '  load. Migrate it to mockExternal(name, surface) from\n' +
        '  ./helpers/module-mock.mjs, which probes exports-vs-namedExports.',
    );
  });

  it('the scan sees a known-good mockExternal call (not vacuous)', () => {
    // why: a source scan that matches nothing proves nothing. The census must be
    // able to SEE a hand-written mock when one exists. The synthetic shape below
    // is a TEMPLATE LITERAL, which stripNonCalls empties, so this file does not
    // flag itself in test 1 above; the detection is proved here on the raw text
    // instead, where the stripper is deliberately not applied.
    const synthetic = `mock.module('some-bare-pkg', { exports: { Thing: class {} } });`;
    const m = synthetic.match(/mock\s*\.\s*module\s*\(\s*['"]([^'"]+)['"]/);
    assert.ok(m, 'the specifier regex must match a bare-package mock call');
    assert.equal(m[1], 'some-bare-pkg');
    const after = synthetic.slice(m.index + m[0].length, m.index + m[0].length + 60);
    assert.ok(
      /\bexports\s*:/.test(after),
      'the exports-key detection must fire on a known bad shape',
    );
  });
});
