// SPDX-License-Identifier: MIT
// ─── USER-AGENT ROTATION ─────────────────────────────────────────────────────
// Embedded list of real Chrome/Firefox/Edge UAs (2024-2025 versions).
// Random selection per request defeats basic UA fingerprinting.
// ponytail: got-scraping already rotates internally; this covers light/Chromium tiers.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// ponytail: lazy-read patchright's browsers.json to get the exact Chromium major version.
// Prevents the classic fingerprint mismatch: UA claims Chrome 131, binary is 149.
let _chromiumMajor = null;
function _getChromiumMajor() {
  if (_chromiumMajor !== null) return _chromiumMajor;
  try {
    const browsers = require('patchright-core/browsers.json');
    const entry = (browsers.browsers || []).find(
      (b) => b.name === 'chromium' && b.installByDefault,
    );
    if (entry?.browserVersion) {
      const major = parseInt(entry.browserVersion.split('.')[0], 10);
      if (!isNaN(major)) _chromiumMajor = major;
    }
  } catch {
    /* patchright-core not installed — leave null, no matching */
  }
  return _chromiumMajor;
}

const UAS = [
  // Chrome on Android
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 13; Redmi Note 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 13; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; OnePlus 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; SM-A346B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 13; Redmi 13C) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
  // Chrome on Desktop
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  // Firefox on Android
  'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  'Mozilla/5.0 (Android 13; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0',
  'Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0',
  'Mozilla/5.0 (Android 13; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0',
  // Firefox on Desktop
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:126.0) Gecko/20100101 Firefox/126.0',
  'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:127.0) Gecko/20100101 Firefox/127.0',
  // Edge on Desktop
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36 Edg/125.0.0.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
  // Safari on macOS
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
];

/**
 * Return a random real User-Agent string from the embedded list.
 * Used by light tier and Chromium tiers to rotate fingerprints per request.
 * @returns {string} A real browser User-Agent string
 */
export function randomUA() {
  return UAS[Math.floor(Math.random() * UAS.length)];
}

/**
 * Rewrite a Chrome/Edge UA's version to match the driven Chromium binary.
 * Prevents fingerprint mismatch: UA claims Chrome 131 while binary is 149.
 * Returns the original string if not a Chrome/Edge UA or if version is unavailable.
 * @param {string} ua - User-Agent string
 * @returns {string} UA with Chrome version matched to binary (or unchanged)
 */
export function matchUAVersion(ua) {
  const major = _getChromiumMajor();
  if (!major) return ua;
  return ua.replace(/(Chrome\/)\d+(\.\d+\.\d+\.\d+)/, `$1${major}$2`);
}

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Redmi 4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

// Honest UA for HTTP tiers: names the tool and a contact URL (Scrapy convention)
// instead of posing as a browser. Browser tiers must keep real browser UAs — a
// TLS/UA mismatch under patchright is itself a detection signal.
let _honestUA = null;
export function getHonestUA() {
  if (_honestUA) return _honestUA;
  let version = '0.0.0';
  try {
    version = require('../package.json').version;
  } catch {
    /* package.json unavailable — keep fallback */
  }
  _honestUA = `pagehaul/${version} (+https://github.com/pagehaul-dev/pagehaul)`;
  return _honestUA;
}

export { UAS };

// ponytail: getUAs() removed — callers can use randomUA() or access UAS via the module
// if needed for testing, use randomUA() in a loop to sample from the list.
