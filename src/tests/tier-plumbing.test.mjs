// SPDX-License-Identifier: MIT
// D5 reachability pin: `tier` must survive the whole path into extractFromContext.
// why: browser-extract.mjs:263 gates ALL challenge auto-recovery on
//   `if (tier && (tier === 'balanced' || tier === 'heavy'))`. Every one of the
//   three production call sites omitted `tier` from the options object, so the
//   gate was permanently false and the entire D5 feature shipped dead — while
//   challenge-recovery-order.test.mjs stayed green, because it calls
//   checkAndRecoverChallenge directly and asserts on source text. It never
//   traverses the call chain, so it could not have caught this.
//
// why family-parametrized: there are THREE call sites. Fixing only the one the
// bug report named leaves two siblings broken — the exact shape of the V1/V4
// drift this repo has hit before. All three are asserted below.
//
// why this is a static pin: extractFromContext is a direct import with no
// injection seam, and mock.module is unavailable in a BARE shell on this box
// (Node v25.0.0 without --experimental-test-module-mocks). Under the
// sanctioned runner the flag IS passed and hasMockModule is true, so this
// pin's static form is a belt-and-braces choice, not a necessity. The only
// mock-free way to assert the option plumbing is to read the LOADED module's
// source via Function.prototype.toString — stronger than reading the file,
// because it cannot drift from the code that actually executes.
// GAP: this proves the option is threaded, not that recovery fires in a live
// browser. A real-browser pin needs a Chromium fixture; not attempted here.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as browserRunner from '../lib/browser-runner.mjs';
import * as cliHandlers from '../lib/cli-handlers.mjs';

// Locate each `extractFromContext(...)` call and the options object it passes.
const CALL_RE = /extractFromContext\(\s*\w+\s*,\s*\w+\s*,\s*\{([\s\S]*?)\}\s*\)/g;

function findCallSites(moduleNamespace) {
  const found = [];
  for (const [name, value] of Object.entries(moduleNamespace)) {
    if (typeof value !== 'function') continue;
    const src = value.toString();
    for (const m of src.matchAll(CALL_RE)) {
      found.push({ fn: name, body: m[1] });
    }
  }
  return found;
}

const ALL_SITES = [
  { module: 'browser-runner.mjs', ns: browserRunner },
  { module: 'cli-handlers.mjs', ns: cliHandlers },
];

describe('tier reaches extractFromContext (D5 reachability)', () => {
  it('finds all three call sites — guards against the pin silently matching zero', () => {
    const sites = ALL_SITES.flatMap(({ module, ns }) =>
      findCallSites(ns).map((s) => ({ module, ...s })),
    );
    assert.equal(
      sites.length,
      3,
      `expected 3 extractFromContext call sites, found ${sites.length} in: ` +
        `${sites.map((s) => `${s.module}:${s.fn}`).join(', ')}`,
    );
  });

  for (const { module, ns } of ALL_SITES) {
    for (const site of findCallSites(ns)) {
      it(`${module}:${site.fn} passes tier to extractFromContext`, () => {
        // `tier` as a key (tier: or shorthand `tier,`) — not a read of the
        // variable inside a value expression like `tier === 'heavy'`.
        assert.match(
          site.body,
          /(^|[\s{,])tier\s*[,:]/m,
          `extractFromContext call in ${module}:${site.fn} does not pass \`tier\` — ` +
            'challenge auto-recovery is unreachable from this path. ' +
            `Options object was:\n${site.body.trim()}`,
        );
      });
    }
  }
});
