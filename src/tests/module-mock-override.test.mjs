// SPDX-License-Identifier: MIT
/**
 * Override read-back for tests/helpers/module-mock.mjs.
 *
 * Split into its own file because a module may only be mocked ONCE per test
 * file (`Invalid state: Cannot mock '...'. The module is already mocked`), and
 * module-mock-negative.test.mjs already calls mockLib('ssrf.mjs'). These tests
 * only need the RETURN value of mockLib, which is pure — the mock registration
 * is incidental — so the separation costs nothing.
 *
 * why this is its own pin: returning the pre-override stub map — the earlier
 * draft's `return surface` — hands back the WRONG function for any overridden
 * name. The return-value prose alone does not enforce that.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mockLib } from './helpers/module-mock.mjs';

test('an override is the function the caller gets back', async () => {
  const myStub = async () => 'stubbed';
  const surface = await mockLib('ssrf.mjs', { validateUrl: myStub });

  assert.equal(
    surface.validateUrl,
    myStub,
    'an overridden export must read back as the override, not the default stub',
  );
  assert.equal(
    await surface.validateUrl(),
    'stubbed',
    'the returned surface must be callable and return the override result',
  );
});

test('overrides do not change the surface size', async () => {
  // why: the derived surface comes from the REAL module, so its width is a
  // function of ssrf.mjs's exports, not of how many overrides a caller passes.
  const surface = await mockLib('errors.mjs', { PagehaulError: class {} });
  const real = await import('../lib/errors.mjs');
  const realCount = Object.keys(real).filter((k) => k !== 'default').length;

  assert.equal(
    Object.keys(surface).length,
    realCount,
    'the derived surface must match the real module width exactly',
  );
  assert.equal(
    Object.keys(surface).filter((k) => k === 'default').length,
    0,
    'default must never be part of the derived surface',
  );
});
