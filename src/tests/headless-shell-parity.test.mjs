// SPDX-License-Identifier: MIT
// Family pin: every browser launch path must honor the DETECTED binary via `executablePath`.
// why: non-session launch() passed executablePath (the light headless-shell when detected), but
// the chromium launchPersistentContext() closure omitted it — so `--session` mode fell back to
// patchright-core's default (full chromium, ~2-3x RAM) while every other path used the shell.
// Firefox's persistent context already passed executablePath, so chromium was the drift sibling.
// Pinning the one reported closure would leave launch()/firefox siblings silently re-breaking, so
// the family is looped below.
//
// Mock-free by design: mock.module CANNOT intercept `require('patchright-core')` — browser-launch
// uses createRequire (CJS), not an ESM import. So this asserts the source contract directly, the
// same shape as browser-scratch-lifetime.test.mjs (loop the family, slice each closure body).
// Mutation-proven: removing the executablePath line from any closure turns that case RED.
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

// Every launch path. Each MUST resolve executablePath so the detected (light) binary is used.
const LAUNCH_METHODS = [
  { name: 'chromium.launch', anchor: 'return chromium.launch({' },
  {
    name: 'chromium.launchPersistentContext',
    anchor: 'chromium.launchPersistentContext(userDataDir, {',
  },
  { name: 'firefox.launch', anchor: 'return firefox.launch({' },
  {
    name: 'firefox.launchPersistentContext',
    anchor: 'firefox.launchPersistentContext(userDataDir, {',
  },
];

describe('browser-launch executablePath parity (family loop)', () => {
  for (const method of LAUNCH_METHODS) {
    it(`${method.name} passes executablePath so the detected binary is used`, () => {
      const body = _closureBody(method.anchor);
      assert.ok(
        body.includes('executablePath:'),
        `${method.name} is missing "executablePath:" — it would fall back to patchright-core's ` +
          `default binary (full chromium) instead of the detected headless-shell.`,
      );
    });
  }
});
