// SPDX-License-Identifier: MIT
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runDoctor, satisfiesEngineRange } from '../lib/doctor.mjs';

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

describe('doctor Node engine range', () => {
  // engines.node: '>=24.24.0 <25 || >=26.0.0' — EOL 25.x rejected, <24.24.0
  // rejected, all prereleases excluded, +build metadata ignored (SemVer 2.0.0
  // §10), leading zeros / wrong segment count / whitespace rejected outright.
  const TRUE_CASES = [
    'v24.24.0',
    '24.24.0',
    'v24.24.0+build.123',
    'v24.25.0',
    'v26.0.0',
    'v26.0.0+build.1',
  ];

  const FALSE_CASES = [
    'v24.23.9',
    'v24.24.0-rc.1',
    'v24.24.1-beta.2',
    'v24.25.0-alpha.1',
    'v25.0.0',
    'v25.0.0-alpha.1',
    'v25.0.0+build.1',
    'v25.1.0-alpha.1',
    'v26.0.0-alpha.1',
    'v26.1.0-alpha.1',
  ];

  const MALFORMED_CASES = [
    '',
    '   ',
    'v',
    'v24.24',
    'v24.24.',
    'v24.24.x',
    'v24.24.0.1',
    'v024.24.0',
    'v24.0x18.0',
    'v24.24.1e2',
    'v24.24.0 ',
    ' v24.24.0',
    'v24.24.-1',
    'v24.24.Infinity',
    null,
    undefined,
  ];

  for (const version of TRUE_CASES) {
    test(`satisfiesEngineRange(${JSON.stringify(version)}) === true`, () => {
      assert.strictEqual(satisfiesEngineRange(version), true, version);
    });
  }

  for (const version of FALSE_CASES) {
    test(`satisfiesEngineRange(${JSON.stringify(version)}) === false`, () => {
      assert.strictEqual(satisfiesEngineRange(version), false, version);
    });
  }

  for (const version of MALFORMED_CASES) {
    test(`satisfiesEngineRange(${JSON.stringify(version)}) === false (malformed)`, () => {
      assert.strictEqual(satisfiesEngineRange(version), false, JSON.stringify(version));
    });
  }
});
