// SPDX-License-Identifier: MIT
// ─── TLS FINGERPRINT REGISTRY ──────────────────────────────────────────────────
// Centralized TLS fingerprint profiles for HTTP-tier impersonation.
// Provides profile coherence validation and header building.
// Transport implementations moved to transport.mjs.

import { validateHeader } from './ssrf.mjs';

/** @typedef {{
 *   impitProfile: string|null,
 *   userAgent: string,
 *   secChUa: string,
 *   family: 'chrome'|'firefox'|'safari'|'ios'|'edge',
 *   version: number,
 * }} TlsProfile */

/** @type {Record<string, TlsProfile>} */
export const TLS_PROFILES = {
  // Chrome family — natively supported by impit (no fallback)
  chrome124: {
    impitProfile: 'chrome124',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    secChUa: '"Not_A Brand";v="8", "Chromium";v="124", "Google Chrome";v="124"',
    family: 'chrome',
    version: 124,
  },
  chrome131: {
    impitProfile: 'chrome131',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    secChUa: '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    family: 'chrome',
    version: 131,
  },
  chrome136: {
    impitProfile: 'chrome136',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
    secChUa: '"Google Chrome";v="136", "Chromium";v="136", "Not_A Brand";v="24"',
    family: 'chrome',
    version: 136,
  },
  chrome142: {
    impitProfile: 'chrome142',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    secChUa: '"Google Chrome";v="142", "Chromium";v="142", "Not_A Brand";v="24"',
    family: 'chrome',
    version: 142,
  },

  // Firefox family — 120 falls back to 128; 128 native
  firefox120: {
    impitProfile: 'firefox128',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0',
    secChUa: '',
    family: 'firefox',
    version: 120,
  },
  firefox128: {
    impitProfile: 'firefox128',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
    secChUa: '',
    family: 'firefox',
    version: 128,
  },
  firefox133: {
    impitProfile: 'firefox133',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
    secChUa: '',
    family: 'firefox',
    version: 133,
  },
  firefox135: {
    impitProfile: 'firefox135',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0',
    secChUa: '',
    family: 'firefox',
    version: 135,
  },
  firefox144: {
    impitProfile: 'firefox144',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:144.0) Gecko/20100101 Firefox/144.0',
    secChUa: '',
    family: 'firefox',
    version: 144,
  },

  // Safari/iOS family — impit has iOS only; desktop Safari falls back to iOS
  safari17: {
    impitProfile: 'ios18',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    secChUa: '',
    family: 'safari',
    version: 17,
  },
  safari18: {
    impitProfile: 'ios18',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    secChUa: '',
    family: 'safari',
    version: 18,
  },
  ios17: {
    impitProfile: 'ios18',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    secChUa: '',
    family: 'ios',
    version: 17,
  },
  ios18: {
    impitProfile: 'ios18',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    secChUa: '',
    family: 'ios',
    version: 18,
  },

  // Edge family — impit has no Edge support; map to nearest Chrome
  edge120: {
    impitProfile: 'chrome116',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
    secChUa: '"Microsoft Edge";v="120", "Chromium";v="120", "Not_A Brand";v="8"',
    family: 'edge',
    version: 120,
  },
  edge124: {
    impitProfile: 'chrome124',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0',
    secChUa: '"Microsoft Edge";v="124", "Chromium";v="124", "Not_A Brand";v="24"',
    family: 'edge',
    version: 124,
  },

  // Edge family — modern versions (impit maps to nearest Chrome)
  edge130: {
    impitProfile: 'chrome131',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
    secChUa: '"Microsoft Edge";v="130", "Chromium";v="130", "Not_A Brand";v="24"',
    family: 'edge',
    version: 130,
  },
  edge136: {
    impitProfile: 'chrome136',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36 Edg/136.0.0.0',
    secChUa: '"Microsoft Edge";v="136", "Chromium";v="136", "Not_A Brand";v="24"',
    family: 'edge',
    version: 136,
  },

  // Safari iOS family — native impit profiles (ios17, ios18)
  safari17_ios: {
    impitProfile: 'ios17',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    secChUa: '',
    family: 'ios',
    version: 17,
  },
  safari18_ios: {
    impitProfile: 'ios18',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    secChUa: '',
    family: 'ios',
    version: 18,
  },

  // Chrome Android family — native impit Chrome profiles with Android UA
  chrome120_android: {
    impitProfile: 'chrome124',
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    secChUa: '"Google Chrome";v="120", "Chromium";v="120", "Not_A Brand";v="24"',
    family: 'chrome',
    version: 120,
  },
  chrome131_android: {
    impitProfile: 'chrome131',
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    secChUa: '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    family: 'chrome',
    version: 131,
  },
};

/** List of all available profile keys. */
export const TLS_PROFILE_KEYS = Object.keys(TLS_PROFILES);

/** Default profile when none specified — Chrome 131 (widely supported, modern). */
export const DEFAULT_TLS_PROFILE = 'chrome131';

/**
 * Get a TLS profile by key with fallback to default.
 * @param {string} [key]
 * @returns {TlsProfile}
 */
export function getTlsProfile(key) {
  if (key && TLS_PROFILES[key]) return TLS_PROFILES[key];
  if (key && !TLS_PROFILES[key]) {
    console.warn(
      `[tls-fingerprint] Unknown profile "${key}", falling back to ${DEFAULT_TLS_PROFILE}`,
    );
  }
  return TLS_PROFILES[DEFAULT_TLS_PROFILE];
}

/**
 * Validate that HTTP headers are coherent with a TLS profile.
 * Mismatched headers (e.g., Chrome TLS fingerprint with Firefox UA) are detectable by anti-bot systems.
 *
 * @param {string} profileKey - TLS profile key
 * @param {Record<string, string>} headers - HTTP headers to validate
 * @returns {{coherent: boolean, mismatches: string[]}}
 */
export function validateProfileCoherence(profileKey, headers) {
  const profile = getTlsProfile(profileKey);
  const mismatches = [];
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

  // User-Agent coherence
  const ua = h['user-agent'] || '';
  if (ua) {
    // Use tokens unique to each family to avoid cross-family false positives
    // Chrome/Edge: "Chrome/" or "Edg/"; Firefox: "Firefox/"; Safari: "Version/"; iOS: "Mobile/"
    const familyToken =
      profile.family === 'chrome'
        ? 'Chrome/'
        : profile.family === 'firefox'
          ? 'Firefox/'
          : profile.family === 'safari'
            ? 'Version/'
            : profile.family === 'ios'
              ? 'Mobile/'
              : 'Edg/';
    if (!ua.includes(familyToken)) {
      mismatches.push(
        `User-Agent family mismatch: expected ${familyToken}, got ${ua.slice(0, 80)}`,
      );
    }
  }

  // Sec-CH-UA coherence (Chrome/Edge only)
  if (profile.secChUa && h['sec-ch-ua']) {
    const expectedBrand = profile.family === 'edge' ? 'Microsoft Edge' : 'Google Chrome';
    if (!h['sec-ch-ua'].includes(expectedBrand)) {
      mismatches.push(
        `Sec-CH-UA brand mismatch: expected ${expectedBrand}, got ${h['sec-ch-ua'].slice(0, 80)}`,
      );
    }
    const versionMatch = h['sec-ch-ua'].match(
      new RegExp(`"${expectedBrand.replace(' ', '\\s')}"?;v="(\\d+)"`),
    );
    if (versionMatch) {
      const headerVersion = parseInt(versionMatch[1], 10);
      if (Math.abs(headerVersion - profile.version) > 2) {
        mismatches.push(
          `Sec-CH-UA version drift: expected ~${profile.version}, got ${headerVersion}`,
        );
      }
    }
  }

  // Sec-CH-UA-Platform coherence
  if (h['sec-ch-ua-platform']) {
    const platform = h['sec-ch-ua-platform'].replace(/^"|"$/g, '');
    const uaPlatform = ua.includes('Windows')
      ? 'Windows'
      : ua.includes('Macintosh')
        ? 'macOS'
        : ua.includes('Linux')
          ? 'Linux'
          : ua.includes('Android')
            ? 'Android'
            : 'iOS';
    if (platform !== uaPlatform) {
      mismatches.push(
        `Sec-CH-UA-Platform mismatch: header="${platform}", UA suggests="${uaPlatform}"`,
      );
    }
  }

  // Sec-CH-UA-Mobile coherence
  if (h['sec-ch-ua-mobile'] !== undefined) {
    const isMobile = h['sec-ch-ua-mobile'] === '?1';
    const uaMobile = ua.includes('Mobile') || ua.includes('Android') || ua.includes('iPhone');
    if (isMobile !== uaMobile) {
      mismatches.push(
        `Sec-CH-UA-Mobile mismatch: header=${isMobile ? '?1' : '?0'}, UA suggests=${uaMobile}`,
      );
    }
  }

  return {
    coherent: mismatches.length === 0,
    mismatches,
  };
}

/**
 * Build coherent headers for a TLS profile.
 * @param {string} profileKey
 * @param {Record<string, string>} [extraHeaders={}]
 * @returns {Record<string, string>}
 */
export function buildCoherentHeaders(profileKey, extraHeaders = {}) {
  const profile = getTlsProfile(profileKey);
  const headers = {
    'User-Agent': profile.userAgent,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br',
    ...extraHeaders,
  };
  // Header-injection guard: CRLF in any value (or a non-token key) is a
  // request-smuggling vector on the wire AND corrupts the curl-cffi line
  // protocol (a value containing "\n__STATUS__ 200" forges records)
  for (const [k, v] of Object.entries(headers)) validateHeader(k, String(v));
  if (profile.secChUa) {
    headers['Sec-CH-UA'] = profile.secChUa;
    const isMobile =
      profile.userAgent.includes('Mobile') ||
      profile.userAgent.includes('Android') ||
      profile.userAgent.includes('iPhone');
    headers['Sec-CH-UA-Mobile'] = isMobile ? '?1' : '?0';
    const platform = profile.userAgent.includes('Windows')
      ? '"Windows"'
      : profile.userAgent.includes('Macintosh')
        ? '"macOS"'
        : profile.userAgent.includes('Linux')
          ? '"Linux"'
          : profile.userAgent.includes('Android')
            ? '"Android"'
            : '"iOS"';
    headers['Sec-CH-UA-Platform'] = platform;
    headers['Sec-Fetch-Dest'] = 'document';
    headers['Sec-Fetch-Mode'] = 'navigate';
    headers['Sec-Fetch-Site'] = 'none';
    headers['Sec-Fetch-User'] = '?1';
  }
  return headers;
}

/**
 * Get a random TLS profile for JA3 diversity (Scrapling pattern).
 * @param {string[]} [families] - Restrict to specific families
 * @returns {TlsProfile}
 */
export function getRandomTlsProfile(families) {
  const keys = families
    ? TLS_PROFILE_KEYS.filter((k) => families.includes(TLS_PROFILES[k].family))
    : TLS_PROFILE_KEYS;
  const key = keys[Math.floor(Math.random() * keys.length)];
  return TLS_PROFILES[key];
}

// Re-export transport utilities from transport.mjs for backward compatibility
export {
  getTransport,
  getBestTransport,
  hasNativeTlsFingerprint,
  _adaptRawResponse,
} from './transport.mjs';
