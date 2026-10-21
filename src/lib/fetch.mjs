// SPDX-License-Identifier: MIT
// ─── FETCH TIERS ─────────────────────────────────────────────────────────────
// Tier 0: impit (anti-detection HTTP, ~30MB RAM)
// Tier 1: native fetch() (instant, ~0 RAM, for static HTML)
// Tier 2/3: see browser.mjs
//
// This module re-exports all fetch functionality from decomposed modules
// for backward compatibility. Per Ponytail decomposition (Task 9).

import {
  getTlsProfile,
  buildCoherentHeaders,
  TLS_PROFILES,
  TLS_PROFILE_KEYS,
} from './tls-fingerprint.mjs';
import { withRetry } from './retry.mjs';
import {
  PagehaulError,
  SSRF_BLOCKED,
  DNS_LOOKUP_FAILED,
  FETCH_FAILED,
  UPSTREAM_ERROR,
  WAF_BLOCKED,
  TIMEOUT_ERROR,
  UNSUPPORTED_CONTENT_TYPE,
  NOT_FOUND,
  INVALID_URL,
} from './errors.mjs';
import { getImpit, getUndiciAgent, getUndiciProxyAgent } from './lazy-deps.mjs';
import { DEFAULT_USER_AGENT, randomUA, matchUAVersion, UAS } from './ua.mjs';
import { MAX_HOPS, MAX_BODY_SIZE, HTTP_ULTRALIGHT_TIMEOUT_MS, HTTP_LIGHT_TIMEOUT_MS, IMPERSONATE_PROFILES } from './constants.mjs';
import { validateUrl, validateRedirectUrl, validateFinalUrl, redactUrl } from './ssrf.mjs';

// Transport error handling
export {
  _normalizeTransportError,
  _wrapTransportError,
  _withProxyFallback,
  _readBodyWithLimit,
  BINARY_CT_RE,
  BINARY_APP_CT_RE,
  _maxBytes,
  MAX_HTTP_BODY_SIZE,
  assertNotBinary,
  followRedirects,
  buildProxyFetchOpts,
  fetchUltraLight,
  fetchLight,
  fetchRaw,
  _impitClients,
  _getImpitClient,
  _getProxyAgent,
  _getUndiciAgent,
  _nextImpitProfile,
  _resetImpitProfileIndex,
  DEFAULT_USER_AGENT,
  IMPIT_PROFILES,
  deriveClientHints,
  DOMAIN_MAP_MAX,
  setCookies,
  getCookies,
  throttleRequest,
  clearCookieJar,
  COOKIE_JAR_ENABLED,
} from './fetch-agents.mjs';
export {
  fetchCookies,
  fetchHints,
  fetchLight as fetchLightImport,
  fetchRaw as fetchRawImport,
  fetchRedirects,
  fetchTransport,
  fetchUltralight,
  fetchAgents,
} from './index.mjs';

// ─── Re-export from fetch-body.mjs (for backward compatibility) ───────────────
import {
  BINARY_CT_RE as _BINARY_CT_RE,
  BINARY_APP_CT_RE as _BINARY_APP_CT_RE,
  _readBodyWithLimit as __readBodyWithLimit,
  _maxBytes,
  MAX_HTTP_BODY_SIZE,
  assertNotBinary as _assertNotBinary,
} from './fetch-body.mjs';
export { _BINARY_CT_RE as BINARY_CT_RE, _BINARY_APP_CT_RE as BINARY_APP_CT_RE, __readBodyWithLimit as _readBodyWithLimit, _maxBytes, MAX_HTTP_BODY_SIZE, _assertNotBinary as assertNotBinary };

// ─── Re-export from fetch-redirects.mjs (for backward compatibility) ──────────
import { followRedirects as _followRedirects } from './fetch-redirects.mjs';
export { _followRedirects as followRedirects };

// ─── Re-export from fetch-raw.mjs (for backward compatibility) ────────────────
import { fetchRaw as _fetchRaw } from './fetch-raw.mjs';
export { _fetchRaw as fetchRaw };

// ─── Re-export from fetch-hints.mjs (for backward compatibility) ──────────────
import { deriveClientHints as _deriveClientHints } from './fetch-hints.mjs';
export { _deriveClientHints as deriveClientHints };

// ─── Re-export from fetch-cookies.mjs (for backward compatibility) ────────────
import {
  DOMAIN_MAP_MAX as _DOMAIN_MAP_MAX,
  setCookies as _setCookies,
  getCookies as _getCookies,
  throttleRequest as _throttleRequest,
  clearCookieJar as _clearCookieJar,
  COOKIE_JAR_ENABLED as _COOKIE_JAR_ENABLED,
} from './fetch-cookies.mjs';
export { _DOMAIN_MAP_MAX as DOMAIN_MAP_MAX, _setCookies as setCookies, _getCookies as getCookies, _throttleRequest as throttleRequest, _clearCookieJar as clearCookieJar, _COOKIE_JAR_ENABLED as COOKIE_JAR_ENABLED };

// ─── Re-export from fetch-agents.mjs (for backward compatibility) ─────────────
import {
  _impitClients as __impitClients,
  _getImpitClient as __getImpitClient,
  _getProxyAgent as __getProxyAgent,
  _getUndiciAgent as __getUndiciAgent,
  _nextImpitProfile as __nextImpitProfile,
  _resetImpitProfileIndex as __resetImpitProfileIndex,
  buildProxyFetchOpts as _buildProxyFetchOpts,
  DEFAULT_USER_AGENT as _DEFAULT_USER_AGENT,
  IMPIT_PROFILES as _IMPIT_PROFILES,
} from './fetch-agents.mjs';
export { __impitClients as _impitClients, __getImpitClient as _getImpitClient, __getProxyAgent as _getProxyAgent, __getUndiciAgent as _getUndiciAgent, __nextImpitProfile as _nextImpitProfile, __resetImpitProfileIndex as _resetImpitProfileIndex, _buildProxyFetchOpts as buildProxyFetchOpts, _DEFAULT_USER_AGENT as DEFAULT_USER_AGENT, _IMPIT_PROFILES as IMPIT_PROFILES };

// ─── Re-export from fetch-ultralight.mjs (for backward compatibility) ─────────
import { fetchUltraLight as _fetchUltraLight } from './fetch-ultralight.mjs';
export { _fetchUltraLight as fetchUltraLight };

// ─── Re-export from fetch-light.mjs (for backward compatibility) ──────────────
import { fetchLight as _fetchLight } from './fetch-light.mjs';
export { _fetchLight as fetchLight };

// ─── Re-export constants ──────────────────────────────────────────────────────
export {
  MAX_HOPS,
  MAX_BODY_SIZE,
  HTTP_ULTRALIGHT_TIMEOUT_MS,
  HTTP_LIGHT_TIMEOUT_MS,
  IMPERSONATE_PROFILES,
} from './constants.mjs';

// ─── TRANSPORT LAYER (moved from transport.mjs to break import cycle) ────────────
// Abstract transport interface for pluggable HTTP backends.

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
export async function _runTransport(url, options, oneHopFn, defaultTimeout = 20000) {
  const { assertUrlSafe } = await import('./ssrf.mjs');
  const { PagehaulError, TIMEOUT_ERROR, FETCH_FAILED } = await import('./errors.mjs');
  const { _wrapTransportError, _readBodyWithLimit, followRedirects } = await import('./fetch.mjs');
  // SSRF: entry validation — throws SSRF_BLOCKED / DNS_LOOKUP_FAILED (fail-closed)
  await assertUrlSafe(url);
  const timeout = Number(options.timeout) || defaultTimeout;
  try {
    const response = await followRedirects(url, oneHopFn);
    const responseHeaders = {};
    for (const [k, v] of response.headers.entries()) responseHeaders[k] = v;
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
    throw _wrapTransportError(err) ?? err;
  }
}

// ─── IMPIT TRANSPORT ───────────────────────────────────────────────────────────
export const ImpitTransport = {
  name: 'impit',
  supportedProfiles: [],

  async fetch(url, options = {}) {
    const profileKey = options.tlsProfile || 'chrome131';
    const profile = getTlsProfile(profileKey);
    if (!profile.impitProfile) {
      throw new Error(`Profile ${profileKey} not supported by impit`);
    }
    const headers = buildCoherentHeaders(profileKey, options.headers);
    const timeout = Number(options.timeout) || 20000;
    const { _getImpitClient } = await import('./fetch.mjs');
    const client = await _getImpitClient({
      browser: profile.impitProfile,
      timeout,
      followRedirects: false,
      ...(options.proxy ? { proxyUrl: options.proxy } : {}),
    });
    if (!client) {
      const { PagehaulError, FETCH_FAILED } = await import('./errors.mjs');
      throw new PagehaulError(
        FETCH_FAILED,
        'impit transport unavailable: native bindings not installed',
      );
    }
    return _runTransport(url, options, (u) =>
      client.fetch(u, {
        method: options.method || 'GET',
        headers,
        body: options.body,
        signal: options.signal,
      }),
    );
  },

  async close() {},
};

// ─── UNDICI TRANSPORT ──────────────────────────────────────────────────────────
export const UndiciTransport = {
  name: 'undici',
  supportedProfiles: [],

  async fetch(url, options = {}) {
    const profileKey = options.tlsProfile || 'chrome131';
    const headers = buildCoherentHeaders(profileKey, options.headers);
    const timeout = Number(options.timeout) || 20000;
    const { _getProxyAgent } = await import('./fetch.mjs');
    const fetchOpts = {
      method: options.method || 'GET',
      headers,
      body: options.body,
      redirect: 'manual',
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeout)])
        : AbortSignal.timeout(timeout),
    };
    if (options.proxy) fetchOpts.dispatcher = _getProxyAgent(options.proxy);
    return _runTransport(url, options, (u) => fetch(u, fetchOpts));
  },

  async close() {},
};

let _TlsClient = null;
try {
  const require = (await import('node:module')).createRequire(import.meta.url);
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

  async fetch(url, options = {}) {
    if (!_TlsClient) {
      throw new Error('tls-client transport unavailable: @bogdanfinn/tls-client is not installed');
    }
    const profileKey = options.tlsProfile || 'chrome131';
    const headers = buildCoherentHeaders(profileKey, options.headers);
    const timeout = Number(options.timeout) || 30000;
    const client = _TlsClient.createClient({
      clientProfile: profileKey,
      followRedirects: false,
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

  async close() {},
};

export const TRANSPORTS = {
  impit: ImpitTransport,
  undici: UndiciTransport,
  'tls-client': TlsClientTransport,
};

export function getTransport(name) {
  const transport = TRANSPORTS[name];
  if (!transport) throw new Error(`Unknown transport: ${name}`);
  return transport;
}

export async function getBestTransport(profileKey) {
  const profile = getTlsProfile(profileKey);
  if (profile.impitProfile) return ImpitTransport;
  return UndiciTransport;
}

export async function hasNativeTlsFingerprint(profileKey) {
  const profile = getTlsProfile(profileKey);
  return !!profile.impitProfile;
}

export function _adaptRawResponse(raw, hopUrl) {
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

export async function initTransports() {
  ImpitTransport.supportedProfiles = TLS_PROFILE_KEYS.filter((k) => TLS_PROFILES[k].impitProfile);
  UndiciTransport.supportedProfiles = TLS_PROFILE_KEYS;
}
