// SPDX-License-Identifier: MIT
// ─── Browser Runner (launchScrape) ────────────────────────────────────────────
// Orchestrates engine launch, admission, warm pool, circuit breaker, extraction

import { buildBrowserEngines as _buildBrowserEngines } from './browser-launch.mjs';
import {
  withBrowserAdmission,
  _incrementPendingLaunches,
  _decrementPendingLaunches,
  canAdmitBrowser,
  _trackBrowser,
  _untrackBrowser,
  getAbortSignal,
} from './browser-admission.mjs';
import {
  getWarmBrowser as _getWarmBrowser,
  returnToPool as _returnToPool,
  _clearPool,
} from './browser-pool.mjs';
import {
  forceKillChromium,
  _createSessionScratch,
  _cleanupSessionScratch,
  _bindSessionScratch,
} from './browser-lifecycle.mjs';
import {
  checkCircuitBreaker,
  recordBrowserFailure,
  recordBrowserSuccess,
  isInfrastructureError,
} from './browser-circuit.mjs';
import { extractFromContext, wrapBrowserError } from './browser-extract.mjs';
import { createLogger } from './logger.mjs';
import { PagehaulError, TIER_EXCEEDED, BROWSER_UNAVAILABLE } from './errors.mjs';
import { redactUrl, redactUrlsInText } from './ssrf.mjs';

const _browserLog = createLogger({ module: 'browser-runner' });

/**
 * Launch a scrape using browser tier engines.
 * Handles admission, warm pool, circuit breaker, fallback engines, session management.
 * @param {string} url
 * @param {Object} _opts
 * @returns {Promise<string>} HTML content
 */
export async function launchScrape(url, _opts) {
  const {
    flags,
    waitUntil,
    timeout,
    blockPatterns,
    proxy,
    customHeaders,
    screenshot,
    noRotateUA,
    session,
    blockWebrtc,
    canvasNoise,
    solveCf,
    captureXhr,
    xhrResults,
    tier, // forwarded to extractFromContext — gates challenge auto-recovery
    signal: raceSignal,
  } = _opts;

  // Signal check — reject early if shutdown was signaled during escalation
  const signal = getAbortSignal();
  if (signal.aborted) throw new DOMException('Shutdown signal received', 'AbortError');

  // Proxy via Playwright API (works for both Chromium and Firefox)
  let launchFlags = [...flags];
  if (blockWebrtc) {
    const { WEBRTC_FLAGS } = await import('./browser-launch.mjs');
    launchFlags = [...launchFlags, ...WEBRTC_FLAGS];
  }

  // Per-session TMPDIR — isolates Chrome's temp writes
  const scratchDir = _createSessionScratch();
  const sessionEnv = scratchDir ? { ...process.env, TMPDIR: scratchDir } : null;

  const { engines } = await _buildBrowserEngines(launchFlags, proxy || null, sessionEnv);

  for (let idx = 0; idx < engines.length; idx++) {
    const engine = engines[idx];
    let browser, context;
    let pooled = false;
    try {
      if (!checkCircuitBreaker(engine.name)) {
        _browserLog.warn(`${engine.name} circuit breaker OPEN — skipping`);
        continue;
      }
      if (session) {
        // Persistent context — preserves cookies/localStorage across scrapes
        const { getSessionDir, markSessionActive } = await import('./session.mjs');
        const userDataDir = getSessionDir(session);
        // Register BEFORE Chromium launch — multi-second launch is an async gap
        // where the server sweep timer could fire and delete the dir.
        markSessionActive(session);
        if (!engine.launchPersistentContext) {
          _browserLog.warn(`${engine.name} doesn't support persistent context, skipping`);
          continue;
        }
        context = await engine.launchPersistentContext(userDataDir);
      } else {
        // Warm-browser reuse — gate on existing hysteresis system.
        // Two checks, two jobs: this one is a pre-filter that skips the warm lookup
        // (whose liveness probe is a real newContext() round trip) when memory is
        // already critical; the one below is authoritative and runs under the
        // admission lock. Do not "simplify" this into a single call.
        const warmEntry = canAdmitBrowser() ? await _getWarmBrowser(engine.name) : null;
        if (warmEntry) {
          browser = warmEntry.browser;
          _browserLog.info(
            `${engine.name} reusing warm browser (page ${warmEntry.pageCount}/${50})`,
          );
        } else {
          // Serialize admission CHECK+RESERVE — launch itself stays outside the lock
          await withBrowserAdmission(() => {
            if (!canAdmitBrowser())
              throw new PagehaulError(TIER_EXCEEDED, 'Memory pressure — cannot admit browser');
            _incrementPendingLaunches();
          });
          try {
            browser = await engine.launch();
            _trackBrowser(browser);
            // Bind the scratch to the browser, not the scrape — a success
            // parks this browser in the warm pool and it keeps writing to
            // this TMPDIR until forceKillChromium reaps it.
            _bindSessionScratch(browser, scratchDir);
          } finally {
            _decrementPendingLaunches();
          }
        }
        // Incognito context isolates cookies/localStorage between scrapes
        context = await browser.newContext({ serviceWorkers: 'block' });
      }

      const extractResult = await extractFromContext(context, url, {
        waitUntil,
        timeout,
        blockPatterns,
        customHeaders,
        screenshot,
        noRotateUA,
        canvasNoise,
        solveCf,
        session,
        captureXhr,
        tier, // gates challenge auto-recovery to browser tiers
        signal: raceSignal,
      });
      const { content } = extractResult;

      // Propagate xhrResults through accumulator if caller passed one
      if (captureXhr && extractResult.xhrResults && xhrResults) {
        xhrResults.push(...extractResult.xhrResults);
      }

      recordBrowserSuccess(engine.name);
      // Warm-browser reuse — return to pool on success instead of closing
      // Only for non-session browsers (session browsers have persistent contexts)
      if (browser && !session) {
        _returnToPool(engine.name, browser);
        pooled = true;
      }
      return content;
    } catch (err) {
      // SEC: only check raceSignal.aborted (set by tier race cancel) and AbortError.
      // Removed bare /Target closed/ — memory-pressure kills produce this error too,
      // and those ARE infrastructure failures that must trip the circuit breaker.
      const isAbort = raceSignal?.aborted || err.name === 'AbortError';
      if (!isAbort) {
        _browserLog.error(`${engine.name} failed: ${redactUrlsInText(err.message)}`, {
          url: redactUrl(url),
        });
        // SEC: only trip circuit breaker on infrastructure failures (OOM, crash, timeout)
        if (isInfrastructureError(err)) recordBrowserFailure(engine.name);
      }
      // On error, evict warm browser for this engine (it's broken).
      // why per-engine: clearing the whole pool here would also discard a
      // healthy warm browser belonging to a different engine (e.g. a Chromium
      // crash evicting a warm Firefox) — the pool is keyed by engine name.
      if (browser && !session) {
        _clearPool(engine.name);
        _untrackBrowser(browser);
        await forceKillChromium(browser).catch(() => {});
      }
      if (idx < engines.length - 1) {
        _browserLog.warn(`${engine.name} failed, trying ${engines[idx + 1].name} fallback...`);
      }
      if (idx === engines.length - 1) throw wrapBrowserError(err);
    } finally {
      // Close context always; browser is either in pool (success) or already killed (error)
      if (context) {
        try {
          await context.close();
        } catch {
          /* intentionally empty: cleanup error non-fatal */
        }
      }
      if (session) {
        try {
          const { markSessionInactive } = await import('./session.mjs');
          markSessionInactive(session); // idempotent — safe if session was never marked
        } catch {
          /* import failure must not skip forceKillChromium below */
        }
        // Session browsers are not pooled — always close
        if (browser) {
          await forceKillChromium(browser);
        }
      }
      // Non-session browsers: success → pool (browser is STILL USING this
      // TMPDIR, so leave it — forceKillChromium reaps it on eviction), error →
      // already killed above which reaped it. Only an unlaunched or never-pooled
      // browser leaves the cleanup to us.
      if (!pooled) _cleanupSessionScratch(scratchDir);
    }
  }

  // Catch: no engines available (null selectBrowser + no env path)
  throw new PagehaulError(
    BROWSER_UNAVAILABLE,
    'No browser installed — install Chromium: pagehaul browser-install',
  );
}

// Re-export wrapBrowserError for tests
export { wrapBrowserError as _wrapBrowserError };
