// SPDX-License-Identifier: MIT
import { mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';

const execFileP = promisify(execFile);

// Anchor resolution to a FIXED directory, not import.meta.url — deliberate.
// import.meta.url is THIS file's URL (src/tests/helpers/), so a caller's own
// '../lib/ssrf.mjs' would resolve to src/tests/lib/ssrf.mjs, which does not
// exist. The naive alternatives both fail: passing the caller's specifier hits
// the same wrong base, and prefix-rewriting per call site needs TWO different
// prefixes (13 sites in src/tests/, 6 in subdirectories) to reach the same
// file. Anchoring makes the call site depth-free: one rule, identical shape at
// every depth.
const LIB_DIR = fileURLToPath(new URL('../../lib/', import.meta.url));

/**
 * Every surface mockLib has built, in call order.
 *
 * why this exists: a source scan cannot see what a mock actually replaced, and
 * importing the sibling test files that call mockLib is not an option — a module
 * may be mocked only ONCE per process (`ERR_INVALID_STATE`), and importing a
 * test file RUNS its tests. The factory is the only place both the real key set
 * and the supplied key set coexist, so it records them here and the parity pin
 * reads the record instead of re-deriving it.
 *
 * @type {ReadonlyArray<{file: string, real: string[], missing: string[]}>}
 */
export const mockRecords = [];

/**
 * The most recent record. Kept alongside the array because a caller that mocks
 * one module wants that record without scanning for it.
 *
 * @type {{file: string|null, real: string[], missing: string[]}}
 */
export let lastSurface = { file: null, real: [], missing: [] };

/**
 * Read a module's real export names IN A CHILD PROCESS.
 *
 * why not `await import(href)` here: browser.mjs and browser-pool.mjs import
 * each other (browser.mjs:43 ← browser-pool.mjs:9). Deriving the surface in
 * this process loads browser.mjs for real, which transitively loads
 * browser-pool.mjs, which captures the REAL `_buildBrowserEngines` — before the
 * mock exists. The mock then applies only to importers loaded afterwards, and
 * browser-pool keeps the real binding. Measured: `mockLib('browser.mjs')` left
 * `_buildBrowserEngines` in force inside browser-pool, and every pool test failed
 * with `engines is not iterable`.
 *
 * A regex source parser would dodge the cycle but under-report `export * from`,
 * which is the exact rot this factory exists to prevent. A child process has
 * neither defect: it is a real import in a clean module graph, and nothing this
 * process has already loaded can interfere with it.
 *
 * @param {string} href
 * @returns {Promise<string[]>}
 */
const _realCache = new Map();
async function realExports(href) {
  if (_realCache.has(href)) return _realCache.get(href);
  const script = `const m = await import(${JSON.stringify(href)});
process.stdout.write(JSON.stringify(Object.keys(m).filter((k) => k !== 'default')));`;
  const { stdout } = await execFileP(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  });
  const keys = JSON.parse(stdout);
  _realCache.set(href, keys);
  return keys;
}

/**
 * Mock a project module with its COMPLETE export surface.
 *
 * why: mock.module REPLACES the whole surface — an omitted name is a load-time
 * SyntaxError in any transitive importer, not a quiet test failure. Deriving the
 * defaults from the REAL module means a new export is covered automatically,
 * and no source parser exists to drift.
 *
 * @param {string} name  bare filename in src/lib/, e.g. 'ssrf.mjs'
 * @param {object} [overrides]  export name -> replacement implementation
 * @returns {Promise<object>} the EFFECTIVE surface (defaults + overrides), so a
 *   caller can read back a stub it did not pass explicitly. Returning the
 *   pre-override stub map silently hands back the wrong function for any
 *   overridden name.
 */
/**
 * Resolve the option key `mock.module` honours on this Node, by probing it.
 *
 * Node renamed the key at 24.17 -> 25.0. `exports` is the NEW name; the old
 * `namedExports` is deprecated on 24.17 but still honoured there. The dangerous
 * half: 25.0 ACCEPTS `exports` and resolves to an EMPTY surface — the mock is
 * accepted, looks installed, and exports nothing. Measured: `exports` yields 14
 * names on 24.17.0 / 24.18.0 / 24.18.1 and 0 on 25.0.0; `namedExports` yields
 * the full surface on all four.
 *
 * A version sniff would hardcode a second assumption of exactly the kind that
 * just broke, so probe the runtime's actual decision instead: register, import,
 * and see whether keys arrived.
 *
 * @returns {Promise<'exports'|'namedExports'>}
 */
let _cachedKey = null;
async function _surfaceKey() {
  if (_cachedKey) return _cachedKey;
  // Two specifiers, not one: a module may be mocked only ONCE per process
  // (`ERR_INVALID_STATE`), so the losing attempt cannot reuse the winner's URL.
  const attempt = async (shape, name) => {
    const spec = `data:text/javascript,export%20const%20${name}%3D1`;
    try {
      mock.module(spec, { [shape]: { [name]: 1 } });
      return Object.keys(await import(spec)).length > 0;
    } catch {
      return false;
    }
  };
  if (await attempt('exports', 'probeA')) _cachedKey = 'exports';
  else if (await attempt('namedExports', 'probeB')) _cachedKey = 'namedExports';
  else
    throw new Error(
      'mock.module honours neither "exports" nor "namedExports" on Node ' +
        `${process.versions.node} — refusing to register a mock that may export nothing`,
    );
  return _cachedKey;
}

/**
 * Build the options object for a `mock.module` call on this Node.
 *
 * Both registration sites route through this so the probed key cannot drift
 * between them — the `node:` passthrough and the project-module call.
 *
 * @param {object} surface
 * @returns {Promise<object>}
 */
async function mockOpts(surface) {
  return { [await _surfaceKey()]: surface };
}

/**
 * Mock a NON-project module (a `node:` builtin or a bare npm package like
 * `impit`) with a hand-written surface, routed through the SAME runtime
 * exports/namedExports probe mockLib uses.
 *
 * why this exists: `mockLib` derives a surface by reading `src/lib/<name>`, so it
 * cannot serve a bare specifier — but the probe that makes a mock non-empty on
 * Node 25 is required for ANY mock. `proxy-fallback.test.mjs` hand-wrote
 * `mock.module('impit', { exports: {...} })`; on Node 25.0.0 `exports` resolves to
 * an EMPTY surface, the mock registers, and `import { Impit } from 'impit'` in
 * fetch.mjs throws a module-load SyntaxError before any test runs. This is the
 * same empty-mock hazard mockLib already defends against — the hand-written
 * surface just had to route through the same probe. Hand-writing the SURFACE is
 * correct here (there is no src/lib/impit to derive from); hand-writing the OPTION
 * KEY is what broke.
 *
 * @param {string} name  bare specifier, e.g. 'impit' or 'node:fs'
 * @param {object} surface  full export surface (name -> implementation)
 * @returns {Promise<*>} whatever `mock.module` returns — passed through so
 *   `mockLib`'s `node:` branch keeps its original return contract
 *   (module-mock-negative.test.mjs asserts a passthrough yields the
 *   mock.module result, not a derived surface).
 */
export async function mockExternal(name, surface) {
  return mock.module(name, await mockOpts(surface));
}

export async function mockLib(name, overrides = {}) {
  // `node:` builtins are not project modules: there is no file in src/lib to
  // read, and a derived surface would replace their real exports with undefined
  // stubs. Pass through untouched, via the same probe mockExternal uses. This
  // branch — not any namedExports-vs-exports rule — is why builtins are excluded.
  if (name.startsWith('node:')) return mockExternal(name, overrides);

  const href = pathToFileURL(join(LIB_DIR, name)).href;
  const surface = {};
  for (const key of await realExports(href)) {
    if (key === 'default') continue;
    surface[key] = () => Promise.resolve(undefined);
  }
  const effective = { ...surface, ...overrides };
  // `real` is the REAL module's export names, read before overrides merge — an
  // override that invents a name must not inflate the parity count.
  const real = Object.keys(surface);
  // `missing` is computed against the EFFECTIVE surface, not the derived one, so
  // it stays honest if this factory ever grows a filter or a delete. With
  // overrides merged on top it is empty by construction — that emptiness is the
  // invariant the parity pin asserts, so it must be measured, not assumed.
  const missing = real.filter((key) => !(key in effective));

  // Pass the RESOLVED href, not the bare name. mock.module keys on the resolved
  // absolute URL, which is what makes mockLib('ssrf.mjs') in a test sitting in
  // any directory intercept that test's own `from '../lib/ssrf.mjs'` import.
  mock.module(href, await mockOpts(effective));

  // Register, then PROVE it took. Accepting a mock and exporting nothing is the
  // exact failure this factory exists to prevent, and it is invisible to the
  // parity pin — that pin compares what we BUILT, not what RESOLVED. This is how
  // a broken mock reached a suite that has a pin specifically for this class: on
  // Node 25.0.0 the `exports` key registered cleanly, recorded a complete
  // 14-name surface, and exported zero names. T37's probe makes that key
  // unlikely; this line makes it impossible to ship unnoticed.
  const applied = Object.keys(await import(href));
  if (applied.length === 0) {
    throw new Error(
      `MOCK_NOT_APPLIED: mock of src/lib/${name} resolved to zero exports on Node ` +
        `${process.versions.node}. The mock was accepted and ignored.`,
    );
  }

  // Record AFTER the registration succeeds AND is proven applied: a surface that
  // was accepted but ignored was never in force, and recording it as complete
  // would be the exact false-green this campaign exists to kill.
  lastSurface = { file: `src/lib/${name}`, real, missing };
  mockRecords.push(lastSurface);
  return effective;
}
