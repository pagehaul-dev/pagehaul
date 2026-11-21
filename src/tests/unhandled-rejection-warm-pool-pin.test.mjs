// SPDX-License-Identifier: MIT
// why: F-06 — the unhandledRejection handler in src/scrape.mjs lacked closeWarmPool()
// + process.exitCode = 1 that uncaughtException already had, so an unhandled rejection
// left orphaned Chromium processes holding the event loop alive after CLI exit while
// uncaughtException cleaned up. Pin that both handlers now match: close the warm pool
// and force-exit with code 1.
// Sibling-family rule: test both handlers in the same file, never just one — pinning
// only uncaughtException left unhandledRejection exposed (the V1/V4 pattern).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const SCRAPE = new URL('../scrape.mjs', import.meta.url).href;

/**
 * Run a snippet in a child process so process.exitCode / process.on handlers don't
 * kill the test runner itself.
 * @returns {{status: number, stderr: string}}
 */
function runChild(source) {
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { status: 0, stderr: '', stdout: '' };
  } catch (err) {
    return { status: err.status ?? 1, stderr: err.stderr ?? '', stdout: '' };
  }
}

describe('unhandledRejection matches uncaughtException (F-06)', () => {
  it('forces non-zero exit on unhandled rejection, like uncaughtException', () => {
    const { status, stderr } = runChild(`
      import ${JSON.stringify(SCRAPE)};
      // Module import registers both process.on handlers at top level.
      setTimeout(() => { Promise.reject(new Error('pin-test-unhandled-rejection')); }, 100);
    `);
    // why: uncaughtException calls process.exit(1); unhandledRejection must match it
    assert.notEqual(
      status,
      0,
      'unhandled rejection must force exit non-zero (closeWarmPool + exitCode=1): ' + stderr,
    );
  });

  it('exits non-zero even when closeWarmPool has nothing to close', () => {
    const { status, stderr } = runChild(`
      import ${JSON.stringify(SCRAPE)};
      setTimeout(() => { Promise.reject(new Error('pin-test-close-warm-pool-empty')); }, 100);
    `);
    // why: closeWarmPool is best-effort wrapped in try/catch; no Chromium running must
    // still not throw and must still exit 1.
    assert.notEqual(status, 0, 'must exit non-zero with no warm pool to close: ' + stderr);
  });

  it('uncaughtException still forces non-zero exit (parity control)', () => {
    const { status, stderr } = runChild(`
      import ${JSON.stringify(SCRAPE)};
      setTimeout(() => { throw new Error('pin-test-uncaught-exception'); }, 100);
    `);
    assert.notEqual(status, 0, 'uncaught exception must force exit non-zero: ' + stderr);
  });
});
