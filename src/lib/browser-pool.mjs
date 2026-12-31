// SPDX-License-Identifier: MIT
// ─── Browser Pools ──────────────────────────────────────────────────────────────
// Two pools:
//  1. Warm Pool (new) — reuses browsers across sequential scrapes, ~30s TTL, liveness probe
//  2. Legacy Batch Pool — single Chromium with incognito contexts for batch mode (--batch)
//     Kept for backward compatibility with cli-handlers.mjs batch path.

import { forceKillChromium } from './browser-lifecycle.mjs';
import { getAbortSignal, _trackBrowser, _untrackBrowser } from './browser-admission.mjs';
import {
  _getEffectiveBaseFlags,
  CHROMIUM_COMMON_FLAGS,
  buildBrowserEngines,
} from './browser-launch.mjs';
import {
  PagehaulError,
  BROWSER_POOL_EXHAUSTED,
  BROWSER_POOL_RESTART_FAILED,
  BROWSER_POOL_CRASHED,
} from './errors.mjs';
import { redactUrlsInText } from './ssrf.mjs';

// ─── WARM POOL (new) ────────────────────────────────────────────────────────────

// A warm Chromium holds ~200-350MB RSS. Two engines (Chromium + Firefox) both
// warm = ~700MB parked for the TTL, which is the dominant term on the 2.7GB
// Android/Termux budget. Devices that scrape in bursts should shorten it
// (PAGEHAUL_WARM_POOL_TTL_MS=0 disables pooling entirely, releasing Chromium
// back to admission control as soon as the scrape returns). Clamped so a typo
// can't park a browser forever or spin the sweep.
const WARM_POOL_TTL_DEFAULT_MS = 30_000;
const WARM_POOL_TTL_MIN_MS = 0;
const WARM_POOL_TTL_MAX_MS = 600_000;

export function _resolveWarmPoolTtl() {
  const raw = process.env.PAGEHAUL_WARM_POOL_TTL_MS;
  // Unset OR blank. `Number('')` is 0, so a blank var would silently disable
  // pooling — the exact failure this knob must not have.
  if (raw === undefined || raw.trim() === '') return WARM_POOL_TTL_DEFAULT_MS;
  const n = Number(raw);
  // NaN → default. Never silently 0 from a typo: that would disable pooling.
  if (!Number.isFinite(n)) return WARM_POOL_TTL_DEFAULT_MS;
  return Math.min(WARM_POOL_TTL_MAX_MS, Math.max(WARM_POOL_TTL_MIN_MS, n));
}

const WARM_POOL_TTL_MS = _resolveWarmPoolTtl();
export const _WARM_POOL_TTL_MS = WARM_POOL_TTL_MS;
export const _WARM_MAX_PAGES = 50; // retire after this many pages

/** @type {Map<string, {browser: import('playwright-core').Browser, createdAt: number, pageCount: number}>} */
const _warmPool = new Map();

// Proactive sweep: force-kills stale entries. Interval tracks the TTL so a
// short TTL isn't rounded up to the old fixed 15s (a 5s TTL would otherwise
// hold Chromium for up to 15s), and a long TTL doesn't poll needlessly.
const _WARM_SWEEP_MS = Math.max(1_000, Math.min(15_000, WARM_POOL_TTL_MS || 15_000));
setInterval(() => {
  const now = Date.now();
  for (const [name, entry] of _warmPool) {
    if (now - entry.createdAt > WARM_POOL_TTL_MS) {
      _warmPool.delete(name);
      forceKillChromium(entry.browser).catch(() => {});
    }
  }
}, _WARM_SWEEP_MS).unref();

/**
 * Get a warm browser from the pool (with liveness probe).
 * @param {string} engineName
 * @returns {Promise<{browser: import('playwright-core').Browser, pageCount: number}|null>}
 */
export async function getWarmBrowser(engineName) {
  const entry = _warmPool.get(engineName);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > WARM_POOL_TTL_MS) {
    _warmPool.delete(engineName);
    forceKillChromium(entry.browser).catch(() => {});
    return null;
  }
  if (entry.pageCount >= _WARM_MAX_PAGES) {
    _warmPool.delete(engineName);
    forceKillChromium(entry.browser).catch(() => {});
    return null;
  }
  entry.pageCount++;
  // Take ownership: remove from pool so concurrent callers don't get the same browser
  _warmPool.delete(engineName);
  // Liveness probe: newContext() exercises the live pipe; catches dead AND zombie states
  let probeCtx;
  try {
    probeCtx = await entry.browser.newContext();
  } catch {
    await forceKillChromium(entry.browser).catch(() => {});
    return null; // fall through to fresh launch
  }
  await probeCtx.close().catch(() => {});
  return { browser: entry.browser, pageCount: entry.pageCount };
}

/**
 * Return a browser to the warm pool.
 * @param {string} engineName
 * @param {import('playwright-core').Browser} browser
 * @param {number} [pageCount] Pages this browser has already served.
 *   why carried in: getWarmBrowser removes the entry from the pool the instant it
 *   hands the browser out, and returnToPool is the only thing that puts an entry
 *   back. When this defaulted to a hardcoded 0, every pooled entry entered with
 *   pageCount 0, `entry.pageCount >= _WARM_MAX_PAGES` could never be true, and the
 *   retirement branch above was unreachable — while the runner's log printed
 *   "page 1/50" on every single reuse. The counter now survives the round trip.
 */
export function returnToPool(engineName, browser, pageCount = 0) {
  // TTL 0 = pooling disabled. Kill immediately rather than parking Chromium
  // for the sweep interval — the whole point of the knob is freeing the RAM now.
  if (WARM_POOL_TTL_MS === 0) {
    forceKillChromium(browser).catch(() => {});
    return;
  }
  const existing = _warmPool.get(engineName);
  if (existing) {
    // Retire old — don't stack two browsers for same engine
    forceKillChromium(existing.browser).catch(() => {});
  }
  _warmPool.set(engineName, { browser, createdAt: Date.now(), pageCount });
}

/**
 * Close all warm-pool browsers and clear the pool.
 * Called on CLI exit to prevent orphaned Chromium from keeping Node alive.
 */
export async function closeWarmPool() {
  const entries = [..._warmPool.values()];
  _warmPool.clear();
  await Promise.allSettled(
    entries.map(async (e) => {
      await forceKillChromium(e.browser).catch(() => {});
    }),
  );
}

/** Test-only: get pool size */
export function _getPoolSize() {
  return _warmPool.size;
}

/** Test-only: get warm pool entries for diagnostics */
export function _getWarmPoolEntries() {
  return [..._warmPool.entries()];
}

/** Test-only: get warm pool map for diagnostics */
export function _getWarmPool() {
  return _warmPool;
}

/**
 * Clear the warm pool. With `engineName`, drops only that engine's entry —
 * callers evicting one broken browser must not also discard a healthy warm
 * browser belonging to a different engine. Omit the arg to clear everything
 * (test-only / force-drain).
 * @param {string} [engineName]
 */
export function _clearPool(engineName) {
  if (engineName === undefined) {
    _warmPool.clear();
    return;
  }
  _warmPool.delete(engineName);
}

// ─── LEGACY BATCH POOL (for --batch mode) ──────────────────────────────────────

let _poolBrowser = null;
let _poolInterface = null;
// Contexts borrowed but not yet returned — swept (and force-killed if hung) on
// pool shutdown so an unreturned context can't orphan Chromium (GAP-7).
const _activeContexts = new Set();

// SEC-AUDIT GAP-7: a borrowed context that is never returned leaks Chromium memory
// against the 2.7GB budget. The only call site (cli-handlers.mjs batch path) returns
// from a `finally`, which never runs if extractFromContext hangs — so the timer is
// the backstop, not the primary mechanism. Deleted by 2fc5c8e (the browser.mjs split);
// tests/browser-pool.test.mjs still pinned it and was the thing that caught it.
export const POOL_CONTEXT_TIMEOUT_MS = 120_000;

// FL-16: bound pool close with forceKill fallback
const POOL_CLOSE_TIMEOUT_MS = 10_000;
const POOL_KILL_GRACE_MS = 1_000; // why: the graceful close already hung 10s — one short grace, not another 5s
export { POOL_CLOSE_TIMEOUT_MS }; // pin reads this to inject short timeout for deadline branch

// why: both pool close sites need the same bound, and the deadline timer must
// be cleared or it holds the event loop on the fast-close path (FL-16).
// timeoutMs is a PARAMETER, not the constant, so the pin can drive the kill
// branch in milliseconds instead of 10s (see the closeTimeoutMs option above).
async function _closePoolBrowser(browser, timeoutMs = POOL_CLOSE_TIMEOUT_MS) {
  let timer;
  let closed;
  try {
    closed = await Promise.race([
      browser.close().then(
        () => true,
        () => false,
      ),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
        timer.unref?.(); // the deadline timer must not keep the event loop alive
      }),
    ]);
  } finally {
    clearTimeout(timer); // disarm on both resolve and reject paths
  }
  if (!closed) {
    await forceKillChromium(browser, POOL_KILL_GRACE_MS).catch(() => {}); // why: graceful close hung — SIGKILL the process group
  }
  return closed;
}

// why: mutex prevents borrow() race during close+re-launch. Without this,
// two concurrent borrows could both see a stale _poolBrowser, or one could
// borrow while the other is closing it.
function _createMutex() {
  let _lock = Promise.resolve();
  return {
    /** Run fn exclusively — queued behind any prior holder. */
    run: (fn) => {
      const next = _lock.then(() => fn());
      _lock = next.catch(() => {});
      return next;
    },
  };
}

/**
 * Create a browser pool that reuses one Chromium instance with incognito contexts.
 * Pool manages its own browser lifecycle — bypasses launchScrape() entirely.
 * Pool only activates when tier is explicitly balanced or heavy (not auto).
 * Proxy rotation is NOT supported in pooled mode (single --proxy-server at launch).
 * @param {Object} [opts] - Pool options
 * @param {string} [opts.proxy] - Proxy URL (applied to browser launch, NOT rotatable)
 * @param {number} [opts.maxUrls=50] - Restart browser after this many URLs (prevents memory leak)
 * @returns {Object} Pool with { borrow, return, close }
 */
export async function createBrowserPool(opts = {}) {
  if (_poolInterface) return _poolInterface;
  const { proxy, maxUrls = 50, closeTimeoutMs = POOL_CLOSE_TIMEOUT_MS } = opts;
  const signal = getAbortSignal();
  if (signal.aborted) throw new DOMException('Shutdown signal received', 'AbortError');

  // why: balanced base flags — pool supports both balanced and heavy tiers via extractFromContext opts
  const baseFlags = [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS];

  const { engines } = await buildBrowserEngines(baseFlags, proxy || null);
  const mutex = _createMutex();
  let _urlCount = 0;
  let _lastRestartAttempt = 0;
  const RESTART_COOLDOWN_MS = 5000; // ponytail: 5s cooldown between restart attempts

  // why: launch helper — extracted so borrow() can re-launch after TTL restart
  // ponytail: bypasses withBrowserAdmission — batch pool is single-flight (mutex),
  // so there is no concurrent admission check to serialize against.
  async function _launchBrowser() {
    for (const engine of engines) {
      try {
        const browserInstance = await engine.launch();
        _trackBrowser(browserInstance);
        _poolBrowser = browserInstance;

        // why: crash detection — sets _poolBrowser to null so borrow() fails fast.
        // Only null the pool reference when THIS browser is the pooled one — an old
        // browser's late 'disconnected' event must never clobber a newly launched
        // healthy browser that took its place.
        browserInstance.on('disconnected', () => {
          _untrackBrowser(browserInstance);
          if (_poolBrowser === browserInstance) _poolBrowser = null;
        });

        return true;
      } catch (err) {
        console.error(`[pool] ${engine.name} failed: ${redactUrlsInText(err.message)}`);
      }
    }
    return false;
  }

  if (!(await _launchBrowser())) {
    throw new PagehaulError(BROWSER_POOL_EXHAUSTED, 'No browser engine available for pool');
  }

  _poolInterface = {
    /** Borrow an incognito browser context. Throws if pool has crashed. */
    borrow: async () => {
      // why: TTL restart — close browser and re-launch after maxUrls to prevent memory leak.
      // Mutex ensures only one borrow triggers the restart; others wait.
      if (_urlCount >= maxUrls) {
        await mutex.run(async () => {
          // double-check after acquiring lock — another borrow may have already restarted
          if (_urlCount >= maxUrls && _poolBrowser) {
            _untrackBrowser(_poolBrowser);
            await _closePoolBrowser(_poolBrowser, closeTimeoutMs);
            _poolBrowser = null;
            _urlCount = 0;
            if (!(await _launchBrowser())) {
              throw new PagehaulError(
                BROWSER_POOL_RESTART_FAILED,
                'Browser pool failed to restart after TTL',
              );
            }
          }
        });
      }
      if (
        !_poolBrowser ||
        (typeof _poolBrowser.isConnected === 'function' && !_poolBrowser.isConnected())
      ) {
        // why: auto-restart after crash — prevents total batch failure when Chromium OOMs or segfaults.
        // A disconnected browser is treated as absent so we relaunch rather than
        // handing out contexts on a dead browser (liveness before borrow).
        await mutex.run(async () => {
          // Re-check liveness under the lock: another borrow may have already
          // relaunched, or this browser disconnected after the outer check.
          if (
            !_poolBrowser ||
            (typeof _poolBrowser.isConnected === 'function' && !_poolBrowser.isConnected())
          ) {
            // ponytail: cooldown prevents tight restart loop when Chromium consistently fails
            if (Date.now() - _lastRestartAttempt < RESTART_COOLDOWN_MS) {
              throw new PagehaulError(
                BROWSER_POOL_CRASHED,
                'Browser pool crashed, restart cooldown active',
              );
            }
            _lastRestartAttempt = Date.now();
            if (!(await _launchBrowser())) {
              throw new PagehaulError(
                BROWSER_POOL_RESTART_FAILED,
                'Browser pool failed to restart after crash',
              );
            }
          }
        });
      }
      // Guard before handing out a context: the mutex block relaunches when
      // _poolBrowser is absent or disconnected, but defend the contract in case
      // a future edit leaves _poolBrowser null here.
      const browser = _poolBrowser;
      if (!browser) {
        throw new PagehaulError(BROWSER_POOL_EXHAUSTED, 'Browser pool has no browser');
      }
      _urlCount++;
      const context = await browser.newContext({ serviceWorkers: 'block' });
      // GAP-7 backstop: unref'd so it does not hold the Node event loop for an
      // unreaped context, but still closes it after POOL_CONTEXT_TIMEOUT_MS.
      // The _pagehaul_closed flag makes the callback idempotent — return() sets it,
      // so a timer that fires after return() is a no-op (no double-close, no
      // unhandled rejection).
      context._pagehaul_closed = false;
      const timeout = setTimeout(() => {
        if (context._pagehaul_closed) return;
        context._pagehaul_closed = true;
        _activeContexts.delete(context);
        context.close().catch(() => {});
      }, POOL_CONTEXT_TIMEOUT_MS);
      timeout.unref();
      context._pagehaul_timeout = timeout;
      _activeContexts.add(context);
      return context;
    },

    /** Return context (closes it). Browser stays alive. */
    return: async (context) => {
      if (!context) return; // idempotent on null
      if (context._pagehaul_closed) return; // already closed by the backstop timer or a prior return
      context._pagehaul_closed = true;
      // Disarm the backstop timer so it cannot close the context a second time.
      if (context._pagehaul_timeout) clearTimeout(context._pagehaul_timeout);
      _activeContexts.delete(context);
      try {
        await context.close();
      } catch {
        /* intentionally empty: cleanup error non-fatal */
      }
    },

    /** Close the pool browser and clear interface. */
    close: async () => {
      await mutex.run(async () => {
        // Sweep borrowed-but-unreturned contexts with a bounded timeout, escalating
        // to an orphan Chromium kill if any close hangs (GAP-7 shutdown cleanup).
        // Serialized with mutex so a concurrent borrow() cannot launch a new
        // browser while we are closing the old one.
        const active = [..._activeContexts];
        _activeContexts.clear();
        await Promise.allSettled(
          active.map(async (ctx) => {
            ctx._pagehaul_closed = true;
            if (ctx._pagehaul_timeout) clearTimeout(ctx._pagehaul_timeout);
            let closed;
            let sweepTimer;
            try {
              closed = await Promise.race([
                ctx
                  .close()
                  .then(() => true)
                  .catch(() => false),
                new Promise((r) => {
                  sweepTimer = setTimeout(() => {
                    r(false);
                  }, POOL_CLOSE_TIMEOUT_MS);
                  sweepTimer.unref?.();
                }),
              ]);
            } catch {
              closed = false;
            } finally {
              // Clear the sweep timer on both resolve and reject paths so it
              // cannot fire after the race is decided or hold the event loop.
              if (sweepTimer) clearTimeout(sweepTimer);
            }
            if (!closed && _poolBrowser) {
              await forceKillChromium(_poolBrowser, POOL_KILL_GRACE_MS).catch(() => {});
            }
          }),
        );
        try {
          if (_poolBrowser) {
            _untrackBrowser(_poolBrowser);
            await _closePoolBrowser(_poolBrowser, closeTimeoutMs);
          }
        } finally {
          _poolBrowser = null;
          _poolInterface = null;
        }
      });
    },
  };

  return _poolInterface;
}

/**
 * Close the legacy batch pool (separate from warm pool).
 * This is the old browser-pool.mjs pool used for batch scraping.
 * Kept for backward compatibility with scrape.mjs shutdown.
 */
export async function closeBrowserPool() {
  if (_poolInterface) {
    await _poolInterface.close();
  }
}
