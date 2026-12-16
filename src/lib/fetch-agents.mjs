// SPDX-License-Identifier: MIT
// ─── AGENT / POOL MANAGEMENT ─────────────────────────────────────────────────────
// LRU-cached clients for impit, undici, and proxy agents.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { getUndiciAgent, getUndiciProxyAgent, getImpit } from './lazy-deps.mjs';
import { getHonestUA } from './ua.mjs';
import { PagehaulError, INVALID_PROXY_URL } from './errors.mjs';

// ponytail: impit client LRU — reuse clients keyed by {browser+proxy+timeout+followRedirects}
// to preserve TLS connection pooling and cookie continuity across requests (Crawlee pattern).
// timeout IS part of the key: a short-timeout client must never poison a longer-timeout call
// into a premature TIMEOUT_ERROR (see fetch-abort-timeout regression test).
export const _impitClients = new Map(); // key → { client, lastUsed } — exported for test verification
const IMPIT_CLIENT_MAX = 10;
// why async: impit is now loaded on demand (no static import — see lazy-deps.getImpit),
// and every caller must await the null-client case. Returning null means tier 0 is
// unavailable; callers fall through to tier 1 instead of crashing at module load.
export const _getImpitClient = async (opts) => {
  const Impit = getImpit();
  if (!Impit) return null;
  const key = [
    opts.browser || '',
    opts.proxyUrl || '',
    Number.isFinite(opts.timeout) ? opts.timeout : 0,
    opts.followRedirects ?? false,
  ].join(':');
  const cached = _impitClients.get(key);
  if (cached) {
    cached.lastUsed = Date.now();
    return cached.client;
  }
  if (_impitClients.size >= IMPIT_CLIENT_MAX) {
    // evict oldest
    let oldestKey = null,
      oldestTime = Infinity;
    for (const [k, v] of _impitClients) {
      if (v.lastUsed < oldestTime) {
        oldestTime = v.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) _impitClients.delete(oldestKey);
  }
  const client = new Impit(opts);
  _impitClients.set(key, { client, lastUsed: Date.now() });
  return client;
};

/**
 * Reset profile rotation index (test-only).
 */
export function _resetImpitProfileIndex() {
  _profileIdx = 0;
}

// ponytail: fingerprint rotation — Scrapling pattern: randomize impersonation target
// per request so TLS fingerprints vary across a crawl (JA3 diversity).
// Each profile creates a distinct impit client keyed by profile name.
// ponytail: 5 Chrome versions for JA3 diversity — all coherent with Chrome-style UA headers.
// Firefox/ios18 skipped: TLS fingerprint would mismatch sec-ch-ua headers (detectable).
const IMPIT_PROFILES = ['chrome116', 'chrome124', 'chrome131', 'chrome136', 'chrome142'];
let _profileIdx = 0;
export function _nextImpitProfile() {
  const profile = IMPIT_PROFILES[_profileIdx % IMPIT_PROFILES.length];
  _profileIdx++;
  return profile;
}

// ponytail: undici ProxyAgent for HTTP/HTTPS proxy + SSRF connect override.
// Declared as direct dependency (was phantom — relied on cheerio transitive).
// ponytail: the class is fetched through the shared lazy getter rather than held in a
// module-level `ProxyAgent` binding. That binding is what forced the eager load — it
// was populated by top-level `require('undici')` at import time, so a module-level
// `x instanceof ProxyAgent` guard (see :700) would both re-introduce the eager load and
// throw a bare TypeError whenever undici was genuinely absent. Neither is acceptable.

// ponytail: ProxyAgent LRU — same pattern as _impitClients. A per-request
// ProxyAgent was never closed (finally-block exempts it), leaking one
// connection pool per request across long crawl/server lifetimes. Reuse
// keyed by proxy URL instead; MAX 5 distinct proxies covers rotation sets.
const _proxyAgents = new Map(); // proxyUrl → { agent, lastUsed }
const PROXY_AGENT_MAX = 5;
export function _getProxyAgent(proxyUrl) {
  // why before the LRU: a throw after the cache write would leave a poisoned entry
  // behind. why the scheme and nothing else: a proxy URL carries user:password@, so
  // the message names parsed.protocol only and never interpolates proxyUrl.
  let parsed;
  try {
    parsed = new URL(proxyUrl);
  } catch {
    throw new PagehaulError(INVALID_PROXY_URL, 'proxy URL is not a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PagehaulError(
      INVALID_PROXY_URL,
      'the light tier supports http:// and https:// proxies only; use --tier=ultralight or --tier=balanced for ' +
        parsed.protocol,
    );
  }
  const cached = _proxyAgents.get(proxyUrl);
  if (cached) {
    cached.lastUsed = Date.now();
    return cached.agent;
  }
  if (_proxyAgents.size >= PROXY_AGENT_MAX) {
    let oldestKey = null,
      oldestTime = Infinity;
    for (const [k, v] of _proxyAgents) {
      if (v.lastUsed < oldestTime) {
        oldestTime = v.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      _proxyAgents.get(oldestKey).agent.close();
      _proxyAgents.delete(oldestKey);
    }
  }
  const agent = new (getUndiciProxyAgent())(proxyUrl);
  _proxyAgents.set(proxyUrl, { agent, lastUsed: Date.now() });
  return agent;
}

// ponytail: undici Agent for connection reuse (Task 2: HTTP speed optimization).
// Reuses connections across requests — avoids TCP/TLS handshake overhead.
// Agent doesn't require an origin like Pool does in undici v7.
let _undiciAgent = null;
export function _getUndiciAgent() {
  if (!_undiciAgent) {
    const Agent = getUndiciAgent();
    _undiciAgent = new Agent({
      connections: 50, // max concurrent connections
      keepAliveTimeout: 30_000, // 30s keep-alive
      keepAliveMaxTimeout: 60_000,
    });
  }
  return _undiciAgent;
}

/**
 * Build fetch options for a raw (non-HTML) GET through the shared proxy LRU.
 * why V4+V5: robots/sitemap fetches previously used bare fetch() — --proxy
 * users' metadata requests bypassed the proxy entirely. One builder here
 * means the LRU'd ProxyAgent (never per-request, which leaks pools) is the
 * only path for every non-tier fetch.
 * @param {string|undefined} proxy - proxy URL or undefined for direct
 * @param {number} [timeout=10000] - abort timeout in ms
 * @returns {Object} fetch options ({ signal, headers, redirect, dispatcher? })
 */
export function buildProxyFetchOpts(proxy, timeout = 10_000) {
  const fetchOpts = {
    headers: { 'User-Agent': getHonestUA() },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout), // why: signal last — a later spread must never override the timeout (FL-12)
  };
  // why no `&& ProxyAgent` guard: undici is a pinned hard dependency, so the guard could
  // only ever be false in an install we do not support — and there it silently dropped the
  // caller's proxy and sent the request out with the real IP. The project already rules that
  // a silent proxy bypass is a security leak. Fail loud instead.
  if (proxy) fetchOpts.dispatcher = _getProxyAgent(proxy);
  return fetchOpts;
}

// Re-exported for callers that pin the historical symbol; new code uses getHonestUA().
export { DEFAULT_USER_AGENT } from './ua.mjs';

export { IMPIT_PROFILES };
