// SPDX-License-Identifier: MIT
// ─── Browser Launch & Detection ────────────────────────────────────────────────
// Engine building, flags, browser detection, chromium path resolution

import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
import { selectBrowser, detectBrowsers } from './detect.mjs';
import { BROWSER_LAUNCH_TIMEOUT_MS } from './constants.mjs';

// Flags that only Chromium understands (patchright-specific)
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

// Base flags shared by all Chromium tiers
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
  // Feature disable merge — Chromium keeps only the LAST --disable-features flag
  '--disable-features=VizDisplayCompositor,ThirdPartyStoragePartitioning,HttpsUpgrades,OptimizationHints,Translate,AcceptCHFrame,MediaRouter,ProcessPerSiteUpToMainFrameThreshold,IsolateSandboxedIframes,WebTransport',
  '--disable-component-update',
  '--disable-service-worker',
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

// Shared flags for both balanced/heavy
export const CHROMIUM_COMMON_FLAGS = [
  '--block-new-web-contents',
  '--disk-cache-size=1',
  '--media-cache-size=1',
];

// Balanced tier extra flags (aggressive resource savings)
export const CHROMIUM_BALANCED_EXTRA = [
  '--disable-default-apps',
  '--aggressive-cache-discard',
  '--disable-cache',
  '--disable-application-cache',
  '--disable-offline-autofill',
  // Block images at blink engine level — prevents connection establishment entirely
  '--blink-settings=imagesEnabled=false',
];

// Why: exported for use by both tier-decision.mjs TIER_FETCH and pool path in scrape.mjs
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

// WebRTC leak prevention flags
export const WEBRTC_FLAGS = ['--disable-webrtc'];

// Default viewport — emulate Android Chrome for smaller DOM/JS (saves RAM on 2.7GB devices)
export const DEFAULT_VIEWPORT = { width: 1280, height: 720 };

let _detectedBrowser = null;
let _effectiveBaseFlags = null;

function getDetectedBrowser() {
  if (_detectedBrowser === null) _detectedBrowser = selectBrowser();
  return _detectedBrowser;
}

// Check if we need --no-sandbox (Termux/Android)
function _needsNoSandbox() {
  if (process.platform === 'android') return true;
  return existsSync('/data/data/com.termux');
}

// why: Dockerfile.full declares ENV CHROMIUM_FLAGS and this file never read it, so the
// full image launched Chromium with a sandbox it cannot build — a container has no user
// namespace for it and the image runs as a non-root USER, so the setuid fallback is gone
// too. Browser tiers died on "No usable sandbox" in the one image that exists to run
// them. Honouring the variable is what makes that ENV true. It is set by the image, and
// whoever launches the process can already choose the browser and its path.
function _flagsFromEnv() {
  return (process.env.CHROMIUM_FLAGS ?? '').split(/\s+/).filter(Boolean);
}

export function _getEffectiveBaseFlags() {
  if (_effectiveBaseFlags === null) {
    const needsNoSandbox = _needsNoSandbox();
    if (needsNoSandbox) {
      console.error(
        '[pagehaul] WARNING: --no-sandbox active (Termux/Android detected) — renderer is unsandboxed; only browse trusted sites',
      );
    }
    _effectiveBaseFlags = needsNoSandbox
      ? ['--no-sandbox', '--disable-setuid-sandbox', ...CHROMIUM_BASE_FLAGS]
      : [...CHROMIUM_BASE_FLAGS];
    // appended last so an operator's flags win, and deduped so android + an explicit
    // CHROMIUM_FLAGS does not pass --no-sandbox twice
    for (const flag of _flagsFromEnv()) {
      if (!_effectiveBaseFlags.includes(flag)) _effectiveBaseFlags.push(flag);
    }
  }
  return _effectiveBaseFlags;
}

function getChromiumPath() {
  const browser = getDetectedBrowser();
  const p =
    browser?.path ||
    process.env.CHROMIUM_PATH ||
    '/data/data/com.termux/files/usr/bin/chromium-browser';
  if (!existsSync(p)) {
    console.warn('[pagehaul] Chromium not found — browser tiers will fail');
    return null;
  }
  return p;
}

/**
 * Build browser engine launch configurations.
 * @param {string[]} launchFlags
 * @param {string|null} proxyUrl
 * @param {Object|null} env
 * @returns {Promise<{engines: Array, isFirefox: boolean}>}
 */
export async function buildBrowserEngines(launchFlags = [], proxyUrl = null, env = null) {
  const browser = getDetectedBrowser();
  const isFirefox = browser?.engine === 'firefox';
  const chromiumPath = getChromiumPath();
  const proxyOption = proxyUrl ? { server: proxyUrl } : undefined;

  // Filter out Chromium-specific --proxy-server from args — proxy is via Playwright API
  const chromiumFlags = launchFlags.filter((f) => !f.startsWith('--proxy-server'));

  // Filter Chromium-only flags before Firefox launch
  const firefoxFlags = chromiumFlags.filter((f) => !CHROMIUM_ONLY.has(f.split('=')[0]));

  // Resolve Firefox path independently
  const firefoxPath = (() => {
    if (isFirefox) return browser?.path;
    const allDetected = detectBrowsers();
    const ff = allDetected.find((b) => b.engine === 'firefox');
    return ff?.path || null;
  })();

  // why: stock system Firefox lacks Playwright's juggler patches — passing it as
  // executablePath sends -juggler-pipe and hangs until TimeoutError. Only pass
  // executablePath for patchright-managed Firefox binaries (under ms-playwright);
  // otherwise omit it so Playwright resolves its own managed Firefox (clean "not
  // found" error instead of a hang).
  function _isManagedFirefoxPath(p) {
    return typeof p === 'string' && p.includes('ms-playwright') && p.includes('firefox');
  }

  function _firefoxLaunchOptions(executablePath) {
    const opts = {
      headless: true,
      proxy: proxyOption,
      args: firefoxFlags,
      env: env || undefined,
      timeout: BROWSER_LAUNCH_TIMEOUT_MS,
    };
    if (_isManagedFirefoxPath(executablePath)) opts.executablePath = executablePath;
    return opts;
  }

  const launchFirefox = async () => {
    const { firefox } = require('patchright-core');
    return firefox.launch(_firefoxLaunchOptions(isFirefox ? browser.path : firefoxPath));
  };

  const launchFirefoxPersistent = async (userDataDir) => {
    const { firefox } = require('patchright-core');
    return firefox.launchPersistentContext(
      userDataDir,
      _firefoxLaunchOptions(isFirefox ? browser.path : firefoxPath),
    );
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
          // why: match launch() above and Firefox's launchPersistentContext — session mode
          // must use the same detected headless-shell binary, not patchright-core's default
          // (full chromium), or --session silently runs the heavier build.
          executablePath: chromiumPath,
          headless: true,
          proxy: proxyOption,
          args: chromiumFlags,
          env: env || undefined,
        });
      },
    });
  }

  // Firefox fallback — when Chromium is selected, append Firefox as last resort.
  // _firefoxLaunchOptions already omits executablePath for system (non-managed)
  // Firefox, letting Playwright resolve its own managed binary (clean "not found"
  // error if absent instead of a juggler hang). Pool priming catches launch errors
  // separately (primePoolWithBrowser try/catch), so CI never crashes on it.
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
