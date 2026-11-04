// SPDX-License-Identifier: MIT
// T46 class 6.
//
// why this file exists: these two suites start a 127.0.0.1 server and scrape it.
// SSRF validation blocks loopback, so they mock ssrf.mjs — and SSRF is
// defense-in-depth, so there is more than one thing to mock. The file mocked
// validateUrl only. The other layers were real, they rejected the loopback
// server the suite itself had just started, and the `before` hook threw.
//
// The consequence was worse than a red test. A throwing `before` hook CANCELS
// every child, so the suite reported `pass 0 / fail 0 / cancelled 2` — a shape
// that reads as "no failures" in a TAP summary. `cancelled` is not counted in
// `fail`, so a suite that executed nothing looked clean. Two more layers
// surfaced after that one (validateFinalUrl, then resolveAndPin) and the suite
// simply moved from failing to cancelled to failing again.
//
// A comment explaining the three mocks does not fail when someone deletes one.
// This does.
//
// After Ponytail decomposition (Task 9), the fetch path is split across multiple
// modules. The light tier (which the loopback suites exercise) uses:
//   - fetch-light.mjs: validateUrl, resolveAndPin, redactUrl
//   - fetch-redirects.mjs: validateRedirectUrl, validateFinalUrl, redactUrl
//   - fetch-transport.mjs: redactUrlsInText
// This pin now scans all three to get the complete chokepoint set.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// The suites that scrape a loopback server AND reach the undici path. The light
// tier is the one that matters: tier 0 uses impit, which has no IP-pinning API,
// so only tier 1+ hits resolveAndPin. These two are the only suites in the repo
// that exercise the light tier against a loopback server.
const LOOPBACK_UNDICI_SUITES = ['memory-budget.test.mjs', 'concurrent-load.test.mjs'];

// Modules that form the light-tier fetch path and import from ssrf.mjs
const FETCH_PATH_MODULES = ['fetch-light.mjs', 'fetch-redirects.mjs', 'fetch-transport.mjs'];

// Live-derived from the product. The light-tier fetch path spans multiple modules;
// their combined ssrf imports ARE the set of chokepoints a loopback fetch has to
// satisfy. A new chokepoint in any module lands here as a name this pin does not
// find mocked, and the pin goes red.
function ssrfChokepoints() {
  const names = new Set();
  for (const mod of FETCH_PATH_MODULES) {
    const src = fs.readFileSync(path.join(HERE, `../../lib/${mod}`), 'utf8');
    const m = src.match(/import\s*\{([^}]*)\}\s*from\s*'\.\/ssrf\.mjs'/);
    if (!m) {
      // fetch-transport.mjs only imports redactUrlsInText — that's the expected shape
      if (mod === 'fetch-transport.mjs') continue;
      throw new Error(`${mod} must import from ./ssrf.mjs — update this pin if that changes`);
    }
    for (const name of m[1].split(',').map((s) => s.trim())) {
      if (name && !/^redact/.test(name) && !/^clear/.test(name) && !/^assert/.test(name)) {
        names.add(name);
      }
    }
  }
  return Array.from(names).sort();
}

describe('T46 class 6 — loopback suites mock every SSRF chokepoint light-tier fetch uses', () => {
  it('light-tier modules still import the chokepoints this pin reasons about', () => {
    // why: if the import list empties out, every assertion below silently
    // compares [] to [] and passes. A pin that measures nothing is the exact
    // failure this campaign exists to kill, so it has to fail when its own
    // subject disappears.
    const names = ssrfChokepoints();
    assert.ok(
      names.length >= 3,
      `expected the fetch-path chokepoint list to be non-trivial, got ${JSON.stringify(names)}`,
    );
  });

  for (const file of LOOPBACK_UNDICI_SUITES) {
    it(`${file} mocks every chokepoint the light-tier fetch path reaches`, () => {
      const src = fs.readFileSync(path.join(HERE, file), 'utf8');
      const missing = ssrfChokepoints().filter((name) => !new RegExp(`\\b${name}\\s*:`).test(src));
      assert.deepEqual(
        missing,
        [],
        `${file} does not mock: ${missing.join(', ')}\n` +
          '  These are the SSRF chokepoints a loopback fetch has to pass. Leaving\n' +
          '  one real does not fail the suite — it makes the `before` hook throw and\n' +
          '  every child is CANCELLED, which reads as "no failures" in a TAP summary.\n' +
          '  Do NOT set PAGEHAUL_SSRF_BYPASS instead: the plan forbids it in the\n' +
          "  committed tests, and it silences the product's own guard for everyone.",
      );
    });
  }
});
