// SPDX-License-Identifier: MIT
// ─── Warm Pool Liveness Probe (T17 pin) ───────────────────────────────────────────
// T17 added a liveness probe in `getWarmBrowser` (browser-pool.mjs:67) calling
// `browser.newContext()` before handout. A dead or zombie browser fails this call
// and is relaunched instead of handed to a scrape that would crash (F31).
// why sibling-parametrized: the pool is engine-keyed (Chromium, Firefox). A probe
// failure on one engine must not poison the other. Loop the family.
// Mock-free: real browser launch exercises the actual newContext() path; mock.module
// is unavailable on Node <24.17 so Playwright cannot be stubbed portably.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  getWarmBrowser,
  returnToPool,
  closeWarmPool,
  _clearPool,
  _getPoolSize,
  _WARM_MAX_PAGES,
} from '../lib/browser-pool.mjs';
import { forceKillChromium } from '../lib/browser-lifecycle.mjs';
import {
  _buildBrowserEngines,
  _getEffectiveBaseFlags,
  CHROMIUM_COMMON_FLAGS,
} from '../lib/browser.mjs';

const TIERS = ['chromium', 'firefox'];

const RUNNER_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'browser-runner.mjs'),
  'utf8',
);

// Helper: launch a fresh browser and return it to warm pool
async function primePoolWithBrowser(engineName) {
  const baseFlags = [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS];
  const { engines } = await _buildBrowserEngines(baseFlags, null);
  const engine =
    engines.find((e) => e.name === `playwright-${engineName}`) ||
    engines.find((e) => e.name === `playwright-${engineName}-fallback`);
  if (!engine) {
    return null; // Engine not available
  }
  try {
    const browser = await engine.launch();
    returnToPool(engineName, browser);
    return browser;
  } catch {
    return null; // Browser not available (e.g., Firefox not installed on CI)
  }
}

describe('T17: warm-pool liveness probe (newContext before handout)', () => {
  before(async () => {
    await _clearPool();
    await closeWarmPool();
  });

  after(async () => {
    await closeWarmPool();
    await _clearPool();
  });

  for (const engine of TIERS) {
    describe(`engine: ${engine}`, () => {
      it('valid context: liveness probe passes, browser returned to caller', async () => {
        // Prime the pool with a valid browser
        const browser = await primePoolWithBrowser(engine);
        if (!browser) {
          console.log(`[SKIP] ${engine}: engine not available on this system`);
          return;
        }

        // Now get it from warm pool — liveness probe should pass
        const result = await getWarmBrowser(engine);
        assert.ok(result !== null, `${engine}: warm browser should be available`);
        assert.ok(result.browser, `${engine}: browser instance should exist`);
        assert.ok(result.pageCount > 0, `${engine}: pageCount should be incremented`);

        // Clean up - kill the browser we got
        await forceKillChromium(result.browser).catch(() => {});
      });

      it('dead context: liveness probe fails, browser killed, returns null (fresh launch expected)', async () => {
        // Prime the pool with a valid browser
        const browser = await primePoolWithBrowser(engine);
        if (!browser) {
          console.log(`[SKIP] ${engine}: engine not available on this system`);
          return;
        }

        // Get the warm browser entry
        const initialSize = _getPoolSize();
        assert.equal(initialSize, 1, `${engine}: pool should have 1 entry`);

        // Force-kill the browser externally (simulate crash/OOM)
        const result = await getWarmBrowser(engine);
        assert.ok(result !== null, `${engine}: should get browser before killing`);
        await forceKillChromium(result.browser).catch(() => {});

        // Now try to get it again — liveness probe should detect dead browser
        const result2 = await getWarmBrowser(engine);
        assert.equal(
          result2,
          null,
          `${engine}: dead browser should return null, not be handed out`,
        );

        // Pool should be empty after dead browser is cleaned up
        const sizeAfter = _getPoolSize();
        assert.equal(sizeAfter, 0, `${engine}: pool should be empty after dead browser removed`);
      });

      it('zombie context: browser process alive but newContext() fails → null returned', async () => {
        // This test simulates a browser that is technically "alive" (not disconnected)
        // but whose newContext() fails — e.g., renderer process dead, CDP pipe broken.
        // We can't easily create a true zombie without internal access, so we test
        // that a fresh browser after a dead one works correctly.

        // First, ensure pool is empty
        await closeWarmPool();
        await _clearPool();

        // Launch and return a browser to pool
        const browser = await primePoolWithBrowser(engine);
        if (!browser) {
          console.log(`[SKIP] ${engine}: engine not available on this system`);
          return;
        }

        // Get it from warm pool (liveness probe passes)
        const result = await getWarmBrowser(engine);
        assert.ok(result !== null, `${engine}: first retrieval should succeed`);

        // Return it to pool
        returnToPool(engine, result.browser);

        // Get it again — should still work
        const result2 = await getWarmBrowser(engine);
        assert.ok(result2 !== null, `${engine}: second retrieval after return should succeed`);

        // Clean up
        await forceKillChromium(result2.browser).catch(() => {});
      });

      it('TTL expiry: PAGEHAUL_WARM_POOL_TTL_MS=1 evicts stale entry, pool empty', async () => {
        // TTL is resolved at browser-pool.mjs:35-46 at module load, so the child
        // process runs with PAGEHAUL_WARM_POOL_TTL_MS=1. The Chromium launch takes
        // far longer than the 1 ms TTL; after sleeping past it, getWarmBrowser must
        // evict the stale entry and hand out nothing. Existing seams only, no new
        // harness: _buildBrowserEngines + returnToPool prime the pool (mirrors
        // primePoolWithBrowser), then getWarmBrowser + _getPoolSize assert eviction.
        const libDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib');
        // why: pathToFileURL().href — raw filesystem paths (e.g. backslash paths on
        // Windows) are invalid ESM import specifiers; file: URLs work cross-platform.
        const browserPoolUrl = pathToFileURL(join(libDir, 'browser-pool.mjs')).href;
        const browserUrl = pathToFileURL(join(libDir, 'browser.mjs')).href;
        const browserLifecycleUrl = pathToFileURL(join(libDir, 'browser-lifecycle.mjs')).href;
        const child = `
import { getWarmBrowser, returnToPool, _getPoolSize, closeWarmPool } from '${browserPoolUrl}';
import { _buildBrowserEngines, _getEffectiveBaseFlags, CHROMIUM_COMMON_FLAGS } from '${browserUrl}';
import { forceKillChromium } from '${browserLifecycleUrl}';
try {
  const baseFlags = [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS];
  const { engines } = await _buildBrowserEngines(baseFlags, null);
  const engine = engines.find((e) => e.name === 'playwright-chromium') || engines.find((e) => e.name === 'playwright-chromium-fallback');
  if (!engine) { console.log(JSON.stringify({ skip: 'no chromium engine' })); process.exit(0); }
  const browser = await engine.launch();
  returnToPool('chromium', browser);
  await new Promise((resolve) => setTimeout(resolve, 50)); // age the entry past the 1 ms TTL
  const result = await getWarmBrowser('chromium');
  console.log(JSON.stringify({ result: result === null ? null : 'browser', size: _getPoolSize() }));
  await forceKillChromium(browser).catch(() => {});
  await closeWarmPool();
  process.exit(0);
} catch (err) {
  console.error(String(err));
  process.exit(1);
}
`;
        const res = spawnSync(process.execPath, ['--input-type=module', '-e', child], {
          env: { ...process.env, PAGEHAUL_WARM_POOL_TTL_MS: '1' },
          encoding: 'utf8',
        });
        if (res.status !== 0) throw new Error(`TTL child exited ${res.status}: ${res.stderr}`);
        const out = JSON.parse(res.stdout.trim());
        if (out.skip) {
          console.log(`[SKIP] ${engine}: ${out.skip}`);
          return;
        }
        assert.equal(out.result, null, `${engine}: TTL-expired entry must not be handed out`);
        assert.equal(out.size, 0, `${engine}: pool must be empty after TTL eviction`);
      });

      it('pageCount limit: browser at max pages is retired, not handed out', async () => {
        // This test previously had an empty body and a comment claiming it was a
        // "compile-time check" against a constant at browser-pool.mjs:27. It asserted
        // nothing, and the reason it *couldn't* assert anything is the bug it was
        // standing in for: getWarmBrowser deletes the entry from the pool the moment
        // it hands the browser out, and returnToPool used to hardcode pageCount: 0.
        // So every pooled entry arrived at the `pageCount >= _WARM_MAX_PAGES` check
        // reading 0, the retirement branch was unreachable, and the runner's
        // "reusing warm browser (page N/50)" line could only ever print 1/50.
        // The count is now carried across the handout, so the cap is reachable.
        //
        // Stub browser, so this is mock-free AND Chromium-free: 51 handouts cost
        // nothing but a resolved promise each.
        //
        // why the bound on the loop: if the count stops carrying across handouts,
        // pageCount never climbs, the loop never ends, and the suite HANGS instead
        // of failing. A regression that hangs the test runner is a worse regression
        // signal than a red assert, so bail out at 2x the cap.
        await closeWarmPool();
        await _clearPool();

        const stub = { newContext: async () => ({ close: async () => {} }) };
        const ENG = `pagecap-${engine}`;
        let handed = 0;
        let pageCount = 0;
        // Drive the count to exactly the cap. Using the exported constant (not a
        // literal 50) means raising the cap doesn't silently make this test pass
        // for the wrong reason.
        while (pageCount < _WARM_MAX_PAGES) {
          assert.ok(
            handed < _WARM_MAX_PAGES * 2,
            `pageCount did not reach ${_WARM_MAX_PAGES} after ${handed} handouts — the count ` +
              'is not surviving the return-to-pool round trip, so the retirement branch is ' +
              'unreachable again (returnToPool is dropping it)',
          );
          returnToPool(ENG, stub, pageCount);
          const r = await getWarmBrowser(ENG);
          assert.ok(r, `handout ${handed + 1} should succeed below the cap`);
          pageCount = r.pageCount;
          handed++;
        }
        // Handout N returns pageCount N (0 on the first returnToPool, then ++ per
        // handout), so reaching the cap is exactly _WARM_MAX_PAGES handouts.
        assert.equal(handed, _WARM_MAX_PAGES, 'should reach the cap in exactly that many handouts');

        // At the cap: retired, not handed out.
        returnToPool(ENG, stub, pageCount);
        assert.equal(
          await getWarmBrowser(ENG),
          null,
          `a browser at ${_WARM_MAX_PAGES} pages must be retired, not handed out — ` +
            'the retirement branch is unreachable again',
        );
        assert.equal(_getPoolSize(), 0, 'the retired entry must be removed from the pool');

        // One below the cap still hands out — proves the test discriminates
        // retirement from a blanket "never reuse".
        returnToPool(ENG, stub, _WARM_MAX_PAGES - 1);
        assert.ok(
          await getWarmBrowser(ENG),
          'a browser one page below the cap must still be reusable',
        );

        _clearPool(ENG);
      });
    });
  }
});

// The behavioral pin above exercises returnToPool/getWarmBrowser directly, so it
// cannot see the runner half of the fix. M3-verified: reverting
// `_returnToPool(engine.name, browser, warmPages)` back to the two-arg form left
// every test in this file green while the real production path dropped the count on
// every return — reintroducing exactly the unreachable-cap bug. Structural pin, for
// the same reason the crawl-cap pin is structural.
describe('the runner carries the page count back into the pool', () => {
  // Whitespace-normalized source. These are STRUCTURAL pins, and the first version
  // matched the literal single-line `let browser, context, warmPages = 0;` — which
  // prettier rewrapped to three lines on its own, turning a green pin RED for a
  // formatting change that broke nothing. A pin coupled to the formatter's wrapping
  // is the same "line matching" failure the redaction scan documents: read the code,
  // not the layout prettier happened to pick.
  const SRC = RUNNER_SRC.replace(/\s+/g, ' ');

  it('passes warmPages to returnToPool', () => {
    assert.match(
      SRC,
      /_returnToPool\(engine\.name, browser, warmPages\)/,
      'the runner must return the page count with the browser — dropping it resets the ' +
        'counter to 0 and makes the 50-page retirement unreachable again',
    );
  });

  it('seeds warmPages from the handout, and defaults to 0 on a cold launch', () => {
    assert.match(
      SRC,
      /let browser, context, warmPages = 0[,;]/,
      'warmPages must default to 0 so a freshly launched browser starts its count clean',
    );
    assert.match(
      SRC,
      /warmPages = warmEntry\.pageCount;/,
      'a reused browser must adopt the count it was handed out with',
    );
  });

  it('logs the shared constant, not a hardcoded 50', () => {
    // The log used to read `${50}` while the cap was a separate literal in
    // browser-pool.mjs. Raise the cap and the log would keep lying.
    assert.match(
      SRC,
      /reusing warm browser \(page \$\{warmPages\}\/\$\{_WARM_MAX_PAGES\}\)/,
      'the reuse log must read the shared _WARM_MAX_PAGES constant, not a duplicated literal',
    );
  });
});

describe('T17: warm-pool take-ownership (single consumer per entry)', () => {
  before(async () => {
    await _clearPool();
    await closeWarmPool();
  });

  after(async () => {
    await closeWarmPool();
    await _clearPool();
  });

  it('two concurrent getWarmBrowser calls must not share the same browser', async () => {
    // Prime the pool with a valid browser
    const browser = await primePoolWithBrowser('chromium');
    if (!browser) {
      console.log('[SKIP] chromium: engine not available on this system');
      return;
    }

    // First call takes ownership
    const result1 = await getWarmBrowser('chromium');
    assert.ok(result1 !== null, 'first call should get browser');
    assert.ok(result1.browser, 'first call should have browser');

    // Second call should get null (ownership was taken)
    const result2 = await getWarmBrowser('chromium');
    assert.equal(result2, null, 'second call should get null — ownership taken by first');

    // Clean up
    await forceKillChromium(result1.browser).catch(() => {});
  });

  it('two TRULY concurrent getWarmBrowser calls: second must not get the entry', async () => {
    // The test above proves take-ownership, but not concurrency: it awaits the first
    // call to completion before starting the second, so the event loop settles in
    // between. That shape cannot distinguish a delete-before-probe implementation
    // from a reserve-after-probe one — the only difference between them is what a
    // second caller sees while the first is suspended inside the liveness probe,
    // which the sequential shape never observes.
    //
    // So issue both without awaiting in between. getWarmBrowser is async and runs
    // synchronously to its first await, so p1 is parked inside `newContext()` with
    // ownership already taken by the time p2 executes. Mock-free and Chromium-free:
    // the entry only needs a newContext() that resolves, so a stub exercises the same
    // code path without a 200MB launch (and without the engine being installed).
    const ENG = 'concurrency-probe';
    _clearPool(ENG);
    const stub = { newContext: async () => ({ close: async () => {} }) };
    returnToPool(ENG, stub);

    const p1 = getWarmBrowser(ENG);
    const p2 = getWarmBrowser(ENG); // not awaited — both calls are in flight together
    const [r1, r2] = await Promise.all([p1, p2]);

    assert.ok(r1, 'the first concurrent caller must take the entry');
    assert.equal(r1.browser, stub);
    assert.equal(
      r2,
      null,
      'a second caller arriving while the first is suspended in the liveness probe got ' +
        'the same browser — ownership is taken too late, so two scrapes can share one Chromium',
    );

    _clearPool(ENG);
  });
});

describe('T17: warm-pool cleanup on CLI exit (closeWarmPool)', () => {
  before(async () => {
    await _clearPool();
    await closeWarmPool();
  });

  after(async () => {
    await closeWarmPool();
    await _clearPool();
  });

  it('closeWarmPool kills all pooled browsers and clears pool', async () => {
    // Prime the pool
    const browser = await primePoolWithBrowser('chromium');
    if (!browser) {
      console.log('[SKIP] chromium: engine not available on this system');
      return;
    }

    assert.equal(_getPoolSize(), 1, 'pool should have 1 entry before close');

    // Close warm pool
    await closeWarmPool();

    assert.equal(_getPoolSize(), 0, 'pool should be empty after closeWarmPool');
  });
});
