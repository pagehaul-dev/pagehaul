// SPDX-License-Identifier: MIT
// ─── BROWSER MODULE (Re-export Facade) ────────────────────────────────────────
// Backward-compatible re-exports from split modules.
// Split modules (all <800 lines):
//   browser-admission.mjs  — Memory-adaptive admission with hysteresis
//   browser-circuit.mjs    — Per-engine circuit breaker
//   browser-pool.mjs       — Warm browser reuse pool
//   browser-lifecycle.mjs  — Force-kill, graceful shutdown, scratch dirs
//   browser-launch.mjs     — Engine building, flags, detection
//   browser-extract.mjs    — Content extraction, SSRF route, stealth
//   browser-runner.mjs     — Orchestration: launch, admission, pool, circuit breaker
//   browser-tiers.mjs      — Tier configs and launchBrowser entry point

// Admission control
export {
  withBrowserAdmission,
  canAdmitBrowser,
  _getMemoryState,
  _setMemoryState,
  _getPendingLaunches,
  _setPendingLaunches,
  _incrementPendingLaunches,
  _decrementPendingLaunches,
} from './browser-admission.mjs';

// Circuit breaker
export {
  checkCircuitBreaker as _checkCircuitBreaker,
  recordBrowserFailure as _recordBrowserFailure,
  recordBrowserSuccess as _recordBrowserSuccess,
  isInfrastructureError as _isInfrastructureError,
  _resetCircuitBreakers,
  _getCircuitBreaker,
} from './browser-circuit.mjs';

// Warm pool
export {
  getWarmBrowser as _getWarmBrowser,
  returnToPool as _returnToPool,
  closeWarmPool,
  _getPoolSize,
  _clearPool,
} from './browser-pool.mjs';

// Lifecycle
export {
  forceKillChromium,
  _createSessionScratch,
  _cleanupSessionScratch,
} from './browser-lifecycle.mjs';

// Launch & detection
export {
  buildBrowserEngines as _buildBrowserEngines,
  _getEffectiveBaseFlags,
  DEFAULT_VIEWPORT,
  CHROMIUM_COMMON_FLAGS,
  CHROMIUM_BALANCED_EXTRA,
  BALANCED_BLOCK_PATTERNS,
  HEAVY_BLOCK_PATTERNS,
  WEBRTC_FLAGS,
} from './browser-launch.mjs';

// Extraction
export { setupSsrfRoute as _setupSsrfRoute, extractFromContext } from './browser-extract.mjs';

// Runner (orchestration)
export { launchScrape, _wrapBrowserError } from './browser-runner.mjs';

// Tier entry point
export { launchBrowser, BROWSER_TIER_CONFIG } from './browser-tiers.mjs';

// Track/untrack (used by cdp.mjs and runner)
import {
  _trackBrowser,
  _untrackBrowser,
  getAbortSignal,
  triggerShutdown,
  _getMemoryState,
  _getActiveBrowserCount,
  _getPendingLaunches,
} from './browser-admission.mjs';
export { _trackBrowser, _untrackBrowser, getAbortSignal, triggerShutdown };

// Warm pool diagnostics
import {
  _getPoolSize,
  _clearPool,
  _WARM_POOL_TTL_MS,
  _WARM_MAX_PAGES,
  _getWarmPool,
} from './browser-pool.mjs';

// Circuit breaker diagnostics
import { _getCircuitBreaker, _resetCircuitBreakers } from './browser-circuit.mjs';

// Batch pool (legacy browser-pool.mjs module, not warm pool)
export { closeBrowserPool } from './browser-pool.mjs';

/**
 * Returns read-only diagnosis snapshot for `pagehaul diagnose`.
 * Schema version: 1
 */
export async function getDiagnosisSnapshot() {
  // Circuit breaker states
  const chromiumCB = _getCircuitBreaker('chromium') || {
    state: 'CLOSED',
    failures: 0,
    lastTrip: 0,
    halfOpenProbeInFlight: false,
  };
  const firefoxCB = _getCircuitBreaker('firefox') || {
    state: 'CLOSED',
    failures: 0,
    lastTrip: 0,
    halfOpenProbeInFlight: false,
  };
  const cdpCB = _getCircuitBreaker('cdp') || {
    state: 'CLOSED',
    failures: 0,
    lastTrip: 0,
    halfOpenProbeInFlight: false,
  };

  // Warm pool entries
  const poolSize = _getPoolSize();
  const warmPoolMap = _getWarmPool();
  const warmPoolEntries = [];
  for (const [name, entry] of warmPoolMap) {
    const ageMs = Date.now() - entry.createdAt;
    const ttlMs = _WARM_POOL_TTL_MS;
    const remainingMs = Math.max(0, ttlMs - ageMs);
    let livenessProbe;
    try {
      const probeCtx = await entry.browser.newContext();
      await probeCtx.close();
      livenessProbe = 'ok';
    } catch {
      livenessProbe = 'failed';
    }
    warmPoolEntries.push({
      engineName: name,
      pageCount: entry.pageCount,
      ageMs,
      ttlMs,
      remainingMs,
      livenessProbe,
    });
  }
  const warmPool = {
    entries: warmPoolEntries,
    livenessProbe: warmPoolEntries.length > 0 ? warmPoolEntries[0].livenessProbe : 'ok',
    ttlMs: _WARM_POOL_TTL_MS,
    maxPages: _WARM_MAX_PAGES,
  };

  // Memory state
  const canAdmit = (await import('./browser-admission.mjs')).canAdmitBrowser();
  const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  const memState = _getMemoryState();

  return {
    schemaVersion: 1,
    circuitBreaker: {
      chromium: {
        state: chromiumCB.state.toLowerCase(),
        failures: chromiumCB.failures,
        lastFailure: chromiumCB.lastTrip,
        halfOpenProbeInFlight: chromiumCB.halfOpenProbeInFlight,
      },
      firefox: {
        state: firefoxCB.state.toLowerCase(),
        failures: firefoxCB.failures,
        lastFailure: firefoxCB.lastTrip,
        halfOpenProbeInFlight: firefoxCB.halfOpenProbeInFlight,
      },
      cdp: {
        state: cdpCB.state.toLowerCase(),
        failures: cdpCB.failures,
        lastFailure: cdpCB.lastTrip,
        halfOpenProbeInFlight: cdpCB.halfOpenProbeInFlight,
      },
    },
    warmPool,
    memory: {
      canAdmit,
      rssMb,
      hysteresis: memState,
    },
    timestamp: Date.now(),
  };
}
