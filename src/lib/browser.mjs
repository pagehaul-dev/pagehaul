// SPDX-License-Identifier: MIT
// ─── BROWSER MODULE ─────────────────────────────────────────────────────────
// Tier 2: Chromium + stealth, memory-optimized (~200MB RAM)
// Tier 3: Chromium full, networkidle wait (~350MB RAM)

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { realpathSync, existsSync } from 'node:fs';
import * as path from 'node:path';
const require = createRequire(import.meta.url);
import { validateFinalUrl, redactUrl } from './ssrf.mjs';
import { randomUA, DEFAULT_USER_AGENT } from './ua.mjs';
import { selectBrowser } from './detect.mjs';
import { createLogger } from './logger.mjs';

const _browserLog = createLogger({ module: 'browser' });

// why: signal handling — module-level AbortController lets the CLI signal shutdown.
// launchScrape() checks abort.signal before each browser operation.
// On SIGINT/SIGTERM, the handler calls triggerShutdown() which aborts in-flight
// requests and force-closes any tracked browser instances.
let _abortCtrl = new AbortController();

/** @returns {AbortSignal} Current abort signal — checked by launchScrape */
export function getAbortSignal() {
  return _abortCtrl.signal;
}

// why: browser registry — tracks active browser instances so the shutdown handler
// can close them even if the `finally` block hasn't reached yet.
const _activeBrowsers = new Set();

export function _trackBrowser(b) {
  _activeBrowsers.add(b);
}
export function _untrackBrowser(b) {
  _activeBrowsers.delete(b);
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

// why: test-only — not part of public API
export function resetCircuitBreakers() {
  _circuitBreakers.clear();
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
      b.close().catch(() => {});
    }
    _activeBrowsers.clear();
  }
}

/** Reset the abort controller (for test isolation only). */
export function _resetAbortController() {
  _abortCtrl = new AbortController();
  _activeBrowsers.clear();
}

// why: viewport emulate Android Chrome — sites serve mobile layouts
// (smaller DOM, less JS) which saves RAM on the 2.7GB device.
const DEFAULT_VIEWPORT = { width: 1280, height: 720 };

// DEFAULT_USER_AGENT imported from ua.mjs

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
    console.warn(`[pagehaul] chromium not found at ${p} — browser tiers will fail`);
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
  '--disable-features=VizDisplayCompositor',
  '--disable-internal-printing',
  '--disable-print-preview',
  '--disable-metrics',
  '--disable-metrics-reporting',
  '--disable-logging',
  '--hide-scrollbars',
  '--mute-audio',
  '--js-flags=--max-old-space-size=256',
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

// SEC-050: WebRTC leak protection — block WebRTC when using proxy
// why: without this, Chromium can bypass proxy via STUN/TURN, leaking real IP
export function _getWebRtcFlags(proxyActive) {
  if (!proxyActive) return [];
  return [
    '--disable-webrtc',
    '--disable-webrtc-multiple-routes',
    '--disable-webrtc-hw-encoding',
    '--disable-webrtc-hw-decoding',
    '--disable-webrtc-encryption',
  ];
}

// why: exported for testing
export function _resetFlagsCache() {
  _effectiveBaseFlags = null;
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
];

// why: exported for use by both scrapeBalanced/scrapeHeavy and pool path in scrape.mjs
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

// why: cache rebrowser-patches result — patch is idempotent, execFileSync blocks 1-5s per call
let _patchApplied = false;

// why: silent failure is OK — puppeteer-extra is optional. If unavailable,
// we fall through to playwright. No need to warn on every invocation.
let puppeteerExtra = null;
try {
  const puppeteer = require('puppeteer-extra');
  const StealthPlugin = require('puppeteer-extra-plugin-stealth');
  puppeteer.use(StealthPlugin());
  puppeteerExtra = puppeteer;
} catch {
  /* puppeteer-extra unavailable, playwright-only mode */
}

// ─── Shared Browser Launch ──────────────────────────────────────────────────

export function _buildBrowserEngines(launchFlags = []) {
  const browser = getDetectedBrowser();
  const isFirefox = browser?.engine === 'firefox';
  const chromiumPath = getChromiumPath();

  // ponytail: shared Firefox launcher — deduplicates primary + fallback paths
  const launchFirefox = async () => {
    const { firefox } = require('playwright-core');
    return firefox.launch({ executablePath: browser.path, headless: true, args: launchFlags });
  };

  const engines = [];
  if (isFirefox) {
    engines.push({
      name: 'playwright-firefox',
      launch: launchFirefox,
      launchPersistentContext: async (userDataDir) => {
        const { firefox } = require('playwright-core');
        return firefox.launchPersistentContext(userDataDir, { headless: true, args: launchFlags });
      },
    });
  } else if (puppeteerExtra) {
    engines.push({
      name: 'puppeteer-extra',
      launch: () =>
        puppeteerExtra.launch({ executablePath: chromiumPath, headless: true, args: launchFlags }),
      // ponytail: puppeteer-extra doesn't support launchPersistentContext — fall through to playwright
      launchPersistentContext: null,
    });
  }
  engines.push({
    name: isFirefox ? 'playwright-firefox-fallback' : 'playwright',
    launch: isFirefox
      ? launchFirefox
      : async () => {
          const { chromium } = require('playwright-core');
          return chromium.launch({
            executablePath: chromiumPath,
            headless: true,
            args: launchFlags,
          });
        },
    launchPersistentContext: isFirefox
      ? async (userDataDir) => {
          const { firefox } = require('playwright-core');
          return firefox.launchPersistentContext(userDataDir, {
            headless: true,
            args: launchFlags,
          });
        }
      : async (userDataDir) => {
          const { chromium } = require('playwright-core');
          return chromium.launchPersistentContext(userDataDir, {
            headless: true,
            args: launchFlags,
          });
        },
  });

  return { engines, isFirefox };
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
    waitUntil = 'domcontentloaded',
    timeout = 25000,
    blockPatterns = [],
    customHeaders = {},
    screenshot,
    noRotateUA,
    canvasNoise,
    solveCf,
  } = opts;

  const page = await context.newPage();
  await page.setViewportSize(DEFAULT_VIEWPORT);

  // why: canvas noise must be injected before any navigation — addInitScript
  // runs on every new document, so it must be registered before page.goto().
  if (canvasNoise) await page.addInitScript(CANVAS_NOISE_SCRIPT);

  const ua = noRotateUA ? DEFAULT_USER_AGENT : randomUA();
  const headers = { 'User-Agent': ua, ...customHeaders };
  await page.setExtraHTTPHeaders(headers);

  for (const pattern of blockPatterns) {
    await page.route(pattern, (r) => r.abort());
  }

  // why: SSRF interceptor — Playwright applies routes LIFO, so registering
  // AFTER block patterns means this fires FIRST on every request (sub-resources,
  // redirects, navigation). Validates every URL before Chromium connects.
  await page.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    if (!(await validateFinalUrl(reqUrl))) {
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });

  try {
    // why: skip clearDnsCache — the 5s TTL in ssrf.mjs already handles TOCTOU.
    // Clearing the global cache before every browser nav destroyed DNS results
    // for ALL concurrent operations (HTTP tiers, crawl link validation, etc.).
    if (!(await validateFinalUrl(url))) {
      throw new Error(`SSRF blocked: ${redactUrl(url)}`);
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
      const failedUrl = page.url();
      if (failedUrl && failedUrl !== url && !(await validateFinalUrl(failedUrl))) {
        let hostname = '(unknown)';
        try {
          hostname = new URL(failedUrl).hostname || '(empty)';
        } catch {}
        throw new Error(`SSRF blocked: redirected to ${hostname}`, {
          cause: err,
        });
      }
      return { content, finalUrl: failedUrl };
    }
    throw err;
  }

  // SSRF: validate final URL after browser navigation
  const resolvedUrl = page.url();
  if (resolvedUrl !== url && !(await validateFinalUrl(resolvedUrl))) {
    throw new Error(`SSRF blocked: redirected to ${new URL(resolvedUrl).hostname}`);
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

  const html = await page.content();

  // why: 50MB DOM cap — matches HTTP tier MAX_BODY_SIZE, prevents OOM during serialization
  const MAX_BODY_SIZE = 50 * 1024 * 1024;
  if (html.length > MAX_BODY_SIZE)
    throw new Error(`DOM exceeds 50MB limit (${(html.length / 1024 / 1024).toFixed(1)}MB)`);

  // why: opt-in screenshot for debugging — saves full-page PNG after content is captured
  if (screenshot) {
    try {
      const dir = typeof screenshot === 'string' ? screenshot : '.';
      // Security: resolve symlinks and validate directory is within safe boundaries
      const resolved = path.resolve(dir);
      const real = realpathSync(resolved);
      const cwd = process.cwd() + path.sep;
      const home = (process.env.HOME || '') + path.sep;
      if (
        !real.startsWith(cwd) &&
        real !== cwd.slice(0, -1) &&
        !real.startsWith(home) &&
        real !== home.slice(0, -1)
      ) {
        console.error(`[screenshot] blocked: ${real} is outside cwd/home`);
      } else {
        const domain = new URL(url).hostname.replace(/^www\./, '');
        // ponytail: random suffix prevents collision from concurrent screenshots
        const filePath = `${real}/${domain}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
        await page.screenshot({ path: filePath, fullPage: true });
        console.error(`[screenshot] saved ${filePath}`);
      }
    } catch (e) {
      // ponytail: log screenshot failure — non-fatal but worth knowing about
      console.error(`[screenshot] failed: ${e.message}`);
    }
  }

  return { content: html, finalUrl: resolvedUrl };
}

async function launchScrape(
  url,
  {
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
  },
) {
  // why: signal check — reject early if shutdown was signaled during escalation
  const signal = getAbortSignal();
  if (signal.aborted) throw new DOMException('Shutdown signal received', 'AbortError');

  // why: Chromium --proxy-server flag routes all traffic through the proxy.
  // Applied once to flags array, not per-request — browsers don't support per-request proxy.
  // ponytail: strip credentials — `--proxy-server` is visible in process listings (ps aux)
  let proxyClean = proxy;
  if (proxy)
    try {
      const pu = new URL(proxy);
      pu.username = '';
      pu.password = '';
      proxyClean = pu.href;
    } catch {}
  let launchFlags = proxy ? [...flags, `--proxy-server=${proxyClean}`] : flags;
  // SEC-050: auto-block WebRTC when proxy configured (prevents IP leak)
  if (blockWebrtc || proxy) launchFlags = [...launchFlags, ...WEBRTC_FLAGS];

  const { engines, isFirefox } = _buildBrowserEngines(launchFlags);

  // ponytail: rebrowser-patches is CLI-only (no JS API) — apply via execFileSync at runtime.
  // patch is idempotent — already-applied patches silently no-op. _patchApplied caches per-process.
  // SEC-041: version allowlist prevents supply-chain RCE via compromised rebrowser-patches.
  if (!isFirefox && !_patchApplied) {
    try {
      // why: verify version before executing — unknown versions could contain malicious code
      const _rpPkg = require('rebrowser-patches/package.json');
      const SAFE_VERSIONS = ['1.0.19'];
      if (!SAFE_VERSIONS.includes(_rpPkg.version)) {
        console.warn?.(
          `[pagehaul] rebrowser-patches v${_rpPkg.version} not in allowlist (${SAFE_VERSIONS.join(',')}) — skipping`,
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
        _patchApplied = true;
      }
    } catch (e) {
      /* ponytail: patch failure is non-fatal — protects scrapes from incompatible playwright-core versions */
      console.warn?.('[pagehaul] rebrowser-patches failed (non-fatal):', e.message);
    }
  }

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
        const { getSessionDir } = await import('./session.mjs');
        const userDataDir = getSessionDir(session);
        if (!engine.launchPersistentContext) {
          console.warn(`[browser] ${engine.name} doesn't support persistent context, skipping`);
          continue;
        }
        context = await engine.launchPersistentContext(userDataDir);
      } else {
        browser = await engine.launch();
        _trackBrowser(browser);
        // why: incognito context isolates cookies/localStorage between scrapes —
        // prevents state leakage in batch mode.
        context = await browser.newContext();
      }

      const { content } = await extractFromContext(context, url, {
        waitUntil,
        timeout,
        blockPatterns,
        customHeaders,
        screenshot,
        noRotateUA,
        canvasNoise,
        solveCf,
      });

      recordBrowserSuccess(engine.name);
      return content;
    } catch (err) {
      _browserLog.error(`${engine.name} failed: ${err.message}`, { url: redactUrl(url) });
      recordBrowserFailure(engine.name);
      if (idx === engines.length - 1) throw err;
    } finally {
      if (browser) _untrackBrowser(browser);
      if (context) {
        try {
          await context.close();
        } catch {}
      }
      if (browser) {
        try {
          await browser.close();
        } catch {}
      }
    }
  }
}

// ─── WebRTC Leak Prevention ──────────────────────────────────────────────────
// why: --disable-webrtc prevents real IP leaks when using proxies.
// Applied only when blockWebrtc option is set (opt-in via --block-webrtc).
const WEBRTC_FLAGS = ['--disable-webrtc'];

// ─── Canvas Fingerprint Noise ────────────────────────────────────────────────
// Injects random noise into canvas getImageData — prevents fingerprinting.
// CRITICAL: uses Math.floor(Math.random() * 3) - 1 for uniform {-1, 0, +1}.
// Do NOT use bitwise OR (| 0) — it truncates to 0 for fractional values.
const CANVAS_NOISE_SCRIPT = `
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function(...args) {
    const imgData = origGetImageData.apply(this, args);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i]     = Math.min(255, Math.max(0, data[i]     + (Math.floor(Math.random() * 3) - 1)));
      data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + (Math.floor(Math.random() * 3) - 1)));
      data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + (Math.floor(Math.random() * 3) - 1)));
    }
    return imgData;
  };
`;

// ─── Tier 2: Balanced ───────────────────────────────────────────────────────

/** Tier 2: Chromium + memory flags, ~200MB RAM. Blocks images/fonts/analytics. @returns {Promise<string>} Rendered HTML */
export async function scrapeBalanced(url, options = {}) {
  const {
    waitUntil = 'domcontentloaded',
    timeout = 25000,
    proxy,
    customHeaders,
    screenshot,
    noRotateUA,
    session,
    blockWebrtc,
    canvasNoise,
    solveCf,
  } = options;
  return launchScrape(url, {
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS, ...CHROMIUM_BALANCED_EXTRA],
    waitUntil,
    timeout,
    proxy,
    customHeaders,
    screenshot,
    noRotateUA,
    session,
    blockWebrtc,
    canvasNoise,
    solveCf,
    blockPatterns: BALANCED_BLOCK_PATTERNS,
  });
}

// ─── Tier 3: Heavy ──────────────────────────────────────────────────────────

/** Tier 3: Chromium full + networkidle, ~350MB RAM. For SPAs and complex JS sites. @returns {Promise<string>} Rendered HTML */
export async function scrapeHeavy(url, options = {}) {
  const {
    waitUntil = 'networkidle',
    timeout = 45000,
    proxy,
    customHeaders,
    screenshot,
    noRotateUA,
    session,
    blockWebrtc,
    canvasNoise,
    solveCf,
  } = options;
  return launchScrape(url, {
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS],
    waitUntil,
    timeout,
    proxy,
    customHeaders,
    screenshot,
    noRotateUA,
    session,
    blockWebrtc,
    canvasNoise,
    solveCf,
    blockPatterns: HEAVY_BLOCK_PATTERNS,
  });
}
