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
  _WARM_MAX_PAGES,
  _clearPool,
  _getWarmPool,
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
  releaseHalfOpenProbe,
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
    rotateUA,
    session,
    blockWebrtc,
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
    let browser,
      context,
      warmPages = 0,
      probeAcquired = false,
      scratchBound = false;
    try {
      if (!checkCircuitBreaker(engine.name)) {
        _browserLog.warn(`${engine.name} circuit breaker OPEN — skipping`);
        continue;
      }
      // checkCircuitBreaker returned true: either CLOSED (no latch taken) or this
      // call admitted a HALF_OPEN probe (took the latch). Only this call may
      // release it — a rejected concurrent caller must never clear another's latch.
      probeAcquired = true;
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
          warmPages = warmEntry.pageCount;
          _browserLog.info(
            `${engine.name} reusing warm browser (page ${warmPages}/${_WARM_MAX_PAGES})`,
          );
        } else {
          // Serialize admission CHECK+RESERVE — launch itself stays outside the lock
          await withBrowserAdmission(() => {
            if (!canAdmitBrowser())
              throw new PagehaulError(TIER_EXCEEDED, 'Memory pressure — cannot admit browser');
            _incrementPendingLaunches();
          });
          let launchErr;
          try {
            browser = await engine.launch();
            _trackBrowser(browser);
            // Bind the scratch to the browser, not the scrape — a success
            // parks this browser in the warm pool and it keeps writing to
            // this TMPDIR until forceKillChromium reaps it.
            _bindSessionScratch(browser, scratchDir);
            scratchBound = true;
          } catch (err) {
            launchErr = err;
          }
          // Decrement exactly once, even if launch threw (the old catch + bare
          // call double-decremented on error). Throws after decrementing so the
          // counter stays balanced and the caller sees the original error.
          _decrementPendingLaunches();
          if (launchErr) throw launchErr;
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
        rotateUA,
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
        _returnToPool(engine.name, browser, warmPages);
      }
      // Warm-pool reuse never bound this scrape's scratchDir to a browser, so nothing
      // else will reap it. Fresh launches bind scratch (kept alive by the pooled
      // browser); session browsers are reaped in the finally below.
      if (!scratchBound && !session) _cleanupSessionScratch(scratchDir);
      return content;
    } catch (err) {
      // SEC: only check raceSignal.aborted (set by tier race cancel) and AbortError.
      // Removed bare /Target closed/ — memory-pressure kills produce this error too,
      // and those ARE infrastructure failures that must trip the circuit breaker.
      const isAbort = signal?.aborted || raceSignal?.aborted || err?.name === 'AbortError';
      // Abort (incl. shutdown signal) and TIER_EXCEEDED are not engine faults —
      // failing over would launch Chromium needlessly. Teardown what we own first,
      // then rethrow so the caller sees the original error code.
      if (isAbort || err?.code === TIER_EXCEEDED) {
        if (browser && !session) {
          const pooled = _getWarmPool().get(engine.name);
          if (pooled && pooled.browser === browser) {
            _clearPool(engine.name);
          }
          _untrackBrowser(browser);
          await forceKillChromium(browser).catch(() => {});
        }
        if (!scratchBound && !session) _cleanupSessionScratch(scratchDir);
        throw err;
      }
      _browserLog.error(`${engine.name} failed: ${redactUrlsInText(err.message)}`, {
        url: redactUrl(url),
      });
      // SEC: only trip circuit breaker on infrastructure failures (OOM, crash, timeout)
      if (isInfrastructureError(err)) recordBrowserFailure(engine.name);
      // CONTENT_BLOCKED (captcha refusal) is a verdict, not an infrastructure failure.
      // Propagate immediately — don't fall back to next engine or retry.
      // Reap the scratch dir when nothing else owns it (warm path: scratchBound=false;
      // session browsers are reaped in the finally block).
      if (err?.code === 'CONTENT_BLOCKED') {
        if (!scratchBound && !session) _cleanupSessionScratch(scratchDir);
        throw err;
      }
      // On error, evict warm browser for this engine (it's broken).
      // why per-engine: clearing the whole pool here would also discard a
      // healthy warm browser belonging to a different engine (e.g. a Chromium
      // crash evicting a warm Firefox) — the pool is keyed by engine name.
      if (browser && !session) {
        const pooled = _getWarmPool().get(engine.name);
        if (pooled && pooled.browser === browser) {
          _clearPool(engine.name);
        }
        _untrackBrowser(browser);
        await forceKillChromium(browser).catch(() => {});
      }
      if (idx < engines.length - 1) {
        _browserLog.warn(`${engine.name} failed, trying ${engines[idx + 1].name} fallback...`);
      }
      if (idx === engines.length - 1) {
        // Last engine failed: this scratchDir was never bound (warm path)
        // or its browser is dead (fresh path, already reaped by forceKillChromium).
        // Reap it only when nothing else owns it.
        if (!scratchBound && !session) _cleanupSessionScratch(scratchDir);
        throw wrapBrowserError(err);
      }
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
      // A HALF_OPEN probe must release its latch on EVERY exit, which is why
      // this is in the finally and not the catch. Only recordBrowserSuccess
      // (deletes the entry) and recordBrowserFailure clear the latch; a
      // non-infrastructure error — CONTENT_BLOCKED, a navigation refusal — or
      // an early `continue` records neither, and the latch stayed set, so
      // checkCircuitBreaker returned false forever and this healthy engine was
      // reported as BROWSER_UNAVAILABLE / "No browser installed".
      if (probeAcquired) releaseHalfOpenProbe(engine.name);
      // Scratch is NOT reaped here. scratchDir/sessionEnv are built once before
      // the loop, so every engine shares one TMPDIR — cleaning it in this
      // per-iteration finally deleted the dir a LATER engine was about to
      // launch with (reached whenever `continue` fires at the circuit-breaker
      // check, or after an engine fails and falls through to the next one).
      // Chromium with a vanished TMPDIR dies with SIGILL, "Creating shared
      // memory in /tmp/pagehaul-*/... failed". A launched browser's scratch is
      // reaped by forceKillChromium, the one kill chokepoint; the unlaunched
      // case is reaped once after the loop.
    }
  }

  // No engine ran to completion, so no browser ever bound this scratch.
  _cleanupSessionScratch(scratchDir);

  // Catch: no engines available (null selectBrowser + no env path)
  throw new PagehaulError(
    BROWSER_UNAVAILABLE,
    'No browser installed — install Chromium: pagehaul browser-install',
  );
}

// Re-export wrapBrowserError for tests
export { wrapBrowserError as _wrapBrowserError };
