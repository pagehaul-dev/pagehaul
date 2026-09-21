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
export {
  setupSsrfRoute as _setupSsrfRoute,
  captureScreenshot as _captureScreenshot,
  cleanupServiceWorkers as _cleanupServiceWorkers,
  extractFromContext,
} from './browser-extract.mjs';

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
} from './browser-admission.mjs';
export { _trackBrowser, _untrackBrowser, getAbortSignal, triggerShutdown };

// Batch pool (legacy browser-pool.mjs module, not warm pool)
export { closeBrowserPool } from './browser-pool.mjs';
