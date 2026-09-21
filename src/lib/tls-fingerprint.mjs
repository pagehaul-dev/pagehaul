// SPDX-License-Identifier: MIT
// ─── TLS FINGERPRINT REGISTRY ──────────────────────────────────────────────────
// Centralized TLS fingerprint profiles for HTTP-tier impersonation.
// Provides profile coherence validation and a Transport abstraction for
// pluggable backends (impit, undici, curl-cffi, tls-client).
//
// Profiles are keyed by canonical name. Each profile specifies:
// - impitProfile: nearest impit browser version (fallback when unsupported)
// - userAgent: matching User-Agent string for header coherence
// - secChUa: Sec-CH-UA header value for Client Hints coherence
//
// NOTE: impit 0.14.3 Browser enum (live-verified via Object.getOwnPropertyNames):
// Chrome: 100, 101, 104, 107, 110, 116, 124, 125, 131, 136, 142
// Firefox: 128, 133, 135, 144
// iOS: 18 only. No desktop Safari, no Edge support.
// Unavailable profiles fall back to the nearest supported impit version
// (safari17/18 → ios18, edge120/124 → chrome116/124, firefox120 → firefox128).
// Edge's fallback stays realistic (real Edge has Chrome-family TLS); desktop
// Safari gets iOS TLS — an accepted fallback, noted here for operators.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url); // ESM shim — bare require() is undefined (probe below)
import {
  _getImpitClient,
  _getProxyAgent,
  _wrapTransportError,
  _readBodyWithLimit,
  followRedirects,
} from './fetch.mjs';
import { assertUrlSafe, validateHeader } from './ssrf.mjs';
import { PagehaulError, TIMEOUT_ERROR } from './errors.mjs';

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

  // Safari/iOS family — impit only supports ios18 (maps to Safari 18)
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
    headers['Sec-CH-UA-Mobile'] = profile.family === 'ios' ? '?1' : '?0';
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

// ─── TRANSPORT INTERFACE ───────────────────────────────────────────────────────
// Abstract transport layer for pluggable HTTP backends. All implementations
// share one executor (_runTransport): SSRF entry validation via ssrf.mjs,
// per-hop redirect chain via fetch.mjs followRedirects (SSRF + PagehaulError
// taxonomy), coded TIMEOUT_ERROR wrap, body-size cap. A backend only supplies
// the per-hop fetch — one fix to the shared machinery lands in every transport
// (prevents the sibling-drift class V1/V4 keep re-fixing).

/**
 * @interface Transport
 * @property {string} name - Transport identifier
 * @property {string[]} supportedProfiles - Profile keys this transport serves
 *   (impit's list includes fallback-mapped profiles — nearest impit version)
 * @property {(url: string, options?: TransportOptions) => Promise<TransportResponse>} fetch
 * @property {() => Promise<void>} [close]
 */

/** @typedef {{
 *   method?: string,
 *   headers?: Record<string, string>,
 *   body?: string|Uint8Array,
 *   timeout?: number,
 *   followRedirects?: boolean,
 *   proxy?: string,
 *   tlsProfile?: string,
 *   signal?: AbortSignal,
 * }} TransportOptions */

/** @typedef {{
 *   status: number,
 *   statusText: string,
 *   headers: Record<string, string>,
 *   body: string,
 *   url: string,
 *   redirected: boolean,
 * }} TransportResponse */

const _isTimeoutErr = (err) =>
  err?.name === 'AbortError' ||
  err?.name === 'TimeoutError' ||
  err?.code === 'ABORT_ERR' ||
  /source: TimedOut/.test(err?.message || '');

/**
 * Shared transport executor: SSRF entry validation, per-hop redirect chain
 * (followRedirects adds SSRF + error taxonomy), TIMEOUT_ERROR wrap covering
 * connect AND mid-body stalls, body-size cap via _readBodyWithLimit.
 * @param {string} url
 * @param {TransportOptions} options
 * @param {(hopUrl: string) => Promise<Object>} oneHopFn - one HTTP hop, Response-like
 * @param {number} [defaultTimeout=20000] - ms, used when options.timeout absent
 * @returns {Promise<TransportResponse>}
 */
async function _runTransport(url, options, oneHopFn, defaultTimeout = 20000) {
  // SSRF: entry validation — throws SSRF_BLOCKED / DNS_LOOKUP_FAILED (fail-closed)
  await assertUrlSafe(url);
  const timeout = Number(options.timeout) || defaultTimeout;
  try {
    const response = await followRedirects(url, oneHopFn);
    const responseHeaders = {};
    for (const [k, v] of response.headers.entries()) responseHeaders[k] = v;
    // body read inside the SAME wrap — mid-body stalls fire the abort here
    // (flushed-partial-body hazard: an unflushed route never reaches this path)
    const body = await _readBodyWithLimit(response);
    return {
      status: response.status,
      statusText: response.statusText || '',
      headers: responseHeaders,
      body,
      url: response.url || url,
      redirected: response.url ? response.url !== url : false,
    };
  } catch (err) {
    if (_isTimeoutErr(err)) {
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    // why F8: coded, never raw — same contract as the fetch tiers
    // (fetch-abort-timeout.test.mjs pins the tiers; tls-transport pins these)
    throw _wrapTransportError(err) ?? err;
  }
}

// ─── IMPIT TRANSPORT ───────────────────────────────────────────────────────────
// impit for TLS fingerprint impersonation (Chrome/Firefox/iOS). Clients are
// LRU'd via fetch.mjs _getImpitClient (TLS connection pooling). Hops driven
// per-hop through followRedirects (impit constructed with followRedirects:false).

export const ImpitTransport = {
  name: 'impit',
  supportedProfiles: TLS_PROFILE_KEYS.filter((k) => TLS_PROFILES[k].impitProfile),

  /**
   * @param {string} url
   * @param {TransportOptions} options
   * @returns {Promise<TransportResponse>}
   */
  async fetch(url, options = {}) {
    const profileKey = options.tlsProfile || DEFAULT_TLS_PROFILE;
    const profile = getTlsProfile(profileKey);
    if (!profile.impitProfile) {
      throw new Error(`Profile ${profileKey} not supported by impit`);
    }
    const headers = buildCoherentHeaders(profileKey, options.headers);
    const timeout = Number(options.timeout) || 20000;
    const client = _getImpitClient({
      browser: profile.impitProfile,
      timeout,
      followRedirects: false, // per-hop SSRF + taxonomy via followRedirects()
      ...(options.proxy ? { proxyUrl: options.proxy } : {}),
    });
    return _runTransport(url, options, (u) =>
      client.fetch(u, {
        method: options.method || 'GET',
        headers,
        body: options.body,
        signal: options.signal,
      }),
    );
  },

  async close() {
    // impit clients are managed by the LRU in fetch.mjs
  },
};

// ─── UNDICI TRANSPORT ──────────────────────────────────────────────────────────
// Node's native fetch backend. NO TLS fingerprint impersonation — coherent
// headers only. Proxy via fetch.mjs _getProxyAgent LRU (never per-request —
// a per-request ProxyAgent leaks one connection pool per request).

export const UndiciTransport = {
  name: 'undici',
  supportedProfiles: TLS_PROFILE_KEYS,

  /**
   * @param {string} url
   * @param {TransportOptions} options
   * @returns {Promise<TransportResponse>}
   */
  async fetch(url, options = {}) {
    const profileKey = options.tlsProfile || DEFAULT_TLS_PROFILE;
    const headers = buildCoherentHeaders(profileKey, options.headers);
    const timeout = Number(options.timeout) || 20000;
    const fetchOpts = {
      method: options.method || 'GET',
      headers,
      body: options.body,
      redirect: 'manual', // per-hop SSRF + taxonomy via followRedirects()
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeout)])
        : AbortSignal.timeout(timeout),
    };
    if (options.proxy) fetchOpts.dispatcher = _getProxyAgent(options.proxy);
    return _runTransport(url, options, (u) => fetch(u, fetchOpts));
  },

  async close() {
    // ProxyAgents are managed by the LRU in fetch.mjs
  },
};

/**
 * Adapt a plain { status, url, headers, body } response (subprocess/SDK shape)
 * to the Response-like surface followRedirects + _readBodyWithLimit need.
 * Handles Map/Headers/plain-object headers.
 * Shared by tls-client transport (survived curl-cffi removal).
 */
function _adaptRawResponse(raw, hopUrl) {
  const entries =
    typeof raw.headers?.entries === 'function'
      ? [...raw.headers.entries()]
      : Object.entries(raw.headers || {});
  const headers = {};
  for (const [k, v] of entries) headers[String(k).toLowerCase()] = v;
  return {
    status: raw.status,
    ok: raw.status >= 200 && raw.status < 300,
    url: raw.url || hopUrl,
    headers: {
      get: (k) => headers[k.toLowerCase()] ?? null,
      *entries() {
        yield* Object.entries(headers);
      },
    },
    text: async () => raw.body ?? '',
  };
}

// ─── TLS-CLIENT TRANSPORT ──────────────────────────────────────────────────────
// @bogdanfinn/tls-client for raw TLS fingerprint control. OPTIONAL — not a
// runtime dependency; fails loud when absent. API unverified against an
// installed copy (not installable in this environment) — fails loud rather
// than misbehaving if the upstream API differs.

let _TlsClient = null;
try {
  _TlsClient = require('@bogdanfinn/tls-client');
} catch {
  /* optional transport — @bogdanfinn/tls-client not installed */
}

export const TlsClientTransport = {
  name: 'tls-client',
  supportedProfiles: [
    'chrome124',
    'chrome131',
    'chrome136',
    'chrome142',
    'firefox120',
    'firefox128',
    'safari17',
    'safari18',
    'ios17',
    'ios18',
    'edge120',
    'edge124',
  ],

  /**
   * @param {string} url
   * @param {TransportOptions} options
   * @returns {Promise<TransportResponse>}
   */
  async fetch(url, options = {}) {
    if (!_TlsClient) {
      throw new Error('tls-client transport unavailable: @bogdanfinn/tls-client is not installed');
    }
    const profileKey = options.tlsProfile || DEFAULT_TLS_PROFILE;
    const headers = buildCoherentHeaders(profileKey, options.headers);
    const timeout = Number(options.timeout) || 30000;
    const client = _TlsClient.createClient({
      clientProfile: profileKey,
      followRedirects: false, // per-hop SSRF + taxonomy via followRedirects()
      timeoutSeconds: Math.ceil(timeout / 1000),
    });
    if (options.proxy) client.setProxy(options.proxy);
    return _runTransport(
      url,
      options,
      async (u) => {
        const raw = await client.request({
          url: u,
          method: options.method || 'GET',
          headers,
          body: options.body,
          signal: options.signal,
        });
        return _adaptRawResponse(raw, u);
      },
      30000,
    );
  },

  async close() {
    // tls-client manages its own connections
  },
};

/** All available transports. */
export const TRANSPORTS = {
  impit: ImpitTransport,
  undici: UndiciTransport,
  'tls-client': TlsClientTransport,
};

/**
 * Get a transport by name.
 * @param {string} name
 * @returns {Transport}
 */
export function getTransport(name) {
  const transport = TRANSPORTS[name];
  if (!transport) throw new Error(`Unknown transport: ${name}`);
  return transport;
}

/**
 * Get the best available transport for a profile.
 * Prefers impit (true TLS fingerprint); undici falls back to coherent headers only.
 * @param {string} profileKey
 * @returns {Transport}
 */
export function getBestTransport(profileKey) {
  const profile = getTlsProfile(profileKey);
  if (profile.impitProfile) return ImpitTransport;
  return UndiciTransport;
}

/**
 * Check if a profile is natively supported by impit (true TLS fingerprint).
 * @param {string} profileKey
 * @returns {boolean}
 */
export function hasNativeTlsFingerprint(profileKey) {
  const profile = getTlsProfile(profileKey);
  return !!profile.impitProfile;
}
