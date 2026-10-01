// SPDX-License-Identifier: MIT
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runDoctor } from '../lib/doctor.mjs';

describe('pagehaul doctor', () => {
  test('runDoctor is a function', () => {
    assert.equal(typeof runDoctor, 'function');
  });

  test('doctor output contains all check labels', async () => {
    const logs = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...args) => logs.push(args.join(' '));
    console.error = (...args) => logs.push(args.join(' '));
    try {
      await runDoctor();
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
    const output = logs.join('\n');
    assert.match(output, /Node\.js/);
    assert.match(output, /Config/);
    assert.match(output, /Browser/);
    assert.match(output, /Network/);
    assert.match(output, /RAM/);
    assert.match(output, /SSRF/);
  });

  // DELETED (Task 29G): `test('doctor exits 0 on healthy system', …)` patched
  // process.exit, ran runDoctor, then asserted `exitCode <= 1`. On a healthy
  // system runDoctor never calls process.exit, so exitCode stayed at its
  // initial 0 and the assertion passed trivially — it asserted nothing while
  // its name claimed to cover exit-code behaviour. The real coverage is
  // end-to-end in admin-dispatch-malformed-config.test.mjs, which can force a
  // check to FAIL (a malformed config) and assert the process exit code.
});
