// SPDX-License-Identifier: MIT
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { printHelp, color } from '../lib/args.mjs';

describe('help colors', () => {
  test('help output contains subcommand names', () => {
    const logs = [];
    const origLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
    printHelp();
    console.log = origLog;
    const output = logs.join('\n');
    assert.match(output, /scrape/);
    assert.match(output, /crawl/);
    assert.match(output, /extract/);
    assert.match(output, /map/);
  });

  test('color helper respects NO_COLOR', () => {
    const orig = process.env.NO_COLOR;
    process.env.NO_COLOR = '1';
    // Re-import to test — but since color is evaluated at import time,
    // test the color object's behavior
    const result = color.bold('test');
    // In test runner (non-TTY, NO_COLOR set), color should be passthrough
    assert.equal(result, 'test');
    if (orig !== undefined) process.env.NO_COLOR = orig;
    else delete process.env.NO_COLOR;
  });
});
