// SPDX-License-Identifier: MIT
// ─── BROWSER MODULE ─────────────────────────────────────────────────────────
// Tier 2: Chromium + stealth, memory-optimized (~200MB RAM)
// Tier 3: Chromium full, networkidle wait (~350MB RAM)

import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { realpathSync, existsSync } from 'node:fs';
import * as path from 'node:path';
const require = createRequire(import.meta.url);
import { validateFinalUrl, redactUrl } from './ssrf.mjs';
import { randomUA } from './ua.mjs';
import { selectBrowser } from './detect.mjs';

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

function _trackBrowser(b) { _activeBrowsers.add(b); }
function _untrackBrowser(b) { _activeBrowsers.delete(b); }

/**
 * Trigger shutdown: abort in-flight requests, force-close active browsers.
 * Call this from the CLI signal handler instead of process.exit().
 * @param {Function} [logFn] - Logger for shutdown messages
 */
export function triggerShutdown(logFn = console.error) {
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

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Redmi 4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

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
];

// why: detect sandbox support — Termux/Android lacks the kernel features
// needed for Chromium sandboxing. Desktop Linux/macOS sandbox works fine.
function _needsNoSandbox() {
  if (process.platform === 'android') return true;
  // why: explicit Termux check — some Android devices report as 'linux'
  return existsSync('/data/data/com.termux');
}

let _effectiveBaseFlags = null;
function _getEffectiveBaseFlags() {
  if (_effectiveBaseFlags === null) {
    const needsNoSandbox = _needsNoSandbox();
    _effectiveBaseFlags = needsNoSandbox
      ? ['--no-sandbox', '--disable-setuid-sandbox', ...CHROMIUM_BASE_FLAGS]
      : [...CHROMIUM_BASE_FLAGS];
  }
  return _effectiveBaseFlags;
}

// why: exported for testing
export function _resetFlagsCache() { _effectiveBaseFlags = null; }

// why: shared Chromium flags — both tiers block new windows and limit disk cache.
// Balanced adds aggressive cache flags for lower RAM on 2.7GB devices.
const CHROMIUM_COMMON_FLAGS = [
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

function _buildBrowserEngines(launchFlags = []) {
  const browser = getDetectedBrowser();
  const isFirefox = browser?.engine === 'firefox';
  const chromiumPath = getChromiumPath();

  const engines = [];
  if (isFirefox) {
    engines.push({
      name: 'playwright-firefox',
      launch: async () => {
        const { firefox } = require('playwright-core');
        // ponytail: Firefox accepts --proxy-server via args in Playwright
        return firefox.launch({ executablePath: browser.path, headless: true, args: launchFlags });
      },
    });
  } else if (puppeteerExtra) {
    engines.push({
      name: 'puppeteer-extra',
      launch: () =>
        puppeteerExtra.launch({ executablePath: chromiumPath, headless: true, args: launchFlags }),
    });
  }
  engines.push({
    name: isFirefox ? 'playwright-firefox-fallback' : 'playwright',
    launch: async () => {
      if (isFirefox) {
        const { firefox } = require('playwright-core');
        return firefox.launch({ executablePath: browser.path, headless: true, args: launchFlags });
      }
      const { chromium } = require('playwright-core');
      return chromium.launch({ executablePath: chromiumPath, headless: true, args: launchFlags });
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
  } = opts;

  const page = await context.newPage();
  await page.setViewportSize(DEFAULT_VIEWPORT);

  const ua = noRotateUA ? DEFAULT_USER_AGENT : randomUA();
  const headers = { 'User-Agent': ua, ...customHeaders };
  await page.setExtraHTTPHeaders(headers);

  for (const pattern of blockPatterns) {
    await page.route(pattern, (r) => r.abort());
  }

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
        throw new Error(`SSRF blocked: redirected to ${new URL(failedUrl).hostname}`, {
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

  const html = await page.content();

  // why: opt-in screenshot for debugging — saves full-page PNG after content is captured
  if (screenshot) {
    try {
      const dir = typeof screenshot === 'string' ? screenshot : '.';
      // Security: resolve symlinks and validate directory is within safe boundaries
      const resolved = path.resolve(dir);
      const real = realpathSync(resolved);
      const cwd = process.cwd() + path.sep;
      const home = (process.env.HOME || '') + path.sep;
      if (!real.startsWith(cwd) && real !== cwd.slice(0, -1) && !real.startsWith(home) && real !== home.slice(0, -1)) {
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
  { flags, waitUntil, timeout, blockPatterns, proxy, customHeaders, screenshot, noRotateUA },
) {
  // why: signal check — reject early if shutdown was signaled during escalation
  const signal = getAbortSignal();
  if (signal.aborted) throw new DOMException('Shutdown signal received', 'AbortError');

  // why: Chromium --proxy-server flag routes all traffic through the proxy.
  // Applied once to flags array, not per-request — browsers don't support per-request proxy.
  // ponytail: strip credentials — `--proxy-server` is visible in process listings (ps aux)
  let proxyClean = proxy;
  if (proxy) try { const pu = new URL(proxy); pu.username = ''; pu.password = ''; proxyClean = pu.href; } catch {}
  const launchFlags = proxy ? [...flags, `--proxy-server=${proxyClean}`] : flags;

  const { engines, isFirefox } = _buildBrowserEngines(launchFlags);

  // ponytail: rebrowser-patches is CLI-only (no JS API) — apply via execFileSync at runtime.
  // patch is idempotent — already-applied patches silently no-op.
  if (!isFirefox) {
    try {
      execFileSync(
        process.execPath,
        [require.resolve('rebrowser-patches/scripts/patcher.js'), 'patch', '--packageName', 'playwright-core'],
        { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', timeout: 15000 },
      );
    } catch (e) {
      /* ponytail: patch failure is non-fatal — protects scrapes from incompatible playwright-core versions */
      console.warn?.('[pagehaul] rebrowser-patches failed (non-fatal):', e.message);
    }
  }

  for (let idx = 0; idx < engines.length; idx++) {
    const engine = engines[idx];
    let browser, context;
    try {
      browser = await engine.launch();
      _trackBrowser(browser);
      // why: incognito context isolates cookies/localStorage between scrapes —
      // prevents state leakage in batch mode.
      context = await browser.createIncognitoBrowserContext();

      const { content } = await extractFromContext(context, url, {
        waitUntil, timeout, blockPatterns, customHeaders, screenshot, noRotateUA,
      });

      return content;
    } catch (err) {
      console.error(`[browser] ${engine.name} failed: ${err.message}`);
      if (idx === engines.length - 1) throw err;
    } finally {
      if (browser) _untrackBrowser(browser);
      if (context) {
        try { await context.close(); } catch {}
      }
      if (browser) {
        try { await browser.close(); } catch {}
      }
    }
  }
}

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
  } = options;
  return launchScrape(url, {
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS, ...CHROMIUM_BALANCED_EXTRA],
    waitUntil,
    timeout,
    proxy,
    customHeaders,
    screenshot,
    noRotateUA,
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
  } = options;
  return launchScrape(url, {
    flags: [..._getEffectiveBaseFlags(), ...CHROMIUM_COMMON_FLAGS],
    waitUntil,
    timeout,
    proxy,
    customHeaders,
    screenshot,
    noRotateUA,
    blockPatterns: HEAVY_BLOCK_PATTERNS,
  });
}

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
  if (proxy) try { const pu = new URL(proxy); pu.username = ''; pu.password = ''; poolProxyClean = pu.href; } catch {}
  const launchFlags = proxy ? [...baseFlags, `--proxy-server=${poolProxyClean}`] : baseFlags;

  const { engines, isFirefox } = _buildBrowserEngines(launchFlags);
  const mutex = _createMutex();
  let _urlCount = 0;

  // why: rebrowser-patches applied once at pool creation (same as launchScrape)
  if (!isFirefox) {
    try {
      execFileSync(
        process.execPath,
        [require.resolve('rebrowser-patches/scripts/patcher.js'), 'patch', '--packageName', 'playwright-core'],
        { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', timeout: 15000 },
      );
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
            try { await _poolBrowser.close(); } catch {}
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
      await mutex.run(async () => { _urlCount++; });
      return _poolBrowser.createIncognitoBrowserContext();
    },
    /** Return (close) a borrowed context. Idempotent, safe to call with null. */
    return: async (ctx) => {
      if (ctx) {
        try { await ctx.close(); } catch {}
      }
    },
    /** Close the shared browser instance. Idempotent. */
    close: async () => {
      if (_poolBrowser) {
        _untrackBrowser(_poolBrowser);
        try { await _poolBrowser.close(); } catch {}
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
    try { await _poolBrowser.close(); } catch {}
    _poolBrowser = null;
  }
}
