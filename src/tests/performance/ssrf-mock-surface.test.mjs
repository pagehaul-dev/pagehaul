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

// Live-derived from the product, not a hardcoded list. fetch.mjs is the only
// module that both fetches and validates, so its ssrf import list IS the set of
// chokepoints a loopback fetch has to satisfy. A fifth chokepoint lands here as
// a name this pin does not find mocked, and the pin goes red.
function ssrfChokepoints() {
  const src = fs.readFileSync(path.join(HERE, '../../lib/fetch.mjs'), 'utf8');
  const m = src.match(/import\s*\{([^}]*)\}\s*from\s*'\.\/ssrf\.mjs'/);
  assert.ok(m, 'fetch.mjs must import from ./ssrf.mjs — update this pin if that changes');
  return m[1]
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !/^redact/.test(s) && !/^clear/.test(s) && !/^assert/.test(s))
    .sort();
}

describe('T46 class 6 — loopback suites mock every SSRF chokepoint fetch.mjs uses', () => {
  it('fetch.mjs still imports the chokepoints this pin reasons about', () => {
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
    it(`${file} mocks every chokepoint fetch.mjs reaches`, () => {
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
