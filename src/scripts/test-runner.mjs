#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Version-conditional test runner: adds --experimental-test-module-mocks on Node >= 24.17
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readdirSync } from 'node:fs';

const [major, minor] = process.versions.node.split('.').map(Number);
const hasMockModuleFlag = major > 24 || (major === 24 && minor >= 17);

const args = process.argv.slice(2);
if (args.length === 0) {
  // Node-side discovery: cmd.exe on windows-latest does not expand
  // $(...) shell substitutions, so `npm run test:ci` cannot shell out
  // to `find`. Walk tests/ directly, excluding e2e (integration-only).
  args.push(
    ...readdirSync('tests', { recursive: true })
      .filter((f) => f.endsWith('.test.mjs'))
      .filter((f) => !f.split('/').includes('e2e'))
      .filter((f) => f !== 'e2e-smoke.test.mjs')
      .map((f) => join('tests', f)) // readdirSync drops the root dir — restore it
      .sort(),
  );
}
const nodeArgs = [
  '--max-old-space-size=4096',
  '--experimental-test-coverage',
  '--test',
  '--test-force-exit',
];
if (hasMockModuleFlag) {
  nodeArgs.splice(0, 0, '--experimental-test-module-mocks');
}

// why: names THIS as the sanctioned entry point for tests/helpers/skip-no-mock-module.mjs,
// which hard-fails a mock-gated file that reached it by any other route. It must be set
// unconditionally, not only when the flag was added: on Node 20-24.16 mock.module is
// absent underneath too, and that configuration is supported — the note below covers it.
// Dropping it would turn every old-Node run into a hard failure.
const childEnv = { ...process.env, PAGEHAUL_TEST_RUNNER: '1' };

// The child's exit code is carried out of the try rather than exiting inside the
// catch: a `process.exit()` in the catch would terminate before the note below
// runs, so a FAILING run would print nothing — exactly the run whose green needs
// qualifying most.
let status = 0;
try {
  execFileSync('node', [...nodeArgs, ...args], { stdio: 'inherit', env: childEnv });
} catch (e) {
  status = e.status ?? 1;
}

// Unconditional whenever the gate is closed — the point is that a false-green run
// is VISIBLE, not that it is counted. No number is printed, and none can be: the
// count lives only inside the child, which communicates nothing back through
// execFileSync({ stdio: 'inherit' }). Printing an interpolated 0 here would read
// as "nothing was gated out" — the exact false negative this note removes.
if (!hasMockModuleFlag) {
  process.stderr.write(
    `note: mock.module is UNAVAILABLE on Node ${process.versions.node} — ` +
      `test bodies that depend on it are gated out and report as passing ` +
      `without asserting anything.\n`,
  );
}

process.exit(status);
