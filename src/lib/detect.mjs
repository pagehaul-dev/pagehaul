// SPDX-License-Identifier: MIT
// ─── BROWSER DETECTION MODULE ─────────────────────────────────────────────────
// Detects installed browsers on the system, classifies resource usage,
// and selects the best option for the current environment.
//
// Detection runs once at startup (synchronous). Priority:
//   1. PAGEHAUL_BROWSER env var (explicit override)
//   2. CHROMIUM_PATH env var (existing Termux path)
//   3. PATH scan via execFileSync('which', ...)
//   4. macOS /Applications/ paths via fs.existsSync
//
// Each browser is classified into a resource tier with an icon:
//   ⚡ Instant  (0-5 MB)   — HTTP only, no browser needed
//   🟢 Light   (20-40 MB)  — Anti-detection HTTP client
//   🟡 Medium  (150-250 MB) — Browser with memory flags
//   🔴 Heavy   (300-400 MB) — Full browser render

import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

// ─── Browser registry ─────────────────────────────────────────────────────────
// why: ordered list — each entry defines a candidate binary to probe.
// Linux names come from common package manager outputs.
const CANDIDATES = [
  // Chromium-family (Linux)
  { name: 'chromium-browser', id: 'chromium', engine: 'chromium', fingerprintCoherent: true },
  { name: 'chromium', id: 'chromium', engine: 'chromium', fingerprintCoherent: true },
  { name: 'google-chrome-stable', id: 'chrome', engine: 'chromium', fingerprintCoherent: true },
  { name: 'google-chrome', id: 'chrome', engine: 'chromium', fingerprintCoherent: true },
  { name: 'microsoft-edge-stable', id: 'edge', engine: 'chromium', fingerprintCoherent: false },
  // Firefox (cross-platform)
  { name: 'firefox', id: 'firefox', engine: 'firefox', fingerprintCoherent: false },
];

// why: macOS has predictable application bundle paths — no `which` needed
const MACOS_PATHS = [
  {
    path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    id: 'chrome',
    engine: 'chromium',
    fingerprintCoherent: true,
    name: 'Google Chrome',
  },
  {
    path: '/Applications/Chromium.app/Contents/MacOS/Chromium',
    id: 'chromium',
    engine: 'chromium',
    fingerprintCoherent: true,
    name: 'Chromium',
  },
  {
    path: '/Applications/Firefox.app/Contents/MacOS/firefox',
    id: 'firefox',
    engine: 'firefox',
    fingerprintCoherent: false,
    name: 'Firefox',
  },
  {
    path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    id: 'edge',
    engine: 'chromium',
    fingerprintCoherent: false,
    name: 'Microsoft Edge',
  },
];

// why: resource estimates guide user expectations and installer tier choices
const RESOURCE_MAP = {
  chromium: { ram: { balanced: 200, heavy: 350 }, tier: 'medium', icon: '🟡', label: 'Medium' },
  chrome: { ram: { balanced: 200, heavy: 350 }, tier: 'medium', icon: '🟡', label: 'Medium' },
  edge: { ram: { balanced: 200, heavy: 350 }, tier: 'medium', icon: '🟡', label: 'Medium' },
  firefox: { ram: { balanced: 150, heavy: 250 }, tier: 'light', icon: '🟢', label: 'Light' },
};

const DISPLAY_NAMES = {
  chromium: 'Chromium',
  chrome: 'Google Chrome',
  edge: 'Microsoft Edge',
  firefox: 'Firefox',
};

// why: 2s timeout prevents hanging on slow storage or hung binaries
const VERSION_TIMEOUT = 2000;

// ─── Patchright cache detection ────────────────────────────────────────────────
// patchright downloads browsers to the Playwright browsers path, defaulting to
// ~/.cache/ms-playwright/<browser>-<revision>/. PLAYWRIGHT_BROWSERS_PATH overrides
// the default (Dockerfile.full sets /opt/pagehaul/browsers) — without honoring it,
// detection misses every browser installed in a container.
// headless: "shell" requires chromium_headless_shell binary specifically
// why V6: lazy getter — env must be readable at detection time, and tests need to
// vary it between calls without re-importing the module.
// Patchright (like Playwright) names browser dirs/binaries per platform (V6):
//   Linux:    chrome-linux64/chrome, chrome-headless-shell-linux64/chrome-headless-shell, firefox/firefox
//   Windows:  chrome-win64/chrome.exe, chrome-headless-shell-win64/chrome-headless-shell.exe, firefox/firefox.exe
//   macOS:    chrome-mac/chrome, chrome-headless-shell-mac/chrome-headless-shell, firefox/firefox
const _isWin = process.platform === 'win32';
const _isMac = process.platform === 'darwin';
const _exe = _isWin ? '.exe' : '';
const _chromeBinDir = _isWin ? 'chrome-win64' : _isMac ? 'chrome-mac' : 'chrome-linux64';
const _chromeHeadlessBinDir = _isWin
  ? 'chrome-headless-shell-win64'
  : _isMac
    ? 'chrome-headless-shell-mac'
    : 'chrome-headless-shell-linux64';
const _chromeBin = `chrome${_exe}`;
const _chromeHeadlessBin = `chrome-headless-shell${_exe}`;
const _firefoxBin = `firefox${_exe}`;

const _PATCHRIGHT_CACHE_DIR = () =>
  process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), '.cache', 'ms-playwright');
const _PATCHRIGHT_BROWSERS = [
  {
    dirPattern: /^chromium_headless_shell-(\d+)$/,
    id: 'chromium',
    engine: 'chromium',
    fingerprintCoherent: true,
    // why: headless shell saves ~50-100MB vs full chromium — preferred for headless: "shell"
    binaryRel: join(_chromeHeadlessBinDir, _chromeHeadlessBin),
  },
  {
    dirPattern: /^chromium-(\d+)$/,
    id: 'chromium',
    engine: 'chromium',
    fingerprintCoherent: true,
    binaryRel: join(_chromeBinDir, _chromeBin),
  },
  {
    dirPattern: /^firefox-(\d+)$/,
    id: 'firefox',
    engine: 'firefox',
    fingerprintCoherent: false,
    binaryRel: join('firefox', _firefoxBin),
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Probe a binary path with `--version` and return the version string.
 * @param {string} binPath - Absolute path to the binary
 * @returns {string|null} Version string or null on failure
 */
function probeVersion(binPath) {
  try {
    const out = execFileSync(binPath, ['--version'], {
      timeout: VERSION_TIMEOUT,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    // why: extract version number — output varies: "Chromium 120.0.6099.210", "Google Chrome 120.0.6099.109 ..."
    const match = out.trim().match(/(\d+\.\d+\.\d+\.\d+)/);
    return match ? match[1] : out.trim().split('\n')[0];
  } catch {
    return null;
  }
}

/**
 * Find a binary on PATH via `which`.
 * @param {string} name - Binary name
 * @returns {string|null} Absolute path or null
 */
function which(name) {
  try {
    return (
      execFileSync('which', [name], {
        timeout: VERSION_TIMEOUT,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      })
        .trim()
        .split('\n')[0] || null
    );
  } catch {
    return null;
  }
}

// ─── Core detection ───────────────────────────────────────────────────────────

// why: results cache — detection runs once per process lifetime, not per invocation
let _cachedBrowsers = null;

/**
 * Detect all installed browsers on the system.
 * Returns an array of BrowserInfo objects sorted by preference.
 * Results are cached after first call (detection is expensive).
 *
 * @returns {Array<{ id: string, name: string, path: string, engine: string, fingerprintCoherent: boolean, version: string|null, ram: { balanced: number, heavy: number }, tier: string, icon: string }>}
 */
export function detectBrowsers() {
  if (_cachedBrowsers) return _cachedBrowsers;

  const seen = new Set();
  const results = [];

  // 1. Check env var overrides
  const envPath = process.env.CHROMIUM_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  if (envPath && fs.existsSync(envPath)) {
    // why: env vars override detection — trust the user's explicit configuration
    const candidate = envPath.includes('firefox')
      ? { id: 'firefox', engine: 'firefox', fingerprintCoherent: false }
      : envPath.includes('edge')
        ? { id: 'edge', engine: 'chromium', fingerprintCoherent: false }
        : { id: 'chromium', engine: 'chromium', fingerprintCoherent: true };
    const version = probeVersion(envPath);
    results.push({
      id: candidate.id,
      name: DISPLAY_NAMES[candidate.id],
      path: envPath,
      engine: candidate.engine,
      fingerprintCoherent: candidate.fingerprintCoherent,
      version,
      ...RESOURCE_MAP[candidate.id],
    });
    // CHROMIUM_PATH/PUPPETEER_EXECUTABLE_PATH is an explicit user override — it
    // takes priority over PATH, /Applications, and the cache scan, so return it
    // alone. Without this, macOS real /Applications browsers (chrome/firefox/edge)
    // leak in as extra results and the override is not exclusive.
    return results;
  }

  // 2. PATH scan (Linux / cross-platform)
  for (const c of CANDIDATES) {
    if (seen.has(c.id)) continue;
    const binPath = which(c.name);
    if (!binPath) continue;
    const version = probeVersion(binPath);
    results.push({
      id: c.id,
      name: DISPLAY_NAMES[c.id],
      path: binPath,
      engine: c.engine,
      fingerprintCoherent: c.fingerprintCoherent,
      version,
      ...RESOURCE_MAP[c.id],
    });
    seen.add(c.id);
  }

  // 3. macOS /Applications/ paths
  for (const m of MACOS_PATHS) {
    if (seen.has(m.id)) continue;
    if (!fs.existsSync(m.path)) continue;
    const version = probeVersion(m.path);
    results.push({
      id: m.id,
      name: m.name,
      path: m.path,
      engine: m.engine,
      fingerprintCoherent: m.fingerprintCoherent,
      version,
      ...RESOURCE_MAP[m.id],
    });
    seen.add(m.id);
  }

  // 4. patchright cache scan (~/.cache/ms-playwright/)
  // Priority: env var > PATH > cache. Skip if id already found above.
  // Two-pass: headless_shell first (saves ~50-100MB RAM), then full chromium.
  // Alphabetical readdir order means chromium-XXXX sorts before chromium_headless_shell-XXXX,
  // so a single pass would always pick the heavier full binary — two passes fix this.
  try {
    const cacheDir = _PATCHRIGHT_CACHE_DIR();
    const cacheEntries = fs.readdirSync(cacheDir);
    const matched = new Set(); // track matched entries to skip in pass 2
    // Pass 1: headless_shell (preferred — lighter RAM footprint)
    for (const entry of cacheEntries) {
      const cfg = _PATCHRIGHT_BROWSERS[0]; // chromium_headless_shell
      if (!cfg.dirPattern.test(entry)) continue;
      if (seen.has(cfg.id)) continue;
      const binPath = join(cacheDir, entry, cfg.binaryRel);
      if (!fs.existsSync(binPath)) continue;
      const version = probeVersion(binPath);
      results.push({
        id: cfg.id,
        name: DISPLAY_NAMES[cfg.id],
        path: binPath,
        engine: cfg.engine,
        fingerprintCoherent: cfg.fingerprintCoherent,
        version,
        ...RESOURCE_MAP[cfg.id],
      });
      seen.add(cfg.id);
      matched.add(entry);
    }
    // Pass 2: remaining patterns (full chromium, firefox)
    for (const entry of cacheEntries) {
      if (matched.has(entry)) continue;
      for (let i = 1; i < _PATCHRIGHT_BROWSERS.length; i++) {
        const cfg = _PATCHRIGHT_BROWSERS[i];
        if (!cfg.dirPattern.test(entry)) continue;
        if (seen.has(cfg.id)) break;
        const binPath = join(cacheDir, entry, cfg.binaryRel);
        if (!fs.existsSync(binPath)) continue;
        const version = probeVersion(binPath);
        results.push({
          id: cfg.id,
          name: DISPLAY_NAMES[cfg.id],
          path: binPath,
          engine: cfg.engine,
          fingerprintCoherent: cfg.fingerprintCoherent,
          version,
          ...RESOURCE_MAP[cfg.id],
        });
        seen.add(cfg.id);
        break;
      }
    }
  } catch {
    // cache dir may not exist — not an error
  }

  // why: preference sort — Chromium (fingerprint coherence) > Chrome > Firefox > Edge
  // Tiebreakers are not needed since each id is unique after dedup
  const order = { chromium: 0, chrome: 1, firefox: 2, edge: 3 };
  results.sort((a, b) => (order[a.id] ?? 99) - (order[b.id] ?? 99));

  _cachedBrowsers = results;
  return results;
}

/**
 * Select the best browser for the current environment.
 * Checks PAGEHAUL_BROWSER env var first, then picks by preference.
 *
 * @param {Object} [preferences] - Optional selection overrides
 * @param {string} [preferences.prefer] - Preferred browser id ('chrome', 'firefox', etc.)
 * @returns {Object|null} Browser info object, or null if no browser found
 */
export function selectBrowser(preferences = {}) {
  // why: explicit env override is the highest priority — user said what they want
  const envBrowser = process.env.PAGEHAUL_BROWSER;
  if (envBrowser && envBrowser !== 'auto') {
    const browsers = detectBrowsers();
    const match = browsers.find((b) => b.id === envBrowser);
    if (match) return match;
    // why: warn but don't crash — user requested unavailable browser, fall through to auto
    console.warn(
      `[config] PAGEHAUL_BROWSER=${envBrowser} but browser not found — falling back to auto-detect`,
    );
  }

  const browsers = detectBrowsers();
  if (browsers.length === 0) return null;

  // why: explicit preference from --browser flag or config file
  if (preferences.prefer) {
    const match = browsers.find((b) => b.id === preferences.prefer);
    if (match) return match;
  }

  // why: default selection — first in priority-sorted array
  return browsers[0];
}

// ─── Display helpers ──────────────────────────────────────────────────────────

/**
 * Print startup browser info under --verbose mode.
 * @param {Object} [options]
 * @param {boolean} [options.quiet=false] - Suppress normal output (only warn on missing)
 */
export function printBrowserInfo(options = {}) {
  const browser = selectBrowser();

  if (!browser) {
    console.error('[config] WARNING: No browser found. Balanced/heavy tiers unavailable.');
    console.error('         Install Chromium or set the CHROMIUM_PATH environment variable');
    return;
  }

  if (options.verbose) {
    const coherenceLabel = browser.fingerprintCoherent
      ? 'available (patchright)'
      : 'unavailable (patchright is Chromium-only)';
    console.error(`[config] Browser: ${browser.name} (${browser.path}) ${browser.icon}`);
    console.error(`[config] Fingerprint coherence: ${coherenceLabel}`);
    console.error('[config] Tiers: ultralight ⚡ | light 🟢 | balanced 🟡 | heavy 🔴');
  }
}

// why: reset cached detection — used by tests only, never called in production
export function _resetDetectionCache() {
  _cachedBrowsers = null;
}
