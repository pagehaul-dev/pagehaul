// SPDX-License-Identifier: MIT
// ─── `browser-install` must resolve patchright-core's CLI ─────────────────────
// Regression: `handleBrowserInstall` located the CLI with
// `require.resolve('patchright-core/cli.js')`. patchright-core@1.61.1 dropped
// './cli.js' from its `exports` map, so that throws ERR_PACKAGE_PATH_NOT_EXPORTED
// even though cli.js is on disk and is the package's own `bin`. A bare `catch {}`
// then printed "patchright-core not found. Install it first" — false. The user HAD
// it installed. `pagehaul browser-install` exited 1 for 100% of installs.
//
// why resolve via `bin` and not a hardcoded path: `./package.json` is still exported,
// and the `bin` field is precisely what npm links into node_modules/.bin. Reading it
// is version-independent — it survives the next exports reshuffle, which is what
// broke this in the first place.
//
// These assertions run against the REAL installed patchright-core, not a fixture.
// The defect was "the installed package's exports map disagrees with our resolver";
// a stubbed package.json would assert nothing about that.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { _resolvePatchrightCli } from '../lib/admin-commands.mjs';

const require_ = createRequire(import.meta.url);

/**
 * A `createRequire`-shaped stub over an in-memory package layout. Carries both
 * `resolve` and the callable form because the real require has both, and a stub
 * missing either one tests the stub instead of the resolver.
 * @param {object|null} bin - value of the `bin` field, or null to simulate absence
 * @returns {Function} a require stub exposing resolve/require
 */
function stubRequire(bin) {
  const req = (specifier) => {
    if (specifier !== 'patchright-core/package.json') throw new Error(`unexpected: ${specifier}`);
    return bin === null ? {} : { bin };
  };
  req.resolve = () => '/fake/node_modules/patchright-core/package.json';
  return req;
}

describe('T7 — browser-install resolves the patchright-core CLI', () => {
  it('resolves the real installed package to a file that exists', () => {
    const cliPath = _resolvePatchrightCli(require_);
    assert.ok(
      cliPath.endsWith('patchright-core/cli.js'),
      `resolved to an unexpected path: ${cliPath}`,
    );
    assert.ok(fs.existsSync(cliPath), `resolved path does not exist on disk: ${cliPath}`);
  });

  it('does not depend on the subpath being exported', () => {
    // why assert the premise rather than trust it: if a future patchright-core
    // re-exports './cli.js', this test still passes but proves nothing about the
    // regression. Pinning the premise keeps the pin honest about what it covers.
    const exportsMap = require_('patchright-core/package.json').exports ?? {};
    assert.ok(
      !('./cli.js' in exportsMap),
      'patchright-core now exports ./cli.js — the premise of this pin has changed; ' +
        're-verify whether _resolvePatchrightCli is still the right mechanism',
    );
  });

  // why loop the shapes: `bin` is a string for single-entry packages and a name->path
  // map for multi-entry ones. A resolver that only handles one shape passes a
  // single-case pin and breaks on the other.
  const SHAPES = [
    { name: 'string bin (single entry)', bin: 'cli.js', expect: 'patchright-core/cli.js' },
    {
      name: 'map bin (multi entry)',
      bin: { 'patchright-core': 'cli.js', other: 'other.js' },
      expect: 'patchright-core/cli.js',
    },
  ];
  for (const { name, bin, expect } of SHAPES) {
    it(`resolves a ${name}`, () => {
      const cliPath = _resolvePatchrightCli(stubRequire(bin));
      assert.ok(cliPath.endsWith(expect), `got ${cliPath}, expected it to end with ${expect}`);
    });
  }

  it('reports a missing package distinctly from an unresolvable one', () => {
    // why: the handler branches on MODULE_NOT_FOUND to decide whether to tell the
    // user to install. If this stopped throwing MODULE_NOT_FOUND, every user with a
    // broken install would be told to `npm install patchright-core` — the original bug.
    const missing = stubRequire(null);
    missing.resolve = () => {
      const e = new Error("Cannot find module 'patchright-core/package.json'");
      e.code = 'MODULE_NOT_FOUND';
      throw e;
    };
    assert.throws(
      () => _resolvePatchrightCli(missing),
      (err) => err.code === 'MODULE_NOT_FOUND',
    );
  });

  it('rejects a package that declares no matching bin entry', () => {
    assert.throws(
      () => _resolvePatchrightCli(stubRequire({ 'some-other-tool': 'x.js' })),
      (err) => err.code === 'ERR_NO_BIN_ENTRY',
    );
  });
});
