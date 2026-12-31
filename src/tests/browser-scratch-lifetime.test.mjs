// SPDX-License-Identifier: MIT
// Family pin: browser scratch lifetime must equal BROWSER lifetime, not scrape lifetime.
// why: browser-runner.mjs used to delete the per-scrape TMPDIR in its `finally`, but a
// successful scrape parks the browser in the warm pool — the browser keeps writing shared
// memory into that TMPDIR, so the NEXT reuse died with SIGILL ("Creating shared memory in
// /tmp/pagehaul-*/... failed: No such file or directory"). Pinning the one reported reuse
// site would leave the sibling kill paths (TTL sweep, page-count cap, duplicate retire,
// closeWarmPool) reaping nothing, so the family is looped below.
// Mock-free: exercises the real forceKillChromium against real temp dirs on a fake browser
// object — no Chromium launch, no mock.module (mock-free by design; mock.module
// IS available under the sanctioned runner).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  forceKillChromium,
  _createSessionScratch,
  _bindSessionScratch,
} from '../lib/browser-lifecycle.mjs';
import {
  _trackBrowser,
  _untrackBrowser,
  _getActiveBrowserCount,
} from '../lib/browser-admission.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// A browser that closes cleanly. `.process()` is never consulted on the success path —
// only the timeout fallback reads the pid — so a fake here is safe and launches nothing.
function fakeBrowser({ hang = false } = {}) {
  return {
    close: hang
      ? () => new Promise((_) => {}) // never settles → drives the SIGKILL fallback
      : async () => {},
  };
}

// Every warm-pool kill path. Each must route through forceKillChromium, because that is
// the single place the scratch is reaped — a path that closed a browser any other way
// would leak its TMPDIR forever.
const KILL_PATHS = [
  { name: 'TTL sweep interval', file: 'browser-pool.mjs', start: 'setInterval(() => {' },
  {
    name: 'getWarmBrowser — TTL expired',
    file: 'browser-pool.mjs',
    start: 'function getWarmBrowser',
  },
  {
    name: 'getWarmBrowser — page-count cap',
    file: 'browser-pool.mjs',
    start: 'function getWarmBrowser',
  },
  {
    name: 'getWarmBrowser — liveness probe failed',
    file: 'browser-pool.mjs',
    start: 'function getWarmBrowser',
  },
  {
    name: 'returnToPool — TTL 0 disables pooling',
    file: 'browser-pool.mjs',
    start: 'function returnToPool',
  },
  {
    name: 'returnToPool — duplicate engine retire',
    file: 'browser-pool.mjs',
    start: 'function returnToPool',
  },
  { name: 'closeWarmPool — CLI exit', file: 'browser-pool.mjs', start: 'function closeWarmPool' },
];

function _fnSrc(file, start) {
  const full = readFileSync(join(__dirname, '..', 'lib', file), 'utf8');
  const i = full.indexOf(start);
  assert.ok(i > -1, `${start} not found in ${file} — pin needs updating`);
  // Slice to the next top-level `}` at column 0, which closes the function body.
  return full.slice(i, full.indexOf('\n}', i));
}

describe('scratch is reaped when the browser dies, not when the scrape ends', () => {
  it('forceKillChromium removes the bound scratch dir (clean close)', async () => {
    const dir = _createSessionScratch();
    assert.ok(existsSync(dir), 'scratch dir must exist before the browser is killed');
    const browser = fakeBrowser();
    _bindSessionScratch(browser, dir);

    await forceKillChromium(browser);

    assert.strictEqual(
      existsSync(dir),
      false,
      'scratch outlived its browser — Chromium reuses this TMPDIR while warm-pooled',
    );
  });

  it('forceKillChromium removes the bound scratch dir (close hangs → SIGKILL path)', async () => {
    // The timeout fallback is a distinct exit path; if the reap only lives in the
    // graceful branch, an unresponsive Chromium leaks its TMPDIR.
    const dir = _createSessionScratch();
    const browser = fakeBrowser({ hang: true });
    _bindSessionScratch(browser, dir);

    await forceKillChromium(browser, 10);

    assert.strictEqual(existsSync(dir), false, 'SIGKILL fallback must reap the scratch too');
  });

  it('an unbound browser is not an error (CDP and session browsers have no scratch)', async () => {
    await assert.doesNotReject(() => forceKillChromium(fakeBrowser()));
  });

  it('a second concurrent close does not double-reap or throw', async () => {
    const dir = _createSessionScratch();
    const browser = fakeBrowser({ hang: true });
    _bindSessionScratch(browser, dir);

    await Promise.allSettled([forceKillChromium(browser, 10), forceKillChromium(browser, 10)]);

    assert.strictEqual(existsSync(dir), false, 'scratch leaked across a double close');
  });
});

describe('family: every warm-pool kill path routes through the reaper', () => {
  for (const { name, file, start } of KILL_PATHS) {
    it(`${name} calls forceKillChromium`, () => {
      assert.match(
        _fnSrc(file, start),
        /forceKillChromium\(/,
        `${name} must kill via forceKillChromium — it is the only place the scratch is reaped`,
      );
    });
  }

  // The KILL_PATHS family above covers the WARM pool only, and that is deliberate — but
  // the batch pool in browser-pool.mjs is a separate browser-death path that closes via
  // `_poolBrowser.close()` without touching forceKillChromium. It is exempt because it
  // never binds a scratch (only browser-runner.mjs does), so there is nothing to reap.
  //
  // Without this pin, that exemption is an assumption: someone could add a
  // _bindSessionScratch call to the batch pool, leaving a TMPDIR with no reaper, and the
  // family loop above would stay green because it never looks at those functions.
  // Pin the EXEMPTION BASIS, not just the exemption: both halves must hold.
  it('the batch pool is exempt only because it never binds a scratch', () => {
    const poolSrc = readFileSync(join(__dirname, '..', 'lib', 'browser-pool.mjs'), 'utf8');

    assert.doesNotMatch(
      poolSrc,
      /_bindSessionScratch/,
      'browser-pool.mjs now binds a scratch — the batch pool MUST be added to KILL_PATHS and its close routed through forceKillChromium, or that TMPDIR leaks forever',
    );

    // The bind must still exist in exactly one place, so "the batch pool has no scratch"
    // stays true by construction rather than by accident of a deleted call.
    const runnerSrc = readFileSync(join(__dirname, '..', 'lib', 'browser-runner.mjs'), 'utf8');
    assert.match(
      runnerSrc,
      /_bindSessionScratch\(browser, scratchDir\)/,
      'the scratch bind moved — verify the batch pool is still the only path without one',
    );
  });
});

describe('the runner must not reap a scratch its pooled browser is still using', () => {
  const src = readFileSync(join(__dirname, '..', 'lib', 'browser-runner.mjs'), 'utf8');

  it('binds the scratch to the browser at launch', () => {
    const launchIdx = src.indexOf('browser = await engine.launch()');
    const bindIdx = src.indexOf('_bindSessionScratch(browser, scratchDir)');
    assert.ok(launchIdx > -1, 'launch site not found — pin needs updating');
    assert.ok(bindIdx > -1, 'scratch is never bound to the browser, so it can never be reaped');
    assert.ok(bindIdx > launchIdx, 'bind must follow launch — the browser does not exist before');
  });

  it('never reaps the scratch inside the per-iteration finally', () => {
    // Two separate defects share this one chokepoint, and the second is worse
    // than the first this test was originally written for.
    //
    // 1. An unconditional reap in the `finally` deleted the TMPDIR out from
    //    under a warm-pooled browser that was still writing shared memory
    //    into it. SIGILL: "Creating shared memory ... No such file or
    //    directory" on the NEXT warm reuse.
    //
    // 2. Gating it on `!pooled` did not fix it either. scratchDir/sessionEnv
    //    are built ONCE before the engine loop, so every engine shares one
    //    TMPDIR. The `finally` runs on every iteration, including both
    //    `continue` paths and every fall-through to a fallback engine — so a
    //    reaped dir was handed to the NEXT engine, which launched Chromium
    //    pointed at a directory that no longer existed. Same SIGILL, and it
    //    fires exactly when the Firefox fallback engages, which is the path
    //    that exists to rescue a failing Chromium.
    //
    // The reap therefore does not belong in the loop at all. A launched
    // browser's scratch is reaped by forceKillChromium (the one kill
    // chokepoint); the unlaunched case is reaped once after the loop.
    // Anchor the finally on launchScrape's for loop (the first `} finally {`
    // after the `for (let idx` header), not on _closePoolBrowser's earlier one.
    const forIdx = src.indexOf('for (let idx = 0; idx < engines.length; idx++)');
    assert.ok(forIdx > -1, 'the for loop not found — pin needs updating');
    const finallyIdx = src.indexOf('} finally {', forIdx);
    assert.ok(finallyIdx > -1, 'the per-iteration finally not found — pin needs updating');
    // The finally block runs to the end of the `for` loop, marked by the
    // '// No engine ran to completion' comment right after the loop closes.
    const loopEnd = src.indexOf('// No engine ran to completion', finallyIdx);
    assert.ok(loopEnd > -1, 'the loop end marker not found — pin needs updating');
    const finallyBlock = src.slice(finallyIdx, loopEnd);
    assert.doesNotMatch(
      finallyBlock,
      /_cleanupSessionScratch/,
      'the per-iteration finally must not reap scratchDir — the next engine launches with it',
    );
  });

  it('reaps the unlaunched scratch exactly once, after the engine loop', () => {
    // The unlaunched-case reap sits after the loop closes ('// No engine ran to
    // completion') and before the BROWSER_UNAVAILABLE throw. Two additional reaps
    // are gated on `!scratchBound && !session` inside the try/catch (warm-pool
    // reuse / early return) — those are not the unlaunched-case reap.
    const loopEnd = src.indexOf('// No engine ran to completion');
    assert.ok(loopEnd > -1, 'the loop end marker not found — pin needs updating');
    const tail = src.slice(loopEnd);
    const trailingReaps = [...tail.matchAll(/_cleanupSessionScratch\(scratchDir\)/g)];
    assert.equal(
      trailingReaps.length,
      1,
      `the unlaunched scratch must be reaped exactly once after the loop, found ${trailingReaps.length}`,
    );
    // And before the loop-exit throw, so it still runs when no engine is available.
    // Anchored on the throw site, not the bare identifier: BROWSER_UNAVAILABLE also
    // appears in the import statement at the top of the file, and indexOf would
    // match that instead.
    const throwIdx = src.indexOf('throw new PagehaulError(\n    BROWSER_UNAVAILABLE');
    assert.ok(throwIdx > -1, 'the loop-exit throw not found — pin needs updating');
    const reapIdx = loopEnd + trailingReaps[0].index;
    assert.ok(
      reapIdx < throwIdx,
      'the reap must run before the loop-exit throw, or the no-engine path leaks a dir',
    );
  });
});

// ─── Sibling invariant: the same chokepoint must also deregister the browser ─────
//
// _activeBrowsers exists so triggerShutdown can force-kill every LIVE browser; a
// browser parked in the warm pool is alive and must stay counted (deregistering it
// at pool-return time would leak the process — Node never exits). But once the kill
// actually happens, the entry has to go, or the Set only ever grows: every launch
// adds one and nothing removes it, so a long-lived server — or any device with
// PAGEHAUL_WARM_POOL_TTL_MS=0, where every scrape launches and kills a fresh
// browser — accumulates dead Browser objects for the life of the process and then
// force-kills every one of them at shutdown.
//
// Before FL-15, the leak was invisible to canAdmitBrowser: it took `state.activeBrowsers ?? 0`,
// and no production call site passed `state`, so the estimator always read 0.
// FL-15 made the default the live census (_activeBrowsers.size), so the leak now
// DOES affect admission pressure — each leaked entry inflates the RSS estimate.
// The cost is now both the Set itself and admission pressure (throttling launches).
describe('forceKillChromium deregisters the browser it kills', () => {
  it('a killed browser stops being counted as active', async () => {
    const before = _getActiveBrowserCount();
    const browser = fakeBrowser();
    _trackBrowser(browser);
    try {
      assert.equal(
        _getActiveBrowserCount(),
        before + 1,
        'premise: tracking must register the browser',
      );
      await forceKillChromium(browser);
      assert.equal(
        _getActiveBrowserCount(),
        before,
        `forceKillChromium killed the browser but left it in _activeBrowsers — the Set grows ` +
          'by one per launch for the life of the process',
      );
    } finally {
      _untrackBrowser(browser);
    }
  });

  it('the SIGKILL fallback branch untracks too', async () => {
    // The hang variant drives the timeout arm, a separate path through forceKillChromium
    // that fires exactly when Chromium is hung or OOMing — the browsers most likely to be
    // abandoned mid-server-run, which is where the Set growth hurts most.
    //
    // What this pin does and does not catch, measured rather than assumed:
    //   MUT-23 (untrack deleted)          → RED here and in the graceful test.
    //   MUT-24 (early `return` in catch)  → GREEN. `finally` runs on a return out of
    //     try/catch, so that shape loses nothing and the test is right not to flag it.
    //   MUT-25 (fallback hoisted out of   → RED here, and in the pre-existing scratch
    //     the try/finally)                  test for the same arm. That is the shape
    //                                         this pin exists for; the scratch test
    //                                         already covered the same path, so this
    //                                         one is a second invariant, not a second
    //                                         discovery.
    const before = _getActiveBrowserCount();
    const browser = fakeBrowser({ hang: true });
    _trackBrowser(browser);
    try {
      await forceKillChromium(browser, 10); // 10ms timeout → close() never settles
      assert.equal(
        _getActiveBrowserCount(),
        before,
        'the SIGKILL fallback arm returned without untracking — a hung browser is the ' +
          'one most likely to leak an entry',
      );
    } finally {
      _untrackBrowser(browser);
    }
  });
});
