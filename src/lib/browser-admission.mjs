// SPDX-License-Identifier: MIT
// ─── Browser State & Admission Control ────────────────────────────────────────
// Memory-adaptive admission with hysteresis (90%/95%/85%), active browser tracking, abort signal
import * as os from 'node:os';
import { MEMORY_PRESSURE_RSS_THRESHOLD } from './constants.mjs';

/** @type {'normal' | 'pressure' | 'critical'} */
let _memoryState = 'normal';

const _MEM_PRESSURE_RATIO = 0.9; // ≥90% RSS → stop admitting
const _MEM_CRITICAL_RATIO = MEMORY_PRESSURE_RSS_THRESHOLD; // ≥95% RSS → critical
const _MEM_RECOVERY_RATIO = 0.85; // ≤85% RSS → resume admitting

let _admissionLock = Promise.resolve();
let _pendingLaunches = 0;

// ─── Active Browser Tracking & Shutdown ──────────────────────────────────────
const _activeBrowsers = new Set();
const _abortCtrl = new AbortController();

// Lazy import to avoid circular dependency with browser-lifecycle.mjs
let _forceKillChromium = null;
async function _getForceKillChromium() {
  if (!_forceKillChromium) {
    const mod = await import('./browser-lifecycle.mjs');
    _forceKillChromium = mod.forceKillChromium;
  }
  return _forceKillChromium;
}

// Lazy import to avoid circular dependency with browser-pool.mjs
let _warmPoolModule = null;
async function _getWarmPoolModule() {
  if (!_warmPoolModule) {
    _warmPoolModule = await import('./browser-pool.mjs');
  }
  return _warmPoolModule;
}

/**
 * Drain the warm browser pool — force-kill all pooled browsers and clear the pool.
 * Called when memory pressure reaches critical state to prevent OOM.
 */
async function drainWarmPool() {
  const warmPoolMod = await _getWarmPoolModule();
  if (warmPoolMod._getPoolSize && warmPoolMod._getPoolSize() > 0) {
    await warmPoolMod.closeWarmPool();
  }
}

/** @returns {AbortSignal} Current abort signal — checked by launchScrape */
export function getAbortSignal() {
  return _abortCtrl.signal;
}

export function _trackBrowser(b) {
  _activeBrowsers.add(b);
}

export function _untrackBrowser(b) {
  _activeBrowsers.delete(b);
}

/**
 * Trigger shutdown: abort in-flight requests, force-close active browsers.
 * Call this from the CLI signal handler instead of process.exit().
 * @param {Function} [logFn] - Logger for shutdown messages
 */
export async function triggerShutdown(logFn = (msg) => console.error(msg)) {
  if (!_abortCtrl.signal.aborted) {
    _abortCtrl.abort();
  }
  if (_activeBrowsers.size > 0) {
    logFn(`[pagehaul] closing ${_activeBrowsers.size} active browser(s)...`);
    const forceKillChromium = await _getForceKillChromium();
    // Snapshot so a late registration during the loop can't be skipped, then await
    // every kill (allSettled so one failure doesn't orphan the rest) before clearing
    // the set — a browser stays tracked until its kill has finished.
    const browsers = [..._activeBrowsers];
    await Promise.allSettled(browsers.map(async (b) => forceKillChromium(b)));
    for (const b of browsers) _activeBrowsers.delete(b);
  }
}

/**
 * Serialize the admission CHECK only — NOT the launch itself.
 * The reservation counter (_pendingLaunches) is incremented INSIDE the lock
 * so every subsequent check sees it.
 * @param {Function} fn - synchronous check+reserve (no awaits)
 */
export async function withBrowserAdmission(fn) {
  const run = _admissionLock.then(fn);
  _admissionLock = run.then(
    () => {},
    () => {},
  );
  return run;
}

/**
 * Check if a new browser-tier job can be admitted.
 * Uses hysteresis: enter pressure at 90%, recover at 85%.
 * Proactively drains warm pool when entering pressure/critical to prevent OOM.
 * @param {number} [totalMB] - Total device RAM in MB (default: os.totalmem())
 * @param {Object} [state] - External state for testing (activeBrowsers, pendingLaunches)
 * @returns {boolean} true if admission is allowed
 */
export function canAdmitBrowser(totalMB, state = {}) {
  // why: process.constrainedMemory() returns 0 when unconstrained (not undefined),
  // and can exceed os.totalmem() when a cgroup exists with no limit set (e.g.
  // UINT64_MAX). A bare `? : osTotal` would compute effectiveTotalMB = 0 and refuse
  // every browser launch on unconstrained hosts. The bounded ternary below picks the
  // cgroup limit only when it is strictly below physical RAM; otherwise physical RAM
  // is the ceiling — which is also the correct default when the API is absent.
  const osTotal = os.totalmem();
  const constrained =
    typeof process.constrainedMemory === 'function' ? process.constrainedMemory() : 0;
  const effectiveBytes = constrained > 0 && constrained < osTotal ? constrained : osTotal;
  const effectiveTotalMB = totalMB ?? Math.round(effectiveBytes / 1048576);
  const activeBrowsers = state.activeBrowsers ?? _activeBrowsers.size; // why: the census lives in THIS module (Set at :16) — a defaulted 0 admits browsers the RAM budget cannot hold (FL-15); the explicit override still wins for tests
  const pendingLaunches = state.pendingLaunches ?? _pendingLaunches;
  // Chromium children ~300MB each (conservative, heavy tier ≈350MB)
  const rssMB = process.memoryUsage().rss / 1024 / 1024 + (activeBrowsers + pendingLaunches) * 300;
  const ratio = rssMB / effectiveTotalMB;

  // why this ordering: the state machine lagged by one call. From `normal`,
  // ratio >= _MEM_PRESSURE_RATIO only set `pressure`, and the `pressure -> critical`
  // transition was evaluated on the NEXT call — so the FIRST admission decision taken
  // at >=95% RSS returned `true` (measured: ratios 0.90 / 0.93 / 0.96 / 1.00 all admitted
  // on call 1). With one browser at ~282MB a single overshoot crosses the critical line
  // on its own. Judge this call by its OWN ratio; the thresholds and the hysteresis
  // (drain at 90%, safety-net drain at 95%, recover at 85%) are unchanged.
  if (ratio >= _MEM_CRITICAL_RATIO) {
    _memoryState = 'critical';
    // Drain warm pool at 95% as safety net
    drainWarmPool().catch(() => {});
  } else if (ratio <= _MEM_RECOVERY_RATIO) {
    _memoryState = 'normal';
  } else if (_memoryState === 'normal' && ratio >= _MEM_PRESSURE_RATIO) {
    _memoryState = 'pressure';
    // Proactively drain warm pool at 90% to prevent OOM
    drainWarmPool().catch(() => {});
  }
  return _memoryState !== 'critical';
}

export function _getMemoryState() {
  return _memoryState;
}

export function _setMemoryState(s) {
  _memoryState = s;
}

// Live-binding accessors for testability
export function _getActiveBrowserCount() {
  return _activeBrowsers.size;
}

export function _getPendingLaunches() {
  return _pendingLaunches;
}

export function _setPendingLaunches(n) {
  _pendingLaunches = n;
}

export function _incrementPendingLaunches() {
  _pendingLaunches++;
}

export function _decrementPendingLaunches() {
  _pendingLaunches--;
}
