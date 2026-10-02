// SPDX-License-Identifier: MIT
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// why this pin: `createBrowserPool()` in lib/browser-pool.mjs called
// `_buildBrowserEngines(baseFlags, proxy || null)` WITHOUT `await`, while the
// sibling call site in lib/browser-runner.mjs:83 awaits correctly. The function is
// `async` (browser-launch.mjs:150), so the un-awaited call destructured a PROMISE:
// `engines` was `undefined`, and `for (const engine of engines)` inside
// `_launchBrowser()` threw `TypeError: engines is not iterable`.
//
// That made `--batch --tier=balanced` and `--batch --tier=heavy` hard-broken — 100%
// failure, on the only two tiers that use the pool, with no fallback and no partial
// output. Not a degradation: a crash.
//
// WHY IT SURVIVED: tests/browser-pool.test.mjs mocks `_buildBrowserEngines` to return
// a PLAIN OBJECT — `{ engines: [...] }`, not a Promise. The mock lies about the
// function's signature, so `await`-ing a non-promise is a no-op and NOT awaiting a
// non-promise is also a no-op. The suite could not have failed. This file therefore
// does NOT extend that mock; it exercises the real module.
//
// FAMILY: `_buildBrowserEngines` has exactly two call sites in lib/ — this one and
// browser-runner.mjs:83. The runner is correct; the pool was the broken sibling. Both
// are named here so the pair is not silently re-split.
//
// MOCK-FREE ON PURPOSE, and hermetic. `detectBrowsers()` memoizes into `_cachedBrowsers`
// on first call, so env changes are invisible to an already-imported module — a child
// process is required, not a convenience. The child is given a CHROMIUM_PATH pointing at
// a non-executable file: detection then yields exactly one engine whose `launch()` fails
// with EACCES. No network, no real Chromium, no PATH dependence, ~1s. The observable is
// the ERROR CODE, which is exactly the regression: the correct path reports the coded
// PagehaulError BROWSER_POOL_EXHAUSTED, and the broken path reported an uncoded TypeError.

const POOL_URL = new URL('../lib/browser-pool.mjs', import.meta.url).href;
const tmp = mkdtempSync(join(tmpdir(), 'pagehaul-t14-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

// A real file that is deliberately NOT executable: `spawn` fails fast with EACCES,
// which is deterministic across platforms where a nonexistent path might be treated
// as "browser not installed" (empty engines) instead of "engine present but broken".
const FAKE_CHROMIUM = join(tmp, 'chromium');
writeFileSync(FAKE_CHROMIUM, '#!/bin/sh\nexit 1\n', { mode: 0o644 });

/**
 * Run createBrowserPool() in a fresh process with a known-empty set of real browsers
 * and report what it threw. Returns the error constructor name, code, and message —
 * or `{ created: true }` if the pool somehow came up.
 */
function poolOutcomeInChild() {
  const source = `
    process.env.CHROMIUM_PATH = ${JSON.stringify(FAKE_CHROMIUM)};
    process.env.PUPPETEER_EXECUTABLE_PATH = '';
    // Point the ms-playwright scan at a path that does not exist so detection cannot
    // fall through to a real install on whatever machine runs this suite.
    process.env.PLAYWRIGHT_BROWSERS_PATH = '/nonexistent-pagehaul-t14';
    const { createBrowserPool } = await import(${JSON.stringify(POOL_URL)});
    try {
      await createBrowserPool({});
      process.stdout.write(JSON.stringify({ created: true }));
    } catch (err) {
      process.stdout.write(
        JSON.stringify({
          name: err?.constructor?.name ?? typeof err,
          code: err?.code ?? null,
          message: String(err?.message ?? err).slice(0, 200),
        }),
      );
    }
    process.exit(0);
  `;
  try {
    const out = execFileSync('node', ['--input-type=module', '-e', source], {
      encoding: 'utf8',
      timeout: 60_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(out);
  } catch (err) {
    // A child that dies (timeout, OOM, syntax error) is NOT a passing pin — surface it
    // as an unrecognizable outcome so the assertion below names the real failure.
    return { name: 'childProcessFailed', code: null, message: String(err?.message ?? err) };
  }
}

const outcome = poolOutcomeInChild();

describe('createBrowserPool resolves its browser engines (missing-await regression)', () => {
  it('reports the coded pool error, not an uncoded TypeError', () => {
    assert.notEqual(
      outcome.name,
      'childProcessFailed',
      `the probe child never produced a result, so this pin is asserting nothing: ${outcome.message}`,
    );
    assert.notEqual(
      outcome.name,
      'TypeError',
      'createBrowserPool threw a bare TypeError instead of a PagehaulError — ' +
        `_buildBrowserEngines is async and is not being awaited, so \`engines\` is ` +
        `undefined and \`for (const engine of engines)\` cannot iterate. Child said: ` +
        `${outcome.message}`,
    );
    assert.equal(
      outcome.name,
      'PagehaulError',
      `expected the pool to fail with a PagehaulError, got ${outcome.name}: ${outcome.message}`,
    );
  });

  it('fails with BROWSER_POOL_EXHAUSTED — proof the engine list was built and iterated', () => {
    // This is the arm that carries the proof. Reaching BROWSER_POOL_EXHAUSTED requires
    // `_launchBrowser()` to have run its `for (const engine of engines)` loop over a
    // REAL array and attempted a launch for each entry. An un-awaited call cannot get
    // here: it dies one line earlier with the TypeError asserted against above.
    assert.equal(
      outcome.code,
      'BROWSER_POOL_EXHAUSTED',
      `expected BROWSER_POOL_EXHAUSTED (engines were built, iterated, and every launch ` +
        `failed), got code=${JSON.stringify(outcome.code)} from ${outcome.name}: ` +
        `${outcome.message}`,
    );
  });

  it('does not silently succeed against a browser that cannot launch', () => {
    // Guard against a future "fix" that turns the crash into a lie: a pool that reports
    // itself created with zero working engines would hand `borrow()` a dead browser and
    // move the failure to the first URL instead of at pool creation.
    assert.notEqual(
      outcome.created,
      true,
      'createBrowserPool returned a pool despite its only engine being unlaunchable — ' +
        'the failure would surface later, per-URL, instead of at pool creation',
    );
  });
});
