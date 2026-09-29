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

import { mockLib, lastSurface } from './helpers/module-mock.mjs';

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
  //
  // The real width is read from mockRecords, NOT from `import('../lib/errors.mjs')`.
  // That import used to sit here, and it returned ZERO keys: mockLib keys its
  // registration on the resolved href, so every later import of that href in the
  // process resolves to the MOCK. The test was measuring errors.mjs through the
  // thing it had just replaced, and only passed because it asserted against a
  // count of 0 that was itself the bug. mockRecords is immune — the factory
  // reads the real keys BEFORE registering, so that value cannot be shadowed.
  const surface = await mockLib('errors.mjs', { PagehaulError: class {} });
  const record = lastSurface;

  assert.equal(
    record.file,
    'src/lib/errors.mjs',
    'lastSurface must describe the module just mocked',
  );
  assert.equal(
    Object.keys(surface).length,
    record.real.length,
    'the derived surface must match the real module width exactly',
  );
  assert.equal(
    Object.keys(surface).filter((k) => k === 'default').length,
    0,
    'default must never be part of the derived surface',
  );
});

test('a post-mock import of the same href does not shadow the recorded real width', async () => {
  // why: measured, not assumed. `mockLib` keys its registration on the resolved
  // href, so it is reasonable to fear that a later `import()` of that href returns
  // the mock and makes every width comparison read 0. On both 24.17.0 and 25.0.0
  // it does NOT: the post-mock import yields the real module's full width
  // (errors.mjs 37, ssrf.mjs 14).
  //
  // The plan recorded "AFTER mockLib: keys = 0" here. That measurement was real,
  // and it was ALSO a symptom of the Node 25 `exports:` key bug — re-running the
  // pre-T37 factory on 25.0.0 reproduces 0 keys, the current one gives 37. T37
  // fixed the cause; this pin keeps the fix honest, so a regression to a
  // zero-export mock is caught here by name instead of surfacing later as an
  // inexplicable width mismatch in some unrelated suite.
  //
  // No mockLib call — errors.mjs is already mocked by the test above, and a module
  // may be mocked only ONCE per process (ERR_INVALID_STATE).
  const afterMock = await import('../lib/errors.mjs');

  assert.equal(
    Object.keys(afterMock).length,
    lastSurface.real.length,
    'a post-mock import must still resolve the real width; 0 here means the mock registered empty',
  );
  assert.ok(
    lastSurface.real.length > 0,
    'the recorded real width is non-zero — errors.mjs is read before registration, so it is not shadowed',
  );
});
