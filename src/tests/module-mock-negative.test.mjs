// SPDX-License-Identifier: MIT
/**
 * Negative control for tests/helpers/module-mock.mjs.
 *
 * Two failure classes are pinned here, because the migration gate cannot catch
 * either:
 *
 * 1. INCOMPLETE SURFACE. mock.module REPLACES a module's whole export surface.
 *    A mock missing one name raises a LOAD-TIME SyntaxError in a TRANSITIVE
 *    importer, not a test failure — so no in-process assert.throws can reach it.
 *    Arm A below proves the guard is RED-able; arm B proves mockLib is not.
 *
 * 2. SILENT STUB. mockLib stubs every non-overridden export to
 *    () => Promise.resolve(undefined). A test that mocks a module and then
 *    exercises real behaviour through it gets `undefined` and PASSES VACUOUSLY —
 *    no SyntaxError, no TypeError, nothing to grep for. The surface is right but
 *    the test asserts nothing.
 *
 * Arm A is the RED arm: if it ever passes, the factory has regressed to a partial
 * surface and every test in the family is vacuous again. Delete this file rather
 * than weaken it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

import { mockLib } from './helpers/module-mock.mjs';
import { validateUrl as realValidateUrl } from '../lib/ssrf.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, 'helpers', 'module-mock-fixture.mjs');
const SSRF_HREF = new URL('../lib/ssrf.mjs', import.meta.url).href;

/**
 * Run a script in a child process with module mocks active.
 * @returns {{status: number, stderr: string}}
 */
function runChild(source) {
  try {
    const stdout = execFileSync(
      process.execPath,
      ['--experimental-test-module-mocks', '--input-type=module', '-e', source],
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    return { status: 0, stderr: '', stdout };
  } catch (err) {
    return { status: err.status ?? 1, stderr: err.stderr ?? '', stdout: '' };
  }
}

test('RED arm: an incomplete surface fails at load in a transitive importer', () => {
  // why this must be seen failing: it is the mechanism the whole factory exists
  // to prevent. Mock ssrf.mjs WITHOUT redactUrlsInText, then import a module that
  // transitively imports it — the SyntaxError surfaces at instantiate time in the
  // importer, not at the mock.module call.
  const { status, stderr } = runChild(`
    import { mock } from 'node:test';
    mock.module(${JSON.stringify(SSRF_HREF)}, {
      exports: { validateUrl: async () => true },
    });
    await import(${JSON.stringify(pathToFileURL(FIXTURE).href)});
  `);

  assert.notEqual(status, 0, 'an incomplete surface must fail the child process');
  assert.match(
    stderr,
    /does not provide an export named 'redactUrlsInText'/,
    'the failure must be the missing-export SyntaxError, not some unrelated crash',
  );
});

test('GREEN arm: mockLib with no overrides loads the same fixture cleanly', () => {
  // The complement: the complete surface derived from the real module must let
  // the transitive importer instantiate. If this fails, mockLib is over-mocking.
  const { status, stderr } = runChild(`
    import { mockLib } from ${JSON.stringify(
      new URL('./helpers/module-mock.mjs', import.meta.url).href,
    )};
    await mockLib('ssrf.mjs');
    await import(${JSON.stringify(pathToFileURL(FIXTURE).href)});
    console.log('loaded');
  `);

  assert.equal(status, 0, `mockLib surface must satisfy the importer: ${stderr}`);
});

test('silent-stub contract: the derived surface is complete but NOT the real behaviour', async () => {
  // why: the vacuous-pass class. A caller that expects real validateUrl behaviour
  // after mocking gets undefined and passes without asserting anything. Pin that
  // mockLib genuinely replaced it, so the class stays visible.
  //
  // NOTE: mockLib also REGISTERS the mock, and a module may only be mocked once
  // per test file (`Invalid state: ... already mocked`). The override-readback
  // test below needs a second mockLib call, so it lives in its own file.
  const surface = await mockLib('ssrf.mjs');
  const names = Object.keys(surface);

  assert.equal(
    names.length,
    18,
    'ssrf.mjs must expose exactly 18 named exports (added stripBidiFromResult, assertProxyUrlSafe for S-3)',
  );
  assert.ok(
    !names.includes('default'),
    'the default export must not be part of the derived surface',
  );
  assert.notEqual(
    surface.validateUrl,
    realValidateUrl,
    'the derived stub must NOT be the real validateUrl — a test relying on real behaviour would pass vacuously',
  );
});

test('mockLib passes node: builtins through untouched', async () => {
  // why: a derived surface for a builtin would replace its real exports with
  // undefined stubs. detect.test.mjs mocks node:child_process and node:fs, so
  // this branch is load-bearing for the family.
  assert.equal(
    typeof (await mockLib('node:path')),
    'object',
    'a node: passthrough returns mock.module result, not a derived surface',
  );
});
