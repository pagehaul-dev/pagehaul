// SPDX-License-Identifier: MIT
// Family pin: chromium paths always pass executablePath (detected light binary); firefox paths
// delegate to _firefoxLaunchOptions, which only sets executablePath for patchright-managed
// Firefox (under ms-playwright) — stock system Firefox is intentionally NOT passed, since it
// lacks Playwright's juggler patches and would hang on -juggler-pipe until timeout.
//
// Mock-free by design: mock.module CANNOT intercept `require('patchright-core')` — browser-launch
// uses createRequire (CJS), not an ESM import. So this asserts the source contract directly,
// same shape as browser-scratch-lifetime.test.mjs (loop the family, slice each closure body).
// Mutation-proven: removing executablePath from chromium closures, or the _isManagedFirefoxPath
// guard from _firefoxLaunchOptions, turns those cases RED.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(join(__dirname, '..', 'lib', 'browser-launch.mjs'), 'utf8');

// Slice a closure body: from the `X.launch(...)` call to its closing `});`.
// The options object is flat (no nested `})`), so the first `});` after the anchor is the close.
function _closureBody(anchor) {
  const i = SRC.indexOf(anchor);
  assert.ok(i > -1, `anchor not found in browser-launch.mjs — pin needs updating: ${anchor}`);
  const end = SRC.indexOf('});', i);
  assert.ok(end > -1, `no closing "});" after anchor — pin needs updating: ${anchor}`);
  return SRC.slice(i, end);
}

// Chromium always passes executablePath so the detected (light) binary is used.
const CHROMIUM_METHODS = [
  { name: 'chromium.launch', anchor: 'return chromium.launch({' },
  {
    name: 'chromium.launchPersistentContext',
    anchor: 'chromium.launchPersistentContext(userDataDir, {',
  },
];

// Firefox delegates executablePath to _firefoxLaunchOptions, which conditionally sets it only
// for patchright-managed Firefox binaries.
const FIREFOX_METHODS = [
  { name: 'firefox.launch', anchor: 'return firefox.launch(' },
  {
    name: 'firefox.launchPersistentContext',
    anchor: 'return firefox.launchPersistentContext(',
  },
];

describe('browser-launch executablePath parity (family loop)', () => {
  for (const method of CHROMIUM_METHODS) {
    it(`${method.name} passes executablePath so the detected binary is used`, () => {
      const body = _closureBody(method.anchor);
      assert.ok(
        body.includes('executablePath:'),
        `${method.name} is missing "executablePath:" — it would fall back to patchright-core's ` +
          `default binary (full chromium) instead of the detected headless-shell.`,
      );
    });
  }

  for (const method of FIREFOX_METHODS) {
    it(`${method.name} delegates to _firefoxLaunchOptions`, () => {
      const i = SRC.indexOf(method.anchor);
      assert.ok(
        i > -1,
        `anchor not found in browser-launch.mjs — pin needs updating: ${method.anchor}`,
      );
      // body runs to the end of the statement (`);`)
      const end = SRC.indexOf(');', i);
      assert.ok(end > -1, `no closing ");" after anchor — pin needs updating: ${method.anchor}`);
      const body = SRC.slice(i, end);
      assert.ok(
        body.includes('_firefoxLaunchOptions'),
        `${method.name} must delegate to _firefoxLaunchOptions for conditional executablePath`,
      );
    });
  }

  it('_firefoxLaunchOptions sets executablePath only for managed Firefox', () => {
    const i = SRC.indexOf('function _firefoxLaunchOptions');
    assert.ok(i > -1, '_firefoxLaunchOptions not found — pin needs updating');
    const end = SRC.indexOf('}', SRC.indexOf('return opts', i));
    assert.ok(end > -1, 'no closing brace for _firefoxLaunchOptions — pin needs updating');
    const body = SRC.slice(i, end + 1);
    assert.ok(
      body.includes('_isManagedFirefoxPath'),
      '_firefoxLaunchOptions missing _isManagedFirefoxPath guard — system Firefox would hang',
    );
    assert.ok(
      body.includes('opts.executablePath = executablePath'),
      '_firefoxLaunchOptions missing executablePath assignment',
    );
  });
});
