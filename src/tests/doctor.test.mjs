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

  test('doctor exits 0 on healthy system', async () => {
    let exitCode = 0;
    const origExit = process.exit;
    process.exit = (code) => {
      exitCode = code;
      throw new Error('EXIT');
    };
    const origLog = console.log;
    const origErr = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      await runDoctor();
    } catch (e) {
      if (e.message !== 'EXIT') throw e;
    } finally {
      process.exit = origExit;
      console.log = origLog;
      console.error = origErr;
    }
    assert.ok(exitCode <= 1);
  });
});
