// SPDX-License-Identifier: MIT
// ─── BROWSER POOL ─────────────────────────────────────────────────────────────
// Reuses one Chromium instance with incognito contexts for batch scraping.
// Extracted from browser.mjs — one-directional dependency (pool → browser).

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import {
  getAbortSignal,
  _getEffectiveBaseFlags,
  _buildBrowserEngines,
  _trackBrowser,
  _untrackBrowser,
  CHROMIUM_COMMON_FLAGS,
} from './browser.mjs';

// ─── Browser Pool ─────────────────────────────────────────────────────────────

let _poolBrowser = null;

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
  const { proxy, maxUrls = 50 } = opts;
  const signal = getAbortSignal();
  if (signal.aborted) throw new DOMException('Shutdown signal received', 'AbortError');

  // why: balanced base flags — pool supports both balanced and heavy tiers via extractFromContext opts
  const baseFlags = [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS];
  // ponytail: strip credentials — same as launchScrape
  let poolProxyClean = proxy;
  if (proxy)
    try {
      const pu = new URL(proxy);
      pu.username = '';
      pu.password = '';
      poolProxyClean = pu.href;
    } catch {}
  const launchFlags = proxy ? [...baseFlags, `--proxy-server=${poolProxyClean}`] : baseFlags;

  const { engines, isFirefox } = _buildBrowserEngines(launchFlags);
  const mutex = _createMutex();
  let _urlCount = 0;

  // why: rebrowser-patches applied once at pool creation (same as launchScrape)
  // SEC-041: version allowlist prevents supply-chain RCE via compromised rebrowser-patches.
  if (!isFirefox) {
    try {
      const _rpPkg = require('rebrowser-patches/package.json');
      const SAFE_VERSIONS = ['1.0.19'];
      if (!SAFE_VERSIONS.includes(_rpPkg.version)) {
        console.warn?.(
          `[pool] rebrowser-patches v${_rpPkg.version} not in allowlist (${SAFE_VERSIONS.join(',')}) — skipping`,
        );
      } else {
        execFileSync(
          process.execPath,
          [
            require.resolve('rebrowser-patches/scripts/patcher.js'),
            'patch',
            '--packageName',
            'playwright-core',
          ],
          { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', timeout: 15000 },
        );
      }
    } catch (e) {
      console.warn?.('[pagehaul] rebrowser-patches failed (non-fatal):', e.message);
    }
  }

  // why: launch helper — extracted so borrow() can re-launch after TTL restart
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
    throw new Error('No browser engine available for pool');
  }

  return {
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
            } catch {}
            _poolBrowser = null;
            _urlCount = 0;
            if (!(await _launchBrowser())) {
              throw new Error('Browser pool failed to restart after TTL');
            }
          }
        });
      }
      if (!_poolBrowser) {
        // why: auto-restart after crash — prevents total batch failure when Chromium OOMs or segfaults
        await mutex.run(async () => {
          if (!_poolBrowser) {
            _urlCount = 0;
            if (!(await _launchBrowser())) {
              throw new Error('Browser pool crashed and failed to restart');
            }
          }
        });
        if (!_poolBrowser) throw new Error('Browser pool crashed and failed to restart');
      }
      // ponytail: counter inside mutex-protected path — prevents TOCTOU between
      // count check and context creation if borrows overlap at TTL boundary
      await mutex.run(async () => {
        _urlCount++;
      });
      return _poolBrowser.createIncognitoBrowserContext();
    },
    /** Return (close) a borrowed context. Idempotent, safe to call with null. */
    return: async (ctx) => {
      if (ctx) {
        try {
          await ctx.close();
        } catch {}
      }
    },
    /** Close the shared browser instance. Idempotent. */
    close: async () => {
      if (_poolBrowser) {
        _untrackBrowser(_poolBrowser);
        try {
          await _poolBrowser.close();
        } catch {}
        _poolBrowser = null;
      }
    },
  };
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
    } catch {}
    _poolBrowser = null;
  }
}
