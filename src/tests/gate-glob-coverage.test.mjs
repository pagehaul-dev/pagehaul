// SPDX-License-Identifier: MIT
// Every directory under tests/ that holds test files must appear in the `test`
// and `coverage` npm scripts — the two that the PUBLISH path runs.
//
// why: the failure is silent. A glob that misses a directory does not fail,
// it just quietly stops running that directory's tests. That is how
// tests/compat/ (5 files, 67 assertions over the MCP tool names, error-code
// strings, CLI flag surface, CORS headers and documented JSON keys) went
// unrun by `npm test` — and therefore by `prepublishOnly` and by the
// release publish job — while CI's `test:ci` kept covering it via `find`, so
// the two gates disagreed and the publish gate was the weaker one.
//
// The expectation is DERIVED from the filesystem, never a hardcoded list, so a
// directory added tomorrow is covered by the same rule with no edit here.
// The `test:ci` / `test:fast` scripts are deliberately excluded: they are
// documented subsets (`test:ci` drops e2e, `test:fast` drops
// integration/regression/adversarial) and a partial gate is their purpose.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../', import.meta.url));
const TESTS = `${SRC}tests`;
const scripts = JSON.parse(readFileSync(`${SRC}package.json`, 'utf8')).scripts;

// Directories directly under tests/ that contain at least one *.test.mjs.
const testDirs = readdirSync(TESTS, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => readdirSync(`${TESTS}/${name}`).some((f) => f.endsWith('.test.mjs')))
  .sort();

describe('GATE-1: the publish-gate globs cover every test directory', () => {
  it('the census is non-empty (guards the silent-skip class)', () => {
    assert.ok(
      testDirs.length >= 9,
      `expected >=9 test directories under tests/, found ${testDirs.length}: ${testDirs.join(', ')}`,
    );
  });

  for (const script of ['test', 'coverage']) {
    it(`npm run ${script} covers every test directory`, () => {
      const cmd = scripts[script];
      assert.ok(cmd, `package.json has no "${script}" script`);
      const missing = testDirs.filter((dir) => !cmd.includes(`tests/${dir}/`));
      assert.deepEqual(
        missing,
        [],
        `npm run ${script} does not reference: ${missing.join(', ')}. Those tests ` +
          `would not run at publish time — prepublishOnly and the release job both ` +
          `invoke "${script}". Add the glob, or record why this directory is exempt.`,
      );
    });
  }

  it('census actually finds the directory this pin exists for (control arm)', () => {
    // If testDirs were computed wrongly — empty, or from the wrong root — every
    // assertion above would pass for the wrong reason. tests/compat/ is the
    // known regression; its presence here is what gives the census its meaning.
    assert.ok(testDirs.includes('compat'), 'census must include tests/compat/');
    assert.ok(
      scripts.test.includes('tests/compat/'),
      'npm test must reference tests/compat/ — this is the exact regression',
    );
  });
});
