// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

// src/tests/regression/<this file> — three levels up is src/, where package.json lives.
const SRC_DIR = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const TESTS_DIR = join(SRC_DIR, 'tests');

// Node's test runner discovers files by NAME. A file handed to it explicitly is
// still dropped when a large list is passed and the name matches none of its
// patterns — silently, with no warning and no error.
const NODE_TEST_NAME_PATTERNS = [
  /\.test\.[cm]?js$/,
  /-test\.[cm]?js$/,
  /_test\.[cm]?js$/,
  /^test\.[cm]js$/,
  /^test-.*\.[cm]?js$/,
];

// The patterns below are node's too. Anything they match is treated as a test
// file by the runner — so a violation can appear on either side of the line.
const NODE_TEST_GLOB_PATTERNS = [
  /(^|\/)test\/.*\.[cm]?js$/,
  /(^|\/)test-[^/]*\.[cm]?js$/,
  /(^|\/)test\.[cm]?js$/,
];

const matchesNode = (name) => {
  if (NODE_TEST_NAME_PATTERNS.some((re) => re.test(name))) return true;
  return NODE_TEST_GLOB_PATTERNS.some((re) => re.test(name));
};

// Reads the globs out of the real npm script rather than hardcoding a list, so
// this pin breaks if someone edits the test command.
const testGlobs = () => {
  const pkg = JSON.parse(readFileSync(join(SRC_DIR, 'package.json'), 'utf8'));
  const script = pkg.scripts?.test;
  assert.ok(script, 'package.json has no "test" script — the pin cannot check anything');
  // `node scripts/test-runner.mjs <globs...>` — the arguments after the runner.
  return script.split(/\s+/).filter((tok) => tok.startsWith('tests/'));
};

describe('every test file is a test file to the runner', () => {
  it('npm test globs the tests tree', () => {
    const globs = testGlobs();
    assert.ok(globs.length > 0, `no tests/ globs found in: ${testGlobs}`);
  });

  // why: 11 files named test_*.mjs — the SSRF fuzz block, the injection suite,
  // the XSS suite, and every numbered issue regression — contributed ZERO tests to
  // `npm test` and did so silently. 252 tests that had never once run. Each ran
  // fine in isolation, so nothing was red; the TAP summary just quietly omitted
  // them, and the published test counts (which docs-drift enforces a band around)
  // were computed from the truncated set. This assertion is the only thing standing
  // between the next test_*.mjs file and the same fate.
  it('no file under tests/ is invisible to the test runner', () => {
    const offenders = [];
    // tests/*.mjs is itself in the npm glob, so the top level counts too — 137
    // files today. Descending one level only would have missed every one of them.
    const scan = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          // helpers/ holds shared fixtures, not test files, and is in no glob.
          if (relative(TESTS_DIR, full) !== 'helpers') scan(full);
          continue;
        }
        if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
        if (basename(entry.name) === 'test-runner.mjs') continue;
        if (!matchesNode(entry.name)) offenders.push(relative(TESTS_DIR, full));
      }
    };
    scan(TESTS_DIR);
    assert.deepEqual(
      offenders,
      [],
      `these files match a tests/ glob but not node's test-file names, so the ` +
        `runner drops them without a warning — rename each to *.test.mjs: ` +
        `${offenders.join(', ')} (cwd: ${resolve(TESTS_DIR)})`,
    );
  });

  it('the pin itself is named so the runner can see it', () => {
    assert.ok(
      matchesNode(basename(fileURLToPath(import.meta.url))),
      'a pin that the runner cannot load is a pin that never fires',
    );
  });
});
