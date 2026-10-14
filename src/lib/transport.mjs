// SPDX-License-Identifier: MIT
// ─── TRANSPORT LAYER ─────────────────────────────────────────────────────────────
// Abstract transport interface for pluggable HTTP backends.
// Moved from tls-fingerprint.mjs to separate concerns: TLS profiles vs transport implementations.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { assertUrlSafe } from './ssrf.mjs';
import { PagehaulError, TIMEOUT_ERROR, FETCH_FAILED } from './errors.mjs';
import {
  _getImpitClient,
  _getProxyAgent,
  _wrapTransportError,
  _readBodyWithLimit,
  followRedirects,
} from './fetch.mjs';

// ─── TRANSPORT INTERFACE ───────────────────────────────────────────────────────
// All implementations share one executor (_runTransport): SSRF entry validation via ssrf.mjs,
// per-hop redirect chain via fetch.mjs followRedirects (SSRF + PagehaulError
// taxonomy), coded TIMEOUT_ERROR wrap covering connect AND mid-body stalls, body-size cap.
// A backend only supplies the per-hop fetch — one fix to the shared machinery lands
// in every transport (prevents the sibling-drift class V1/V4 keep re-fixing).

/**
 * @interface Transport
 * @property {string} name - Transport identifier
 * @property {string[]} supportedProfiles - Profile keys this transport serves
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

// ─── SHARED TIMEOUT DETECTION ──────────────────────────────────────────────────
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
  supportedProfiles: [], // populated at runtime from TLS_PROFILES

  /**
   * @param {string} url
   * @param {TransportOptions} options
   * @returns {Promise<TransportResponse>}
   */
  async fetch(url, options = {}) {
    const { getTlsProfile } = await import('./tls-fingerprint.mjs');
    const profileKey = options.tlsProfile || 'chrome131';
    const profile = getTlsProfile(profileKey);
    if (!profile.impitProfile) {
      throw new Error(`Profile ${profileKey} not supported by impit`);
    }
    const { buildCoherentHeaders } = await import('./tls-fingerprint.mjs');
    const headers = buildCoherentHeaders(profileKey, options.headers);
    const timeout = Number(options.timeout) || 20000;
    const client = await _getImpitClient({
      browser: profile.impitProfile,
      timeout,
      followRedirects: false, // per-hop SSRF + taxonomy via followRedirects()
      ...(options.proxy ? { proxyUrl: options.proxy } : {}),
    });
    if (!client) {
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
  supportedProfiles: [], // populated at runtime from TLS_PROFILES

  /**
   * @param {string} url
   * @param {TransportOptions} options
   * @returns {Promise<TransportResponse>}
   */
  async fetch(url, options = {}) {
    const { buildCoherentHeaders } = await import('./tls-fingerprint.mjs');
    const profileKey = options.tlsProfile || 'chrome131';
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
    const { buildCoherentHeaders } = await import('./tls-fingerprint.mjs');
    const profileKey = options.tlsProfile || 'chrome131';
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
 * @returns {Promise<Transport>}
 */
export async function getBestTransport(profileKey) {
  const { getTlsProfile } = await import('./tls-fingerprint.mjs');
  const profile = getTlsProfile(profileKey);
  if (profile.impitProfile) return ImpitTransport;
  return UndiciTransport;
}

/**
 * Check if a profile is natively supported by impit (true TLS fingerprint).
 * @param {string} profileKey
 * @returns {Promise<boolean>}
 */
export async function hasNativeTlsFingerprint(profileKey) {
  const { getTlsProfile } = await import('./tls-fingerprint.mjs');
  const profile = getTlsProfile(profileKey);
  return !!profile.impitProfile;
}

/**
 * Initialize transport supported profiles from TLS_PROFILES.
 * Call this once at startup to populate supportedProfiles arrays.
 */
export async function initTransports() {
  const { TLS_PROFILES, TLS_PROFILE_KEYS } = await import('./tls-fingerprint.mjs');
  ImpitTransport.supportedProfiles = TLS_PROFILE_KEYS.filter((k) => TLS_PROFILES[k].impitProfile);
  UndiciTransport.supportedProfiles = TLS_PROFILE_KEYS;
}
