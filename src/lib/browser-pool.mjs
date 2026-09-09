// SPDX-License-Identifier: MIT
// ─── BROWSER POOL ─────────────────────────────────────────────────────────────
// Reuses one Chromium instance with incognito contexts for batch scraping.
// Extracted from browser.mjs — one-directional dependency (pool → browser).

import {
  getAbortSignal,
  _getEffectiveBaseFlags,
  _buildBrowserEngines,
  _trackBrowser,
  _untrackBrowser,
  CHROMIUM_COMMON_FLAGS,
} from './browser.mjs';
import {
  PagehaulError,
  BROWSER_POOL_EXHAUSTED,
  BROWSER_POOL_RESTART_FAILED,
  BROWSER_POOL_CRASHED,
} from './errors.mjs';

// ─── Browser Pool ─────────────────────────────────────────────────────────────

let _poolBrowser = null;
let _poolInterface = null;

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
  const { proxy, maxUrls = 50 } = opts;
  const signal = getAbortSignal();
  if (signal.aborted) throw new DOMException('Shutdown signal received', 'AbortError');

  // why: balanced base flags — pool supports both balanced and heavy tiers via extractFromContext opts
  const baseFlags = [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS];

  const { engines } = _buildBrowserEngines(baseFlags, proxy || null);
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

        // why: crash detection — sets _poolBrowser to null so borrow() fails fast
        browserInstance.on('disconnected', () => {
          _untrackBrowser(browserInstance);
          _poolBrowser = null;
        });

        return true;
      } catch (err) {
        console.error(`[pool] ${engine.name} failed: ${err.message}`);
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
            try {
              await _poolBrowser.close();
            } catch {
              /* intentionally empty: cleanup error non-fatal */
            }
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
      if (!_poolBrowser) {
        // why: auto-restart after crash — prevents total batch failure when Chromium OOMs or segfaults
        await mutex.run(async () => {
          if (!_poolBrowser) {
            // ponytail: cooldown prevents tight restart loop when Chromium consistently fails
            if (Date.now() - _lastRestartAttempt < RESTART_COOLDOWN_MS) {
              throw new PagehaulError(
                BROWSER_POOL_CRASHED,
                'Browser pool crashed, restart cooldown active',
              );
            }
            _lastRestartAttempt = Date.now();
            _urlCount = 0;
            if (!(await _launchBrowser())) {
              throw new PagehaulError(
                BROWSER_POOL_CRASHED,
                'Browser pool crashed and failed to restart',
              );
            }
          }
        });
        if (!_poolBrowser)
          throw new PagehaulError(
            BROWSER_POOL_CRASHED,
            'Browser pool crashed and failed to restart',
          );
      }
      // ponytail: counter inside mutex-protected path — prevents TOCTOU between
      // count check and context creation if borrows overlap at TTL boundary
      await mutex.run(async () => {
        _urlCount++;
      });
      const ctx = await _poolBrowser.newContext();
      // SEC-AUDIT: track borrowed contexts for cleanup (GAP-7)
      const timeout = setTimeout(() => {
        ctx.close().catch(() => {});
      }, 120_000); // 2-minute safety net
      // Attach timeout to context for cleanup on return
      ctx._pagehaul_timeout = timeout;
      return ctx;
    },
    /** Return (close) a borrowed context. Idempotent, safe to call with null. */
    return: async (ctx) => {
      if (ctx) {
        // SEC-AUDIT: clear cleanup timeout on proper return (GAP-7)
        if (ctx._pagehaul_timeout) clearTimeout(ctx._pagehaul_timeout);
        try {
          await ctx.close();
        } catch {
          /* intentionally empty: cleanup error non-fatal */
        }
      }
    },
    /** Close the shared browser instance. Idempotent. ponytail: mutex prevents borrow() race during close. */
    close: async () => {
      await mutex.run(async () => {
        if (_poolBrowser) {
          _untrackBrowser(_poolBrowser);
          try {
            await _poolBrowser.close();
          } catch {
            /* intentionally empty: cleanup error non-fatal */
          }
          _poolBrowser = null;
        }
      });
    },
  };
  return _poolInterface;
}

/**
 * Close all pooled browsers. Integrates with existing signal handler.
 * Idempotent — safe to call multiple times.
 */
export async function closeBrowserPool() {
  if (_poolBrowser) {
    _untrackBrowser(_poolBrowser);
    try {
      await _poolBrowser.close();
    } catch {
      /* intentionally empty: cleanup error non-fatal */
    }
    _poolBrowser = null;
  }
  _poolInterface = null;
}
