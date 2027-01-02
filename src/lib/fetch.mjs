// SPDX-License-Identifier: MIT
// ─── FETCH TIERS ─────────────────────────────────────────────────────────────
// Tier 0: impit (TLS fingerprint parity, ~57-108MB RAM)
// Tier 1: native fetch() (instant, ~57-108MB RAM, for static HTML)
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
import { assertProxyUrlSafe, resolveAndPin, redactUrl } from './ssrf.mjs';
import { _getUndiciAgent } from './fetch-agents.mjs';
import { getUndiciAgent } from './lazy-deps.mjs';
import { PagehaulError, SSRF_BLOCKED } from './errors.mjs';
import * as net from 'node:net';

// ─── Re-export from fetch-agents.mjs (agent/pool management) ────────────────────
export {
  _impitClients,
  _getImpitClient,
  _resetImpitProfileIndex,
  _nextImpitProfile,
  _getProxyAgent,
  _getUndiciAgent,
  buildProxyFetchOpts,
  DEFAULT_USER_AGENT,
  IMPIT_PROFILES,
} from './fetch-agents.mjs';

// ─── Re-export from fetch-body.mjs (body reading utilities) ─────────────────────
export {
  ALLOWED_CT_RE,
  assertNotBinary,
  _readBodyWithLimit,
  _maxBytes,
  MAX_HTTP_BODY_SIZE,
} from './fetch-body.mjs';

// ─── Re-export from fetch-redirects.mjs ─────────────────────────────────────────
export { followRedirects } from './fetch-redirects.mjs';

// ─── Re-export from fetch-raw.mjs ───────────────────────────────────────────────
export { fetchRaw } from './fetch-raw.mjs';

// ─── Re-export from fetch-transport.mjs ──────────────────────────────────────────
export {
  _normalizeTransportError,
  _wrapTransportError,
  _withProxyFallback,
} from './fetch-transport.mjs';

// ─── Re-export from fetch-hints.mjs ─────────────────────────────────────────────
export { deriveClientHints } from './fetch-hints.mjs';

// ─── Re-export from fetch-cookies.mjs ───────────────────────────────────────────
export {
  DOMAIN_MAP_MAX,
  setCookies,
  getCookies,
  throttleRequest,
  clearCookieJar,
  COOKIE_JAR_ENABLED,
} from './fetch-cookies.mjs';

// ─── Re-export from fetch-ultralight.mjs ────────────────────────────────────────
export { fetchUltraLight } from './fetch-ultralight.mjs';

// ─── Re-export from fetch-light.mjs ─────────────────────────────────────────────
export { fetchLight } from './fetch-light.mjs';

// ─── Re-export constants ────────────────────────────────────────────────────────
export {
  MAX_HOPS,
  MAX_BODY_SIZE,
  HTTP_ULTRALIGHT_TIMEOUT_MS,
  HTTP_LIGHT_TIMEOUT_MS,
  TLS_PROFILES,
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
  const { PagehaulError, TIMEOUT_ERROR } = await import('./errors.mjs');
  const { _wrapTransportError } = await import('./fetch-transport.mjs');
  const { _readBodyWithLimit, _maxBytes } = await import('./fetch-body.mjs');
  const { followRedirects } = await import('./fetch-redirects.mjs');
  // SSRF: entry validation — throws SSRF_BLOCKED / DNS_LOOKUP_FAILED (fail-closed)
  await assertUrlSafe(url);
  const timeout = Number(options.timeout) || defaultTimeout;
  try {
    // Thread per-hop sanitized headers (initialHeaders) into followRedirects so
    // cross-origin redirects strip Authorization/Cookie/Proxy-Authorization/Host
    // and https→http drops Referer. Pass the request's maxBytes cap so the body
    // read enforces MAX_HTTP_BODY_SIZE/options.maxBytes instead of MAX_BODY_SIZE.
    const response = await followRedirects(url, oneHopFn, options.headers);
    const responseHeaders = {};
    for (const [k, v] of response.headers.entries()) responseHeaders[k] = v;
    const body = await _readBodyWithLimit(response, _maxBytes(options));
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

// ─── PINNING HELPERS (mirror fetchLight/fetchRaw) ───────────────────────────────
function _closePinnedDispatcher(d) {
  const sharedAgent = _getUndiciAgent();
  if (
    d &&
    typeof d.close === 'function' &&
    d.constructor?.name !== 'ProxyAgent' &&
    d !== sharedAgent
  ) {
    d.close();
  }
}

/**
 * Dispatcher for one fetch.mjs hop when unproxied: pinned-IP Agent (closes the
 * DNS-rebinding TOCTOU window the bare fetch() left open), LRU shared agent when
 * there is no pin, IP literal → undefined (no DNS, no TOCTOU). Mirrors
 * fetchLight's _buildDispatcher. The caller keeps the ProxyAgent when proxied —
 * the proxy owns DNS and a direct pin would bypass it.
 */
async function _buildUndiciDispatcher(u) {
  const urlObj = new URL(u);
  // why: URL.hostname keeps brackets for IPv6 literals ("[::1]"), so strip them
  // before net.isIP — the bracket-free form is what net.isIP parses.
  const ipHost = urlObj.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(ipHost) !== 0) return undefined; // IP literal — no DNS, no TOCTOU
  const pin = await resolveAndPin(u);
  if (!pin.ok) throw new PagehaulError(SSRF_BLOCKED, `URL blocked by SSRF — ${redactUrl(u)}`);
  if (!pin.ip) return _getUndiciAgent(); // no pin needed — shared agent for connection reuse
  const ip = pin.ip;
  const family = pin.family || 4; // default to IPv4 if family not provided
  const Agent = getUndiciAgent();
  return new Agent({
    connections: 50,
    keepAliveTimeout: 30_000,
    keepAliveMaxTimeout: 60_000,
    connect: {
      lookup: (hostname, opts, cb) => {
        cb(null, [{ address: ip, family }]);
      },
    },
  });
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
    if (options.proxy) {
      // why: validate the proxy before _getImpitClient creates/caches the client in
      // the LRU — an invalid/blocked proxy must not poison the cache for later requests.
      await assertProxyUrlSafe(options.proxy);
    }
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
    // why: coherent headers are the base; per-hop hopHeaders are their sanitized
    // copies (see followRedirects) so cross-origin redirects drop credentials.
    return _runTransport(url, { ...options, headers }, (u, hopHeaders) =>
      client.fetch(u, {
        method: options.method || 'GET',
        headers: hopHeaders,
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
    if (options.proxy) {
      // why: validate the proxy before _getProxyAgent creates/caches the ProxyAgent
      // in the LRU — an invalid/blocked proxy must not poison the cache for later requests.
      await assertProxyUrlSafe(options.proxy);
    }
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
    // why: per-hop pinning mirrors fetchLight — the bare fetch() left the
    // DNS-rebinding TOCTOU window open. The ProxyAgent owns DNS when proxied;
    // a direct pin would bypass it.
    const oneHopFn = async (u, hopHeaders) => {
      const prev = fetchOpts.dispatcher;
      const isProxy = prev?.constructor?.name === 'ProxyAgent';
      _closePinnedDispatcher(prev);
      if (isProxy) {
        fetchOpts.dispatcher = prev;
      } else {
        fetchOpts.dispatcher = undefined;
        fetchOpts.dispatcher = await _buildUndiciDispatcher(u);
      }
      // hopHeaders carries per-hop sanitized coherent headers (see followRedirects).
      fetchOpts.headers = { ...hopHeaders };
      return fetch(u, fetchOpts);
    };
    try {
      return await _runTransport(url, { ...options, headers }, oneHopFn);
    } finally {
      // why: close the last hop's pinned Agent after the body read completes —
      // keep-alive sockets would otherwise outlive the request. ProxyAgent/shared
      // are LRU-owned and excluded from the close.
      _closePinnedDispatcher(fetchOpts.dispatcher);
      fetchOpts.dispatcher = undefined;
    }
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
    if (options.proxy) {
      // why: validate the proxy before client.setProxy — an invalid/blocked proxy
      // must fail before the client is created.
      await assertProxyUrlSafe(options.proxy);
    }
    const client = _TlsClient.createClient({
      clientProfile: profileKey,
      followRedirects: false,
      timeoutSeconds: Math.ceil(timeout / 1000),
    });
    if (options.proxy) client.setProxy(options.proxy);
    // why: coherent headers are the base; per-hop hopHeaders are their sanitized
    // copies (see followRedirects) so cross-origin redirects drop credentials.
    return _runTransport(
      url,
      { ...options, headers },
      async (u, hopHeaders) => {
        const raw = await client.request({
          url: u,
          method: options.method || 'GET',
          headers: hopHeaders,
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
