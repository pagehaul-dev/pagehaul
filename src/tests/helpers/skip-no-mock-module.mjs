// SPDX-License-Identifier: MIT
import { mock } from 'node:test';

// Guard for mock.module() — only available with --experimental-test-module-mocks (Node 24.17+).
// On Node 20-24.16, mock.module is undefined → tests that depend on it are skipped.
export const hasMockModule = typeof mock.module === 'function';

// Set by scripts/test-runner.mjs on the child it spawns. It names the SANCTIONED
// entry point, not a capability: the flag may still be absent underneath (old Node),
// and this file must not turn that supported configuration into a failure.
export const RUNNER_ENV = 'PAGEHAUL_TEST_RUNNER';

// why: a bare `node --test <file>` on a new-enough Node reports a confident green
// for a file that asserted nothing. Measured across the 30 mock-gated files: 337
// tests registered bare against 403 through the runner — 66 silently absent, exit
// code 0 — and SIX files register zero tests and still exit 0, printing a summary
// with no test names under it. A note is not enough here: cf0b4ff already added one
// for the flag-absent case and the filed analysis judged it insufficient for the
// wrong-entry-point case, which is the more likely way anyone verifies a single
// file. So this fails rather than annotates.
//
// why gated on the marker and not on `hasMockModule`: Node 20-24.16 has no
// mock.module at all, and that is a SUPPORTED configuration (see the comment above).
// The runner already prints its own note for it. Failing there would break every
// sanctioned run on an older Node to fix a problem that only exists off the runner.
//
// why the product cannot be affected: this file lives in tests/helpers/ and is
// imported by test files only. Nothing in lib/, serve.mjs, or scrape.mjs reaches it.
if (!hasMockModule && !process.env[RUNNER_ENV]) {
  process.stderr.write(
    `mock.module is unavailable and this run did not go through scripts/test-runner.mjs — ` +
      `test bodies that depend on it would report as passing without asserting anything.\n` +
      `Use \`npm test\`, or \`node scripts/test-runner.mjs <file>\` for a single file.\n`,
  );
  process.exit(1);
}
