// SPDX-License-Identifier: MIT
// ─── BROWSER MODULE ─────────────────────────────────────────────────────────
// Tier 2: Chromium + stealth, memory-optimized (~200MB RAM)
// Tier 3: Chromium full, networkidle wait (~350MB RAM)
// ponytail: 1075 lines, above 800 ceiling — split when warm pool / circuit
// breaker / admission control have distinct feature demand

import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
import { validateUrl, redactUrl, validatePath } from './ssrf.mjs';
import { randomUA, DEFAULT_USER_AGENT, matchUAVersion } from './ua.mjs';
import { selectBrowser, detectBrowsers } from './detect.mjs';
import { createLogger } from './logger.mjs';
// why: patchright replaces rebrowser-patches — stealth via Playwright fork, not monkey-patching
import { MAX_BODY_SIZE, BROWSER_LAUNCH_TIMEOUT_MS } from './constants.mjs';
import { detectSoftBlock } from './quality.mjs';
import {
  PagehaulError,
  SSRF_BLOCKED,
  BROWSER_TIMEOUT,
  BROWSER_CRASH,
  BROWSER_UNAVAILABLE,
  MEMORY_LIMIT,
  TIER_EXCEEDED,
} from './errors.mjs';

const _browserLog = createLogger({ module: 'browser' });

// ponytail: module-level constant — avoids rebuilding Set per _buildBrowserEngines() call
const CHROMIUM_ONLY = new Set([
  '--disable-dev-shm-usage',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-sync',
  '--disable-translate',
  '--js-flags=--max-old-space-size=256',
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--site-per-process',
]);

// why: signal handling — module-level AbortController lets the CLI signal shutdown.
// launchScrape() checks abort.signal before each browser operation.
// On SIGINT/SIGTERM, the handler calls triggerShutdown() which aborts in-flight
// requests and force-closes any tracked browser instances.
const _abortCtrl = new AbortController();

/** @returns {AbortSignal} Current abort signal — checked by launchScrape */
export function getAbortSignal() {
  return _abortCtrl.signal;
}

// why: browser registry — tracks active browser instances so the shutdown handler
// can close them even if the `finally` block hasn't reached yet.
const _activeBrowsers = new Set();
let _chromiumVersionLogged = false;

export function _trackBrowser(b) {
  _activeBrowsers.add(b);
  // SEC-AUDIT: log Chromium version at first launch — operator health check baseline
  // why: no staleness check without a version→release-date mapping, but logging enables
  // operators to verify their Chromium version independently
  if (!_chromiumVersionLogged) {
    _chromiumVersionLogged = true;
    try {
      // ponytail: browser.version() is synchronous (returns string, not Promise)
      const v = b.version();
      // SEC-AUDIT: route to stderr — stdout is JSON output for CLI (--format=json)
      // and MCP JSON-RPC. console.info writes to stdout, breaking both contracts.
      console.error(`[browser] Chromium version: ${v}`);
    } catch {
      /* non-fatal — version() may not be available on all browser types */
    }
  }
}
export function _untrackBrowser(b) {
  _activeBrowsers.delete(b);
}

// ─── Memory-Adaptive Admission Control ──────────────────────────────────────
// Source: Crawl4AI MemoryAdaptiveDispatcher, Browserless health-check gate.
// Hysteresis prevents thrashing: three thresholds with different enter/exit bands.
const _MEM_PRESSURE_RATIO = 0.9; // ≥90% RSS → stop admitting new browser tasks
const _MEM_CRITICAL_RATIO = 0.95; // ≥95% RSS → critical
const _MEM_RECOVERY_RATIO = 0.85; // ≤85% RSS → resume admitting

let _memoryState = 'normal'; // normal | pressure | critical

// ─── Admission Serialization ─────────────────────────────────────────────
// why: check-then-act race — 2-3 concurrent scrapes can each pass canAdmitBrowser()
// before any launch completes, exceeding the RSS budget. The reservation counter
// (_pendingLaunches) is incremented INSIDE the lock so every subsequent check sees it.
let _admissionLock = Promise.resolve();
let _pendingLaunches = 0;

/**
 * Serialize the admission CHECK only — NOT the launch itself.
 * Holding the lock across a 1-3s Chromium launch globally serializes all scrapes.
 * The reservation is what makes check-then-act atomic: _pendingLaunches is
 * incremented while the lock is held, so every subsequent check sees it.
 * @param {Function} fn synchronous check+reserve (no awaits)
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
 * @param {number} [totalMB] - Total device RAM in MB (default: 2765 for 2.7GB)
 * @returns {boolean} true if admission is allowed
 */
export function canAdmitBrowser(totalMB = 2765) {
  // ponytail: count Chromium children — process.memoryUsage().rss excludes child processes.
  // ×300MB matches crawl.mjs:464 estimate and is conservative (heavy tier ≈350MB).
  const rssMB =
    process.memoryUsage().rss / 1024 / 1024 + (_activeBrowsers.size + _pendingLaunches) * 300;
  const ratio = rssMB / totalMB;
  if (_memoryState === 'normal') {
    if (ratio >= _MEM_PRESSURE_RATIO) {
      _memoryState = 'pressure';
      // SEC-AUDIT: drain warm pool under pressure — ~200MB reclaimed from idle Chromium.
      for (const [name, entry] of _warmPool) {
        _warmPool.delete(name);
        _untrackBrowser(entry.browser);
        forceKillChromium(entry.browser).catch(() => {});
      }
    }
  } else if (_memoryState === 'pressure') {
    if (ratio >= _MEM_CRITICAL_RATIO) _memoryState = 'critical';
    else if (ratio <= _MEM_RECOVERY_RATIO) _memoryState = 'normal';
  } else if (_memoryState === 'critical') {
    if (ratio <= _MEM_RECOVERY_RATIO) _memoryState = 'normal';
  }
  return _memoryState !== 'critical';
}

// ─── Circuit Breaker (per-engine) ─────────────────────────────────────────
// why: prevents wasting ~200MB per Chromium launch when browser is systematically broken.
// Per-engine Map — Chromium failing doesn't block Firefox fallback.
const _circuitBreakers = new Map();

function checkCircuitBreaker(engineName) {
  const cb = _circuitBreakers.get(engineName);
  if (!cb || cb.state === 'CLOSED') return true;
  if (cb.state === 'OPEN') {
    if (Date.now() - cb.lastTrip > 60_000) {
      cb.state = 'HALF_OPEN';
      cb.halfOpenProbeInFlight = false;
      return true;
    }
    return false;
  }
  // HALF_OPEN: only one probe per engine (prevents thundering herd)
  // ponytail: atomic check-and-set — two concurrent callers both see false,
  // race at an await, then both set true. This guard prevents the second.
  if (cb.halfOpenProbeInFlight) return false;
  cb.halfOpenProbeInFlight = true;
  return true;
}

function recordBrowserFailure(engineName) {
  let cb = _circuitBreakers.get(engineName);
  if (!cb) cb = { state: 'CLOSED', failures: 0, lastTrip: 0, halfOpenProbeInFlight: false };
  cb.failures++;
  if (cb.failures >= 3) {
    cb.state = 'OPEN';
    cb.lastTrip = Date.now();
  }
  _circuitBreakers.set(engineName, cb);
}

function recordBrowserSuccess(engineName) {
  _circuitBreakers.delete(engineName);
}

// why: distinguish infrastructure failures (trip circuit breaker) from content errors (don't trip).
// Content errors like DOM size exceeded, SSRF block, or 'Response too large' indicate the page
// loaded but isn't usable — not that the browser engine is broken.
// why: must match the ACTUAL Chromium crash message 'Target page, context or browser
// has been closed' — the old /target closed/ was a substring mismatch (that phrase
// contains no contiguous 'target closed'), so real crashes never tripped the breaker.
// isAbort() filters intentional closes (raceSignal.abort + AbortError) before this runs.
const _INFRA_ERROR_PATTERNS =
  /timeout|crashed|out of memory|AbortError|Navigation timeout|has been closed|Target (?:page|context)|ERR_TIMED_OUT/i;
function _isInfrastructureError(err) {
  return _INFRA_ERROR_PATTERNS.test(err?.message || '');
}

// test-only exports — underscore prefix matches _trackBrowser convention
export {
  checkCircuitBreaker as _checkCircuitBreaker,
  recordBrowserFailure as _recordBrowserFailure,
  recordBrowserSuccess as _recordBrowserSuccess,
  _isInfrastructureError,
};

// why: live-binding accessors — `export { _pendingLaunches }` snapshots the
// primitive at import time, so tests (and anything else) mutating their local
// copy never touched module state. Getter/setter keeps the counter real.
export function _getPendingLaunches() {
  return _pendingLaunches;
}
export function _setPendingLaunches(n) {
  _pendingLaunches = n;
}

// ─── Warm-Browser Reuse Pool ────────────────────────────────────────────────
// Source: Browserless keep-until grace timers, Crawlee browser retirement.
// Sequential requests to the same engine reuse the live browser instance
// instead of paying ~200MB + ~1s relaunch each time. Retires after N pages
// to prevent RSS creep from Chromium memory leaks.
const _WARM_POOL_TTL_MS = 30_000; // 30s idle before eviction
const _WARM_MAX_PAGES = 50; // retire after this many pages
const _warmPool = new Map(); // engineName → { browser, createdAt, pageCount }

// ponytail: proactive sweep — TTL eviction was lazy (only on _getWarmBrowser).
// 15s interval force-kills stale entries so Chromium doesn't hold memory between scrapes.
setInterval(() => {
  const now = Date.now();
  for (const [name, entry] of _warmPool) {
    if (now - entry.createdAt > _WARM_POOL_TTL_MS) {
      _warmPool.delete(name);
      _untrackBrowser(entry.browser);
      forceKillChromium(entry.browser).catch(() => {});
    }
  }
}, 15_000).unref();

async function _getWarmBrowser(engineName) {
  const entry = _warmPool.get(engineName);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > _WARM_POOL_TTL_MS) {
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
  // ponytail: take-ownership — remove from pool so concurrent callers don't get the same browser
  _warmPool.delete(engineName);
  // F31: liveness probe — newContext() exercises the live pipe; catches dead AND zombie
  // states (tmpdir vanish: process alive, profile gone — isConnected may lie).
  // why newContext not contexts: contexts() returns [] on dead browsers without throwing;
  // newContext() actually communicates with the process and fails on dead/zombie browsers.
  let _probeCtx;
  try {
    _probeCtx = await entry.browser.newContext();
  } catch {
    await forceKillChromium(entry.browser).catch(() => {});
    _untrackBrowser(entry.browser);
    return null; // fall through to fresh launch
  }
  // why: close probe context — it was only a health check, not real work
  await _probeCtx.close().catch(() => {});
  return { browser: entry.browser, pageCount: entry.pageCount };
}

function _returnToPool(engineName, browser) {
  const existing = _warmPool.get(engineName);
  if (existing) {
    // retire old — don't stack two browsers for same engine
    // ponytail: untrack before killing — otherwise _activeBrowsers leaks dead references
    _untrackBrowser(existing.browser);
    forceKillChromium(existing.browser).catch(() => {});
  }
  _warmPool.set(engineName, { browser, createdAt: Date.now(), pageCount: 0 });
}

/**
 * Close all warm-pool browsers and clear the pool.
 * Called on CLI exit path to prevent orphaned Chromium processes from keeping
 * the Node event loop alive. Safe to call multiple times (idempotent).
 * Does NOT affect the batch pool (browser-pool.mjs) or active browsers (_activeBrowsers).
 */
export async function closeWarmPool() {
  const entries = [..._warmPool.values()];
  _warmPool.clear();
  await Promise.allSettled(
    entries.map(async (e) => {
      _untrackBrowser(e.browser);
      await forceKillChromium(e.browser);
    }),
  );
}

// ponytail: tracks browsers mid-graceful-close — second close escalates to SIGKILL immediately.
const _gracefullyClosing = new Set();

/**
 * Force-close a Playwright browser with timeout fallback to SIGKILL.
 * browser.close() can hang if Chromium is unresponsive (OOM, crash, modal dialog).
 * Second concurrent close on the same browser skips graceful entirely → SIGKILL.
 * Uses process-group kill (detached pid) so renderer children don't survive.
 * @param {import('patchright-core').Browser} browser
 * @param {number} [timeoutMs=5000] — ms before fallback kill
 */
async function forceKillChromium(browser, timeoutMs = 5000) {
  const pid = browser.process?.()?.pid;
  // second-close fast path: skip graceful, kill immediately
  if (_gracefullyClosing.has(browser)) {
    _gracefullyClosing.delete(browser);
    if (pid) {
      try {
        // ponytail: process-group kill — detached Chromium spawns children in its own group
        // killing -pid takes out the entire tree (renderers, GPU process, utility)
        if (process.platform === 'win32') {
          const { execFileSync } = await import('node:child_process');
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          process.kill(-pid, 'SIGKILL');
        }
      } catch {
        /* intentionally empty: cleanup error non-fatal */
      }
    }
    return;
  }
  _gracefullyClosing.add(browser);
  try {
    await Promise.race([
      browser.close(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('close timeout')), timeoutMs)),
    ]);
  } catch {
    if (pid) {
      try {
        if (process.platform === 'win32') {
          const { execFileSync } = await import('node:child_process');
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          process.kill(-pid, 'SIGKILL');
        }
      } catch {
        /* intentionally empty: cleanup error non-fatal */
      }
    }
  } finally {
    _gracefullyClosing.delete(browser);
  }
}

/**
 * Trigger shutdown: abort in-flight requests, force-close active browsers.
 * Call this from the CLI signal handler instead of process.exit().
 * @param {Function} [logFn] - Logger for shutdown messages
 */
export function triggerShutdown(logFn = (msg) => _browserLog.error(msg)) {
  if (!_abortCtrl.signal.aborted) {
    _abortCtrl.abort();
  }
  if (_activeBrowsers.size > 0) {
    logFn(`[pagehaul] closing ${_activeBrowsers.size} active browser(s)...`);
    for (const b of _activeBrowsers) {
      forceKillChromium(b).catch(() => {});
    }
    _activeBrowsers.clear();
  }
}

// ponytail: per-session scratch dir — isolates Chromium's /tmp writes per scrape.
// Without this, SIGKILL skips Chrome's temp-file destructor → orphaned files accumulate.
// Browserless documented a 125GB /tmp fill in 2 hours without this.
function _createSessionScratch() {
  try {
    return mkdtempSync(join(tmpdir(), 'pagehaul-'));
  } catch {
    return null;
  }
}
function _cleanupSessionScratch(dir) {
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    /* intentionally empty: cleanup error non-fatal */
  }
}

// why: viewport emulate Android Chrome — sites serve mobile layouts
// (smaller DOM, less JS) which saves RAM on the 2.7GB device.
const DEFAULT_VIEWPORT = { width: 1280, height: 720 };

// why: detection-based browser selection — lazy (runs on first scrape, not module load)
// so the --browser CLI flag can set PAGEHAUL_BROWSER env var before detection runs.
let _detectedBrowser = null;
function getDetectedBrowser() {
  if (_detectedBrowser === null) _detectedBrowser = selectBrowser();
  return _detectedBrowser;
}

// why: lazy CHROMIUM_PATH — resolved on first use, not at import time.
// Only triggered when balanced/heavy tiers need a browser.
function getChromiumPath() {
  const browser = getDetectedBrowser();
  const p =
    browser?.path ||
    process.env.CHROMIUM_PATH ||
    '/data/data/com.termux/files/usr/bin/chromium-browser';
  // ponytail: validate binary exists — avoids cryptic launch failures
  if (!existsSync(p)) {
    console.warn('[pagehaul] Chromium not found — browser tiers will fail');
    return null;
  }
  return p;
}

// why: --no-sandbox is mandatory on Termux/Android (no sandboxing available)
// but on desktop Linux/macOS, the Chromium sandbox provides security isolation.
// We only add --no-sandbox when the platform can't support it.
const CHROMIUM_BASE_FLAGS = [
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-hang-monitor',
  '--disable-prompt-on-repost',
  '--disable-popup-blocking',
  '--disable-sync',
  '--disable-translate',
  '--no-pings',
  '--disable-permissions-api',
  '--disable-3d-apis',
  // ponytail: feature-disable merge — Chromium keeps only the LAST --disable-features flag,
  // so all features disabled by Playwright/patchright must be merged here, not appended separately.
  '--disable-features=VizDisplayCompositor,ThirdPartyStoragePartitioning,HttpsUpgrades,OptimizationHints,Translate,AcceptCHFrame,MediaRouter,ProcessPerSiteUpToMainFrameThreshold,IsolateSandboxedIframes,WebTransport',
  // SEC: --disable-component-update prevents Chromium from writing to system /tmp behind our back.
  // On SIGKILL, Chrome's component updater destructor doesn't run → orphaned files accumulate.
  '--disable-component-update',
  // SEC-AUDIT (BROWSER-16): Service Workers intercept at application layer before
  // Playwright's context.route() — disabling eliminates the SW route-interception bypass
  '--disable-service-worker',
  // Scrapling-style stealth flags — anti-automation-detection hardening
  '--disable-blink-features=AutomationControlled',
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  '--disable-ipc-flooding-protection',
  '--enable-features=TrustTokens,TrustTokensAlwaysAllowIssuance',
  '--start-maximized',
  '--disable-internal-printing',
  '--disable-print-preview',
  '--disable-metrics',
  '--disable-metrics-reporting',
  '--disable-logging',
  '--hide-scrollbars',
  '--mute-audio',
  '--js-flags=--max-old-space-size=256',
  '--site-per-process',
];

// why: detect sandbox support — Termux/Android lacks the kernel features
// needed for Chromium sandboxing. Desktop Linux/macOS sandbox works fine.
function _needsNoSandbox() {
  if (process.platform === 'android') return true;
  // why: explicit Termux check — some Android devices report as 'linux'
  return existsSync('/data/data/com.termux');
}

let _effectiveBaseFlags = null;
export function _getEffectiveBaseFlags() {
  if (_effectiveBaseFlags === null) {
    const needsNoSandbox = _needsNoSandbox();
    _effectiveBaseFlags = needsNoSandbox
      ? ['--no-sandbox', '--disable-setuid-sandbox', ...CHROMIUM_BASE_FLAGS]
      : [...CHROMIUM_BASE_FLAGS];
  }
  return _effectiveBaseFlags;
}

// why: shared Chromium flags — both tiers block new windows and limit disk cache.
// Balanced adds aggressive cache flags for lower RAM on 2.7GB devices.
export const CHROMIUM_COMMON_FLAGS = [
  '--block-new-web-contents',
  '--disk-cache-size=1',
  '--media-cache-size=1',
];

const CHROMIUM_BALANCED_EXTRA = [
  '--disable-default-apps',
  '--aggressive-cache-discard',
  '--disable-cache',
  '--disable-application-cache',
  '--disable-offline-autofill',
  // ponytail: block images at blink engine level — prevents connection establishment entirely
  '--blink-settings=imagesEnabled=false',
];

// why: exported for use by both engine.mjs TIER_FETCH and pool path in scrape.mjs
export const BALANCED_BLOCK_PATTERNS = [
  '**/*.{png,jpg,jpeg,gif,webp,svg,ico,woff,woff2,ttf,otf,eot}',
  '**/*.{mp4,webm,ogg,mp3,wav,flac}',
  '**/analytics/**',
  '**/tracking/**',
  '**/pixel/**',
  '**/beacon/**',
];

export const HEAVY_BLOCK_PATTERNS = [
  '**/*.{mp4,webm,ogg,mp3,wav,flac}',
  '**/analytics/**',
  '**/tracking/**',
];

// ─── Shared Browser Launch ──────────────────────────────────────────────────

export function _buildBrowserEngines(launchFlags = [], proxyUrl = null, env = null) {
  const browser = getDetectedBrowser();
  const isFirefox = browser?.engine === 'firefox';
  const chromiumPath = getChromiumPath();
  const proxyOption = proxyUrl ? { server: proxyUrl } : undefined;
  // SEC: filter out Chromium-specific --proxy-server from args — proxy is now
  // configured via the Playwright API's `proxy` option, which works for both
  // Chromium and Firefox (via Juggler protocol). CLI flag only works for Chromium.
  const chromiumFlags = launchFlags.filter((f) => !f.startsWith('--proxy-server'));

  // SEC: filter Chromium-only flags before Firefox launch — Firefox ignores unknown flags
  // today, but this is undocumented patchright behavior that could break in future versions.
  const firefoxFlags = chromiumFlags.filter((f) => !CHROMIUM_ONLY.has(f.split('=')[0]));

  // ponytail: resolve Firefox path independently — browser.path is Chromium when detected browser is Chromium.
  // Fallback uses this to avoid launching Chromium as "Firefox".
  const firefoxPath = (() => {
    if (isFirefox) return browser?.path; // already Firefox — use detected path
    const allDetected = detectBrowsers();
    const ff = allDetected.find((b) => b.engine === 'firefox');
    return ff?.path || null;
  })();

  // ponytail: shared Firefox launcher — deduplicates primary + fallback paths
  // why: explicit BROWSER_LAUNCH_TIMEOUT_MS — a wrong/hung binary must fail fast
  // so the circuit breaker gets a bounded signal and fallback engines are tried.
  const launchFirefox = async () => {
    const { firefox } = require('patchright-core');
    return firefox.launch({
      executablePath: isFirefox ? browser.path : firefoxPath,
      headless: true,
      proxy: proxyOption,
      args: firefoxFlags,
      env: env || undefined,
      timeout: BROWSER_LAUNCH_TIMEOUT_MS,
    });
  };

  // ponytail: shared Firefox persistent context — deduplicates 3 identical blocks
  const launchFirefoxPersistent = async (userDataDir) => {
    const { firefox } = require('patchright-core');
    return firefox.launchPersistentContext(userDataDir, {
      executablePath: isFirefox ? browser.path : firefoxPath,
      headless: true,
      proxy: proxyOption,
      args: firefoxFlags,
      env: env || undefined,
      timeout: BROWSER_LAUNCH_TIMEOUT_MS,
    });
  };

  const engines = [];
  if (isFirefox) {
    engines.push({
      name: 'playwright-firefox',
      launch: launchFirefox,
      launchPersistentContext: launchFirefoxPersistent,
    });
  } else if (chromiumPath) {
    engines.push({
      name: 'playwright',
      launch: async () => {
        const { chromium } = require('patchright-core');
        return chromium.launch({
          executablePath: chromiumPath,
          headless: true,
          proxy: proxyOption,
          args: chromiumFlags,
          env: env || undefined,
        });
      },
      launchPersistentContext: async (userDataDir) => {
        const { chromium } = require('patchright-core');
        return chromium.launchPersistentContext(userDataDir, {
          headless: true,
          proxy: proxyOption,
          args: chromiumFlags,
          env: env || undefined,
        });
      },
    });
  }

  // SEC: Firefox fallback — when Chromium is selected, append Firefox as last resort.
  // Different TLS fingerprint + JS engine bypasses Chromium-specific bot detection.
  // Proxy uses Playwright API (not CLI flag) so it works for both engines.
  // Firefox ignores Chromium-specific flags gracefully (degradation, not breakage).
  // When isFirefox=true, the existing entries above already use Firefox — no extra fallback needed.
  // Guard: only add fallback when Firefox is actually installed — avoids launching Chromium as "Firefox".
  if (!isFirefox && firefoxPath) {
    engines.push({
      name: 'playwright-firefox-fallback',
      launch: launchFirefox,
      launchPersistentContext: launchFirefoxPersistent,
    });
  }

  if (engines.length === 0) {
    console.error('[browser] No Chromium or Firefox found. Browser tiers unavailable.');
    console.error('[browser] Install: pagehaul browser-install');
    console.error('[browser] Or set CHROMIUM_PATH=/path/to/chromium');
  }

  return { engines, isFirefox };
}

// ponytail: extract 3 helpers to keep extractFromContext() under 120 lines.

/**
 * Setup SSRF route interceptor on a Playwright browser context.
 * Uses context.route() so the interceptor covers ALL pages including popups
 * created via window.open() or target=_blank links. Previously used page.route()
 * which only covered the registered page — popups bypassed SSRF validation entirely.
 * @param {import('playwright-core').BrowserContext} context
 */
async function _setupSsrfRoute(context) {
  // ponytail: ad/tracker domain blocklist — curated from Peter Lowe's + Dan Pollock's lists
  // ~16k domains, O(depth) suffix scan per request. Disable: PAGEHAUL_AD_BLOCK_DISABLE=1
  const { isTrackerDomain } = await import('./ad-blocklist.mjs');

  // why: SSRF interceptor — Playwright applies routes LIFO, so registering
  // AFTER block patterns means this fires FIRST on every request (sub-resources,
  // redirects, navigation). Validates every URL before Chromium connects.
  //
  // SEC: context.route() covers all pages including popups (window.open, target=_blank).
  // Previously page.route() only covered the registered page — popups got no SSRF validation.
  //
  // SEC: residual DNS rebinding risk — Chromium resolves DNS independently of
  // Node.js ssrf.mjs validation. Between route.continue() and Chromium connecting
  // to the resolved IP, DNS could rebind to an internal address. Mitigations:
  //   1. Route interceptor validates URL before connection (catches most cases)
  //   2. --host-resolver-rules could pin resolution but patchright doesn't
  //      expose a custom resolver API. If patchright adds it, pin DNS here
  //      to eliminate the TOCTOU gap entirely.
  //   3. See SECURITY.md § DNS Rebinding for full threat model.
  await context.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    // SEC: scheme whitelist — block file://, data:, blob:, javascript: etc.
    // pagehaul is an HTTP-only scraper; non-HTTP schemes are never legitimate.
    if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) {
      return route.abort('blockedbyclient');
    }
    // ponytail: ad/tracker domain fast path — avoids DNS/TCP/TLS for known trackers
    try {
      const hostname = new URL(reqUrl).hostname;
      if (await isTrackerDomain(hostname)) {
        return route.abort('blockedbyclient');
      }
    } catch {
      /* malformed URL — let validateUrl catch it */
    }
    if (!(await validateUrl(reqUrl))) {
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  // SEC: unconditional WebSocket block — pagehaul is an HTTP scraper, not a WebSocket client.
  // MCP runs over stdio only; no legitimate WebSocket usage exists.
  // context.routeWebSocket() doesn't exist in Playwright, so we block on each new page.
  // This covers popups created via window.open() which get new Page objects.
  context.on('page', (newPage) => {
    newPage.routeWebSocket('**', (ws) => ws.abort('blockedbyclient'));
  });
}

/**
 * Capture a full-page screenshot to disk. Returns null on success or {content, finalUrl} if
 * the path is blocked (caller should return that value instead of continuing).
 * @param {import('playwright-core').Page} page
 * @param {string} url - Page URL for filename
 * @param {string|boolean} screenshot - Directory path or true for cwd
 * @returns {Promise<{content: string, finalUrl: string}|null>}
 */
async function _captureScreenshot(page, url, screenshot) {
  const dir = typeof screenshot === 'string' ? screenshot : '.';
  let real;
  try {
    real = validatePath(dir);
  } catch {
    console.error('[screenshot] blocked — path is outside allowed directories');
    return { content: await page.content(), finalUrl: page.url() };
  }
  try {
    const domain = new URL(url).hostname.replace(/^www\./, '');
    // ponytail: random suffix prevents collision from concurrent screenshots
    const filePath = `${real}/${domain}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
    await page.screenshot({ path: filePath, fullPage: true });
    console.error(`[screenshot] saved ${filePath}`);
  } catch (e) {
    console.error(`[screenshot] failed: ${e.message}`);
  }
  return null;
}

/**
 * Cleanup Service Workers in a persistent browser context.
 * SWs persist and can intercept subsequent scrapes — unregister on page close.
 * @param {import('playwright-core').Page} page
 * @param {boolean} session - Whether this is a session-mode context
 */
async function _cleanupServiceWorkers(page, session) {
  if (!session) return;
  try {
    // SEC-AUDIT: unregister ALL Service Workers inside evaluate —
    // ServiceWorkerRegistration objects are NOT serializable across
    // Playwright's evaluate boundary, so getRegistrations + unregister
    // must both run inside the browser context. The 3s timeout bounds
    // hostile pages that shadow navigator.serviceWorker to stall cleanup.
    await Promise.race([
      page.evaluate(async () => {
        if (!navigator.serviceWorker) return 0;
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) await reg.unregister();
        return regs.length;
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('SW cleanup timeout')), 3000)),
    ]);
  } catch {
    /* non-fatal — page.close() tears down context regardless */
  }
}

/**
 * Extract content from a URL using a borrowed browser context.
 * Factored out of launchScrape() — used by both standalone and pool paths.
 * @param {BrowserContext} context - Incognito browser context
 * @param {string} url - URL to fetch
 * @param {Object} [opts] - Options
 * @param {string} [opts.waitUntil='domcontentloaded']
 * @param {number} [opts.timeout=25000]
 * @param {string[]} [opts.blockPatterns=[]]
 * @param {Object} [opts.customHeaders={}]
 * @param {boolean|string} [opts.screenshot]
 * @param {boolean} [opts.noRotateUA]
 * @returns {Promise<{content: string, finalUrl: string}>}
 */
export async function extractFromContext(context, url, opts = {}) {
  const {
    timeout = 25000,
    blockPatterns = [],
    customHeaders = {},
    screenshot,
    noRotateUA,
    canvasNoise,
    solveCf,
    session,
    captureXhr,
    signal,
  } = opts;
  // why: null-coalesce, NOT destructure default — config.mjs defaults waitUntil to null,
  // and the auto-escalation path forwards it unguarded. launchBrowser does
  // { ...config, ...options }, so the caller's null overrides the per-tier default
  // ('domcontentloaded'/'networkidle'), reaching Playwright as null → raw enum error.
  // This single choke point covers CLI, HTTP, MCP, and pool callers.
  const waitUntil = opts.waitUntil ?? 'domcontentloaded';

  const page = await context.newPage();
  // ponytail: cooperative cancellation — patchright-core 1.61.1 has no page.goto({ signal }).
  // On abort, close page to cancel in-flight goto (~10-30ms). page.close() rejects goto with "Target closed".
  if (signal) {
    const _onAbort = () => {
      page.close().catch(() => {});
    };
    signal.addEventListener('abort', _onAbort, { once: true });
    // why: prevent orphaned listener if page closes before abort fires
    page.on('close', () => signal.removeEventListener('abort', _onAbort));
  }
  try {
    await page.setViewportSize(DEFAULT_VIEWPORT);

    // why: canvas noise must be injected before any navigation — addInitScript
    // runs on every new document, so it must be registered before page.goto().
    if (canvasNoise) await page.addInitScript(_STEALTH_SCRIPTS);

    const ua = noRotateUA ? matchUAVersion(DEFAULT_USER_AGENT) : matchUAVersion(randomUA());
    const headers = { 'User-Agent': ua, ...customHeaders };
    await page.setExtraHTTPHeaders(headers);

    // ponytail: ResourceType fast path — O(1) enum check before glob patterns
    if (blockPatterns.length > 0) {
      await page.route('**/*', (route) => {
        const type = route.request().resourceType();
        if (type === 'image' || type === 'media' || type === 'font' || type === 'stylesheet') {
          return route.abort();
        }
        return route.continue();
      });
    }
    for (const pattern of blockPatterns) {
      await page.route(pattern, (r) => r.abort());
    }

    await _setupSsrfRoute(context);

    // ponytail: XHR capture — attach listener before navigation so no responses are missed.
    // xhrSink is an accumulator array threaded through opts by the caller (scrape.mjs).
    let xhrCapture = null;
    if (captureXhr) {
      const { createXhrCapture } = await import('./xhr-capture.mjs');
      xhrCapture = createXhrCapture();
      xhrCapture.attach(page);
    }

    try {
      // why: skip clearDnsCache — the 5s TTL in ssrf.mjs already handles TOCTOU.
      // Clearing the global cache before every browser nav destroyed DNS results
      // for ALL concurrent operations (HTTP tiers, crawl link validation, etc.).
      // SEC: validateUrl (checkProtocol: true) blocks file://, data: etc. — validateFinalUrl skips protocol check.
      if (!(await validateUrl(url))) {
        throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: ${redactUrl(url)}`);
      }
      await page.goto(url, { waitUntil, timeout });
    } catch (err) {
      // why: 8s timeout — Chromium on low-RAM Android sometimes hangs on
      // page.content() extraction after a navigation failure. Without this,
      // the scraper stalls indefinitely.
      const content = await Promise.race([
        page.content(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('page.content() timeout')), 8000),
        ),
      ]).catch(() => null);
      if (content && content.length > 100) {
        // SSRF: validate final URL even in navigation-failure recovery path
        // SEC: validateUrl (checkProtocol: true) — block file:// even in recovery
        const failedUrl = page.url();
        if (failedUrl && failedUrl !== url && !(await validateUrl(failedUrl))) {
          let hostname = '(unknown)';
          try {
            hostname = new URL(failedUrl).hostname || '(empty)';
          } catch {
            /* intentionally empty: cleanup error non-fatal */
          }
          throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: redirected to ${hostname}`, {
            cause: err,
          });
        }
        return { content, finalUrl: failedUrl };
      }
      throw err;
    }

    // SSRF: validate final URL after browser navigation
    // SEC: validateUrl (checkProtocol: true) — block file://, data: etc.
    const resolvedUrl = page.url();
    if (resolvedUrl !== url && !(await validateUrl(resolvedUrl))) {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked: redirected to ${new URL(resolvedUrl).hostname}`,
      );
    }

    // why: XHR settle — after navigation, wait up to 2s for networkidle so XHR responses arrive.
    // networkidle fires when no more than 0 network connections for 500ms — caps at 2s.
    if (xhrCapture) {
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
    }

    // why: Cloudflare Turnstile solver — best-effort, only when solveCf is opt-in.
    // Runs after SSRF validation (page is safe) and after navigation (page is loaded).
    if (solveCf) {
      try {
        const { handleCloudflareChallenge } = await import('./turnstile.mjs');
        await handleCloudflareChallenge(page, url, { log: console.error });
      } catch {
        // ponytail: turnstile failure is non-fatal — return whatever content we have
      }
    }

    // SEC: re-validate URL after Turnstile solve — page may have navigated during 30s solve window
    const postSolveUrl = page.url();
    if (postSolveUrl !== url && !(await validateUrl(postSolveUrl))) {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked after Turnstile: ${redactUrl(postSolveUrl)}`,
      );
    }

    const html = await page.content();

    // why: 50MB DOM cap — matches HTTP tier MAX_BODY_SIZE, prevents OOM during serialization
    if (html.length > MAX_BODY_SIZE)
      throw new PagehaulError(
        MEMORY_LIMIT,
        `DOM exceeds 50MB limit (${(html.length / 1024 / 1024).toFixed(1)}MB)`,
      );

    // why: opt-in screenshot for debugging — saves full-page PNG after content is captured
    if (screenshot) {
      const r = await _captureScreenshot(page, url, screenshot);
      if (r) return r;
    }

    // F16: bounded cookie-gate retry — some pages (pubmed) serve a 130-char
    // set-cookie-and-reload gate on first load; domcontentloaded fires before
    // the reload completes. ONE re-navigate in the same context lets the
    // browser honour the set-cookie header and fetch the real page.
    let finalHtml = html;
    if (detectSoftBlock(html).detected) {
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
        finalHtml = await page.content();
      } catch {
        /* best-effort — return first-load content on re-navigate failure */
      }
    }

    // why M4: re-validate after retry — the second navigation could JS-redirect
    // to an internal address; _setupSsrfRoute blocks network-layer, but finalUrl
    // must reflect actual provenance. Bounded: one retry, same context.
    let resultFinalUrl = resolvedUrl;
    if (finalHtml !== html) {
      try {
        resultFinalUrl = page.url();
      } catch {
        /* page may be closed */
      }
    }
    const result = { content: finalHtml, finalUrl: resultFinalUrl };
    // ponytail: XHR results — only attached when captureXhr is opt-in
    if (xhrCapture) result.xhrResults = xhrCapture.getResults();
    return result;
  } finally {
    // SEC-AUDIT: unregister Service Workers in session mode — SWs persist in
    // persistent contexts and can intercept subsequent scrapes (finding B).
    await _cleanupServiceWorkers(page, session);
    // ponytail: explicit page.close() — defense-in-depth, caller's context.close() handles this
    // but closing the page first releases DOM/event listeners before context teardown.
    await page.close().catch(() => {});
  }
}

/**
 * Map Playwright/patchright errors to PagehaulError with appropriate codes.
 * Timeout → BROWSER_TIMEOUT, crash → BROWSER_CRASH, launch/install → BROWSER_UNAVAILABLE.
 * @param {Error} err - Original error from Playwright/patchright
 * @returns {Error} PagehaulError (if mapped) or original error
 */
function wrapBrowserError(err) {
  const msg = err?.message || '';
  if (/timeout|Navigation timeout/i.test(msg)) {
    return new PagehaulError(BROWSER_TIMEOUT, err.message, { cause: err });
  }
  if (
    /crashed|has been closed|Target (?:page|context)|target closed|Session closed|out of memory|ERR_TIMED_OUT/i.test(
      msg,
    )
  ) {
    return new PagehaulError(BROWSER_CRASH, err.message, { cause: err });
  }
  if (/launch|install|executable|not found|Failed to launch/i.test(msg)) {
    return new PagehaulError(BROWSER_UNAVAILABLE, err.message, { cause: err });
  }
  // catch: TypeError from null browser.path or similar missing-browser failures
  if (/null|no browser|not installed/i.test(msg)) {
    return new PagehaulError(
      BROWSER_UNAVAILABLE,
      'No browser installed — browser tiers unavailable',
      {
        cause: err,
      },
    );
  }
  return err;
}

async function launchScrape(url, _opts) {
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
    signal: raceSignal,
  } = _opts;
  // why: signal check — reject early if shutdown was signaled during escalation
  const signal = getAbortSignal();
  if (signal.aborted) throw new DOMException('Shutdown signal received', 'AbortError');

  // why: proxy is now configured via Playwright API's `proxy` option (not CLI flag).
  // This works for both Chromium (CDP) and Firefox (Juggler) — the old --proxy-server
  // CLI flag only worked for Chromium, causing proxy bypass when Firefox fallback activated.
  // SEC-AUDIT: always block WebRTC — prevents IP leak even without proxy (MED-2)
  let launchFlags = [...flags];
  if (blockWebrtc) launchFlags = [...launchFlags, ...WEBRTC_FLAGS];

  // ponytail: per-session TMPDIR — isolates Chrome's temp writes so SIGKILL
  // doesn't orphan files in the shared /tmp (Browserless: 125GB fill in 2 hours)
  const scratchDir = _createSessionScratch();
  const sessionEnv = scratchDir ? { ...process.env, TMPDIR: scratchDir } : null;

  const { engines } = _buildBrowserEngines(launchFlags, proxy || null, sessionEnv);

  for (let idx = 0; idx < engines.length; idx++) {
    const engine = engines[idx];
    let browser, context;
    try {
      if (!checkCircuitBreaker(engine.name)) {
        _browserLog.warn(`${engine.name} circuit breaker OPEN — skipping`);
        continue;
      }
      if (session) {
        // why: persistent context — preserves cookies/localStorage across scrapes.
        // launchPersistentContext returns context directly (no separate Browser).
        const { getSessionDir, markSessionActive } = await import('./session.mjs');
        const userDataDir = getSessionDir(session);
        // why: register BEFORE Chromium launch — multi-second launch is an async gap
        // where the server sweep timer could fire and delete the dir.
        markSessionActive(session);
        if (!engine.launchPersistentContext) {
          _browserLog.warn(`${engine.name} doesn't support persistent context, skipping`);
          continue;
        }
        context = await engine.launchPersistentContext(userDataDir);
      } else {
        // ponytail: warm-browser reuse — gate on existing hysteresis system (pressure at 90%, critical at 95%)
        const warmEntry = canAdmitBrowser() ? await _getWarmBrowser(engine.name) : null;
        if (warmEntry) {
          browser = warmEntry.browser;
          _browserLog.info(
            `${engine.name} reusing warm browser (page ${warmEntry.pageCount}/${_WARM_MAX_PAGES})`,
          );
        } else {
          // Serialize admission CHECK+RESERVE — launch itself stays outside the lock
          // to avoid globally serializing all scrapes on a 1-3s Chromium launch.
          await withBrowserAdmission(() => {
            if (!canAdmitBrowser())
              throw new PagehaulError(TIER_EXCEEDED, 'Memory pressure — cannot admit browser');
            _pendingLaunches++;
          });
          try {
            browser = await engine.launch();
            _trackBrowser(browser);
          } finally {
            _pendingLaunches--;
          }
        }
        // why: incognito context isolates cookies/localStorage between scrapes —
        // prevents state leakage in batch mode.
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
        signal: raceSignal,
      });
      const { content } = extractResult;

      // ponytail: propagate xhrResults through accumulator if caller passed one
      if (captureXhr && extractResult.xhrResults && xhrResults) {
        xhrResults.push(...extractResult.xhrResults);
      }

      recordBrowserSuccess(engine.name);
      // ponytail: warm-browser reuse — return to pool on success instead of closing
      // Only for non-session browsers (session browsers have persistent contexts)
      if (browser && !session) {
        _returnToPool(engine.name, browser);
      }
      return content;
    } catch (err) {
      // SEC: only check raceSignal.aborted (set by tier race cancel) and AbortError.
      // Removed bare /Target closed/ — memory-pressure kills produce this error too,
      // and those ARE infrastructure failures that must trip the circuit breaker.
      const isAbort = raceSignal?.aborted || err.name === 'AbortError';
      if (!isAbort) {
        _browserLog.error(`${engine.name} failed: ${err.message}`, { url: redactUrl(url) });
        // SEC: only trip circuit breaker on infrastructure failures (OOM, crash, timeout)
        if (_isInfrastructureError(err)) recordBrowserFailure(engine.name);
      }
      // ponytail: on error, evict warm browser for this engine (it's broken)
      if (browser && !session) {
        _warmPool.delete(engine.name);
        _untrackBrowser(browser);
        await forceKillChromium(browser).catch(() => {});
      }
      if (idx < engines.length - 1) {
        _browserLog.warn(`${engine.name} failed, trying ${engines[idx + 1].name} fallback...`);
      }
      if (idx === engines.length - 1) throw wrapBrowserError(err);
    } finally {
      // ponytail: close context always; browser is either in pool (success) or already killed (error)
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
          // ponytail: import failure must not skip forceKillChromium below
        }
        // ponytail: session browsers are not pooled — always close
        if (browser) {
          await forceKillChromium(browser);
        }
      }
      // non-session browsers: success → pool, error → already killed above
      _cleanupSessionScratch(scratchDir);
    }
  }

  // catch: no engines available (null selectBrowser + no env path)
  throw new PagehaulError(
    BROWSER_UNAVAILABLE,
    'No browser installed — install Chromium: pagehaul browser-install',
  );
}

// ─── WebRTC Leak Prevention ──────────────────────────────────────────────────
// SEC-AUDIT: --disable-webrtc prevents real IP leaks via ICE candidates.
// Now applied by default (MED-2) — internal IPs leak even without proxy.
const WEBRTC_FLAGS = ['--disable-webrtc'];

// ─── Canvas Fingerprint Noise ────────────────────────────────────────────────
// ponytail: stealth scripts extracted to stealth.mjs — import keeps browser.mjs smaller.
import { STEALTH_SCRIPTS as _STEALTH_SCRIPTS } from './stealth.mjs';

// ─── Tier 2: Balanced ───────────────────────────────────────────────────────

const BROWSER_TIER_CONFIG = {
  balanced: {
    waitUntil: 'domcontentloaded',
    timeout: 25000,
    blockPatterns: BALANCED_BLOCK_PATTERNS,
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS, ...CHROMIUM_BALANCED_EXTRA],
  },
  heavy: {
    waitUntil: 'networkidle',
    timeout: 45000,
    blockPatterns: HEAVY_BLOCK_PATTERNS,
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS],
  },
};

/** Unified browser tier entry — parameterized by tier name. */
async function launchBrowser(url, { tier, blockWebrtc = true, ...options } = {}) {
  const config = BROWSER_TIER_CONFIG[tier];
  return launchScrape(url, { ...config, blockWebrtc, ...options });
}

export { launchBrowser, wrapBrowserError as _wrapBrowserError };

// test-only export — launchScrape needs integration testing for proxy creds, WebRTC, circuit breaker
export { launchScrape };

// CDP module needs SSRF route — same route applied to all contexts for security
export { _setupSsrfRoute };
