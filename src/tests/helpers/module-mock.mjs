// SPDX-License-Identifier: MIT
import { mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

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
export async function mockLib(name, overrides = {}) {
  // `node:` builtins are not project modules: there is no file in src/lib to
  // read, and a derived surface would replace their real exports with undefined
  // stubs. Pass through untouched. This branch — not any namedExports-vs-exports
  // rule — is why builtins are excluded, and why proxy-fallback.test.mjs's mock
  // of the bare package 'impit' must keep its hand-written surface.
  if (name.startsWith('node:')) return mock.module(name, { exports: overrides });

  const href = pathToFileURL(join(LIB_DIR, name)).href;
  const surface = {};
  // Import the real module and read its keys. A regex source parser would
  // under-report `export * from '...'`, and that under-report is exactly the bug
  // this factory exists to prevent — it would ship under a "cannot rot" comment.
  for (const key of Object.keys(await import(href))) {
    if (key === 'default') continue;
    surface[key] = () => Promise.resolve(undefined);
  }
  // Pass the RESOLVED href, not the bare name. mock.module keys on the resolved
  // absolute URL, which is what makes mockLib('ssrf.mjs') in a test sitting in
  // any directory intercept that test's own `from '../lib/ssrf.mjs'` import.
  mock.module(href, { exports: { ...surface, ...overrides } });
  return { ...surface, ...overrides };
}
