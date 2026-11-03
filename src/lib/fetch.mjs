// SPDX-License-Identifier: MIT
// ─── FETCH TIERS ─────────────────────────────────────────────────────────────
// Tier 0: impit (anti-detection HTTP, ~30MB RAM)
// Tier 1: native fetch() (instant, ~0 RAM, for static HTML)
// Tier 2/3: see browser.mjs

import {
  validateUrl,
  validateFinalUrl,
  validateRedirectUrl,
  redactUrl,
  redactUrlsInText,
  resolveAndPin,
} from './ssrf.mjs';
import { getUndiciAgent, getUndiciProxyAgent, getImpit } from './lazy-deps.mjs';
import { randomUA, DEFAULT_USER_AGENT, matchUAVersion, UAS } from './ua.mjs';
import {
  MAX_HOPS,
  MAX_BODY_SIZE,
  MAX_HTTP_BODY_SIZE,
  HTTP_ULTRALIGHT_TIMEOUT_MS,
  HTTP_LIGHT_TIMEOUT_MS,
  IMPERSONATE_PROFILES,
} from './constants.mjs';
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
} from './errors.mjs';
import { getTlsProfile } from './tls-fingerprint.mjs';

// ponytail: impit client LRU — reuse clients keyed by {browser+proxy} to preserve
// TLS connection pooling and cookie continuity across requests (Crawlee pattern).
export const _impitClients = new Map(); // key → { client, lastUsed } — exported for test verification
const IMPIT_CLIENT_MAX = 10;
// why: warn once per process on the first tier-0 degrade, so a 100-page crawl
// prints the signal once instead of silently poisoning domain-intel on every hit.
let _warnedImpitMissing = false;
// why async: impit is now loaded on demand (no static import — see lazy-deps.getImpit),
// and every caller must await the null-client case. Returning null means tier 0 is
// unavailable; callers fall through to tier 1 instead of crashing at module load.
export const _getImpitClient = async (opts) => {
  const Impit = getImpit();
  if (!Impit) return null;
  const key = `${opts.browser}:${opts.proxyUrl || ''}`;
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

// ponytail: fingerprint rotation — Scrapling pattern: randomize impersonation target
// per request so TLS fingerprints vary across a crawl (JA3 diversity).
// Each profile creates a distinct impit client keyed by profile name.
// ponytail: 5 Chrome versions for JA3 diversity — all coherent with Chrome-style UA headers.
// Firefox/ios18 skipped: TLS fingerprint would mismatch sec-ch-ua headers (detectable).
const IMPIT_PROFILES = ['chrome116', 'chrome124', 'chrome131', 'chrome136', 'chrome142'];
let _profileIdx = 0;
function _nextImpitProfile() {
  const profile = IMPIT_PROFILES[_profileIdx % IMPIT_PROFILES.length];
  _profileIdx++;
  return profile;
}
/**
 * Reset profile rotation index (test-only).
 */

// why: undici ProxyAgent for HTTP/HTTPS proxy + SSRF connect override.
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

// ─── Proxy Fallback Wrapper ──────────────────────────────────────────────────
// why: deduplicated — both fetchUltraLight and fetchLight retry without proxy on failure.
// SSRF protection runs before fetch functions, so direct connection is safe.

// why: dead proxies arrive uncoded (impit Rust Error) or cause-coded (undici
// TypeError) — the old err.code-only gate matched neither shape, so the documented
// fallback never fired on either HTTP tier (F22, v4 campaign). One shared classifier
// is the chokepoint every catch site consumes (family rule — Task 4 extends it).
// Recorded shapes (tests/live-results/phase2-v4-batteries.jsonl):
//   impit:  Error with no .code — "Failed to connect to the server. Reason: hyper_util::
//           client::legacy::Error( Connect, ConnectError( "tcp connect error", 127.0.0.1:9,
//           Os { code: 111, kind: ConnectionRefused, message: \"Connection refused\", } ), )"
//   undici: bare TypeError "fetch failed" with the real errno at err.cause.code
// PagehaulError codes (FETCH_FAILED on non-2xx, TIMEOUT_ERROR, DNS_LOOKUP_FAILED) are
// deliberately NOT transport — a non-2xx through a proxy must never trigger a
// proxy-less retry (SEC-047: double-fetch + real-IP exposure on HTTP errors).
const _TRANSPORT_ERRNO_RE = /\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND)\b/;
const _TRANSPORT_TEXT_RE =
  /source: TimedOut|error sending request|connect timeout|Failed to connect to the server|tcp connect error|hyper_util|bad port|ConnectionReset|ConnectionRefused|ConnectionAborted|ConnectionTimedOut|RemoteProtocolError/i;
// Rust Os kinds embedded in impit dumps → Node errno names
const _RUST_KIND_ERRNOS = {
  ConnectionRefused: 'ECONNREFUSED',
  TimedOut: 'ETIMEDOUT',
  ConnectionReset: 'ECONNRESET',
  ConnectionAborted: 'ECONNABORTED',
  HostUnreachable: 'EHOSTUNREACH',
  NetworkUnreachable: 'ENETUNREACH',
};

/** Classify an error as transport-level or not. Returns { code, message } —
 *  code is null for non-transport errors (caller rethrows as-is, never masks). */
export function _normalizeTransportError(err) {
  if (!err || typeof err !== 'object') return { code: null, message: String(err) };
  const rawMessage = err.message ?? String(err);
  const message = redactUrlsInText(rawMessage);
  const direct = err.code ?? err.cause?.code;
  if (typeof direct === 'string') {
    if (_TRANSPORT_ERRNO_RE.test(direct)) return { code: direct, message };
    // undici's own family (UND_ERR_CONNECT_TIMEOUT, UND_ERR_SOCKET, …) is transport by definition
    if (direct.startsWith('UND_ERR_')) return { code: direct, message };
  }
  // why M1: coded PagehaulErrors (WAF_BLOCKED, NOT_FOUND, etc.) have their own .code
  // that the direct branch above already resolved as non-transport — the code doesn't
  // match _TRANSPORT_ERRNO_RE, so it returns { code: null } before reaching here.
  // The message scan below must NOT be skipped for T4-wrapped FETCH_FAILED errors
  // (which carry the real errno in their message) — see F22 test.
  // why cause scan: undici's envelope message is the info-free "fetch failed" —
  // the transport signature ("bad port", "connect ECONNREFUSED …") can live one
  // cause deep with no .code anywhere (v4 probe: port-9 "bad port"). Also lets the
  // proxy gate classify T4-wrapped FETCH_FAILEDs (message carries the errno) so
  // the F22 fallback fires; HTTP-status messages carry no transport signature,
  // so 403/404 PagehaulErrors stay non-transport (SEC-047 holds).
  const msgText = `${rawMessage} ${err.cause?.message ?? ''}`;
  const errnoMatch = msgText.match(_TRANSPORT_ERRNO_RE);
  if (errnoMatch) return { code: errnoMatch[0], message };
  // impit reqwest body-decode timeout embeds no standard name (V1 precedent)
  if (/source: TimedOut/.test(msgText)) return { code: 'ETIMEDOUT', message };
  const kindMatch = msgText.match(/kind: (\w+)/);
  if (kindMatch && _RUST_KIND_ERRNOS[kindMatch[1]]) {
    return { code: _RUST_KIND_ERRNOS[kindMatch[1]], message };
  }
  // Recorded impit transport dumps match none of the errno/kind shapes — stable label
  if (_TRANSPORT_TEXT_RE.test(msgText)) return { code: 'TRANSPORT', message };
  // RemoteProtocolError: undici/impit connection-level error when peer closes mid-protocol
  // (e.g., server accepts then destroys socket). Classify as transport so proxy fallback fires.
  if (err.name === 'RemoteProtocolError') return { code: 'TRANSPORT', message };
  return { code: null, message };
}

/** why F8: wrap a transport-classified error as coded FETCH_FAILED — or null when
 *  the error is non-transport (our-code bugs rethrow unmasked, §10 ruling: a
 *  TypeError from OUR code must never surface as FETCH_FAILED). Callers do
 *  `throw _wrapTransportError(err) ?? err;`. Specific wraps (TIMEOUT_ERROR,
 *  DNS_LOOKUP_FAILED, SSRF_BLOCKED) run FIRST at each site — this is the last branch. */
export function _wrapTransportError(err) {
  const { code } = _normalizeTransportError(err);
  if (code === null) return null;
  // why cause message: undici's envelope message is the info-free "fetch failed" —
  // the real diagnostic ("connect ECONNREFUSED …", "bad port", "other side closed")
  // lives one cause deep. impit errors carry the full Rust dump in .message and
  // have no cause, so they are unaffected by the ?? fallback.
  const rawMessage = `${code}: ${err.cause?.message ?? err.message}`;
  return new PagehaulError(FETCH_FAILED, redactUrlsInText(rawMessage), {
    cause: err,
  });
}

// SEC-047: only retry without proxy for connection-level errors (not HTTP 4xx/5xx) —
// the classifier enforces that: PagehaulError status codes classify as non-transport.
export async function _withProxyFallback(impl, url, options) {
  try {
    return await impl(url, options);
  } catch (err) {
    if (options.proxy && _normalizeTransportError(err).code !== null) {
      // PRIVACY: on proxy failure, retries without proxy — target sees real IP.
      // This is an ACCEPTED trade-off: proxy failure = target ban risk anyway.
      // To prevent fallback entirely, do not pass proxy to this function.
      try {
        return await impl(url, { ...options, proxy: undefined });
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

// ponytail: shared binary MIME detection — prevents raw binary dump to stdout/terminal
export const BINARY_CT_RE = /^(image|audio|video|font)\//i;
export const BINARY_APP_CT_RE =
  /^(application\/pdf|application\/octet-stream|application\/zip|application\/gzip)/i;

/** @throws if response Content-Type indicates binary (non-text) content */
function assertNotBinary(response) {
  const ct = response.headers.get('content-type') || '';
  if (BINARY_CT_RE.test(ct) || BINARY_APP_CT_RE.test(ct)) {
    throw new PagehaulError(
      UNSUPPORTED_CONTENT_TYPE,
      `Unsupported content-type: ${ct.split(';')[0].trim()}`,
    );
  }
}

// ponytail: shared streaming body read — enforces size limit on actual bytes, not Content-Length.
// Used by both fetchUltraLight (impit) and fetchLight (native fetch).
// Stream into a chunk array, then decode once after a single Buffer.concat.
// limit defaults to MAX_BODY_SIZE (50MB) for browser tiers; HTTP tiers pass MAX_HTTP_BODY_SIZE (10MB).
export async function _readBodyWithLimit(response, limit = MAX_BODY_SIZE) {
  const cl = parseInt(response.headers.get('content-length') || '0', 10);
  if (cl > limit) throw new PagehaulError(FETCH_FAILED, `Response body exceeds ${limit} limit`);
  assertNotBinary(response);
  const reader = response.body?.getReader?.();
  if (reader) {
    let totalBytes = 0;
    const decoder = new TextDecoder();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.length;
      if (totalBytes > limit)
        throw new PagehaulError(FETCH_FAILED, `Response body exceeds ${limit} limit`);
      chunks.push(value);
    }
    // Single concat + decode — avoids incremental decoder overhead and chunk array join
    return decoder.decode(Buffer.concat(chunks));
  }
  const text = await response.text();
  if (text.length > limit)
    throw new PagehaulError(FETCH_FAILED, `Response body exceeds ${limit} limit`);
  return text;
}

/**
 * Follow redirect chain with per-hop SSRF validation.
 * Extracted so fetch.mjs and robots.mjs share the same redirect + SSRF logic.
 *
 * @param {string} startUrl
 * @param {Function} fetchFn - async (url) => Response — performs one HTTP fetch
 * @returns {Response} final non-redirect response
 */
export async function followRedirects(startUrl, fetchFn) {
  let currentUrl = startUrl;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const response = await fetchFn(currentUrl);

    // Redirect handling
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location)
        throw new PagehaulError(
          FETCH_FAILED,
          `Redirect ${response.status} without Location header`,
        );
      const nextUrl = new URL(location, currentUrl).href;
      if (!(await validateRedirectUrl(nextUrl))) {
        throw new PagehaulError(
          SSRF_BLOCKED,
          `SSRF blocked: redirect hop ${hop + 1} → ${redactUrl(nextUrl)}`,
        );
      }
      // ponytail: cancel redirect body — undici won't close socket until body is consumed/GC'd
      response.body?.cancel?.();
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      const _meta = { status: response.status, statusText: response.statusText };
      // FL-07: cap hostile statusText at 100 chars — family rule: all four sites
      const _capStatusText = (s) => String(s ?? '').slice(0, 100);
      if (response.status === 401) {
        throw new PagehaulError(
          FETCH_FAILED,
          `HTTP 401: authentication required (${redactUrl(currentUrl)})`,
          {
            meta: _meta,
            suggestion: 'the target requires login credentials — this is not a network problem',
          },
        );
      }
      if (response.status === 403) {
        throw new PagehaulError(WAF_BLOCKED, `HTTP 403: ${_capStatusText(response.statusText)}`, {
          meta: _meta,
        });
      }
      if (response.status === 404) {
        throw new PagehaulError(NOT_FOUND, `HTTP 404: ${_capStatusText(response.statusText)}`, {
          meta: _meta,
        });
      }
      if (response.status === 429) {
        // why: capture the raw header so the rate limiter can honor it instead of blind-doubling
        _meta.retryAfter = response.headers.get('retry-after') || undefined;
        throw new PagehaulError(
          FETCH_FAILED,
          `HTTP 429: rate-limited by target (${redactUrl(currentUrl)})`,
          {
            meta: _meta,
            suggestion: 'target rate-limited — retry later or reduce request rate',
          },
        );
      }
      if (response.status >= 500) {
        throw new PagehaulError(
          UPSTREAM_ERROR,
          `HTTP ${response.status}: ${_capStatusText(response.statusText)}`,
          {
            meta: _meta,
          },
        );
      }
      throw new PagehaulError(
        FETCH_FAILED,
        `HTTP ${response.status}: ${_capStatusText(response.statusText)}`,
        {
          meta: _meta,
        },
      );
    }

    // SSRF: final URL check — catch DNS failures (treat as blocked redirect)
    try {
      if (response.url && response.url !== startUrl && !(await validateFinalUrl(response.url))) {
        throw new PagehaulError(
          SSRF_BLOCKED,
          `SSRF blocked: redirected to ${redactUrl(response.url)}`,
        );
      }
    } catch (err) {
      if (err?.code === 'DNS_LOOKUP_FAILED') {
        throw new PagehaulError(
          SSRF_BLOCKED,
          `SSRF blocked: redirect DNS failed — ${redactUrl(response.url)}`,
          { cause: err },
        );
      }
      throw err;
    }

    return response;
  }
  throw new PagehaulError(FETCH_FAILED, `Too many redirects (>${MAX_HOPS})`);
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
    headers: { 'User-Agent': DEFAULT_USER_AGENT },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout), // why: signal last — a later spread must never override the timeout (FL-12)
  };
  // why no `&& ProxyAgent` guard: undici is a pinned hard dependency, so the guard could
  // only ever be false in an install we do not support — and there it silently dropped the
  // caller's proxy and sent the request out with the real IP. The vault already rules that
  // a silent proxy bypass is a security leak. Fail loud instead.
  if (proxy) fetchOpts.dispatcher = _getProxyAgent(proxy);
  return fetchOpts;
}

// ─── Tier 0: UltraLight ─────────────────────────────────────────────────────

/** Tier 0: impit anti-detection HTTP, ~30MB RAM. @returns {Promise<string>} Raw HTML */
export function fetchUltraLight(url, options = {}) {
  return _withProxyFallback(_fetchUltraLightImpl, url, options);
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchUltraLightImpl(url, options = {}) {
  // TLS Impersonation (Task 1): options.impersonate maps to impit profile.
  // Omit browser when unset to preserve impit's native default for backward compatibility.
  const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
  // Note: impit handles timeouts internally; external signals not yet supported
  // for tier 0 (impit has no AbortSignal API in v0.14.3).
  let impersonateProfile;
  if (options.impersonate) {
    const mapped = IMPERSONATE_PROFILES[options.impersonate];
    if (mapped && mapped !== 'auto') {
      impersonateProfile = mapped;
    } else if (options.impersonate === 'auto') {
      impersonateProfile = 'chrome124';
    } else {
      // Invalid profile — fall back to default without echoing attacker-controlled input.
      console.error('[pagehaul] Unknown impersonate profile — using default');
      impersonateProfile = 'chrome124';
    }
  } else if (options.tlsProfile) {
    // why: engine.mjs sets options.tlsProfile from the advisor's learned per-domain pick,
    // but nothing in tier 0 read it — the learned fingerprint was computed and discarded.
    // transport.mjs is deleted, so the cycle is broken — static import is safe now.
    const learned = getTlsProfile(options.tlsProfile);
    if (learned?.impitProfile) impersonateProfile = learned.impitProfile;
  } else if (options.randomizeProfile) {
    impersonateProfile = _nextImpitProfile();
  }
  const opts = {
    timeout,
    followRedirects: false,
  };
  if (impersonateProfile) opts.browser = impersonateProfile;
  // ponytail: pass full credentials to proxy client; redactUrl handles logging
  if (options.proxy) opts.proxyUrl = options.proxy;
  // SEC-AUDIT: DNS rebinding TOCTOU — impit resolves DNS independently.
  // No custom resolver API available in impit (v0.14.3). Accept no fix until
  // upstream adds DNS pinning or custom lookup support. See SECURITY.md § DNS Rebinding.
  const impit = await _getImpitClient(opts);
  // why: tier 0 is optional — impit has no Android prebuild, so on those installs
  // getImpit() returns null. Fall through to tier 1 (fetchLight) rather than
  // crashing at module load. The PUBLIC fetchLight is called, not _fetchLightImpl,
  // because fetchLight = _withProxyFallback(_fetchLightImpl, …) — calling the private
  // impl directly would drop the proxy retry this URL has already paid for.
  if (!impit) {
    if (!_warnedImpitMissing) {
      _warnedImpitMissing = true;
      console.error(
        '[pagehaul] impit native bindings unavailable — tier 0 (anti-detection ' +
          'TLS fingerprint) is degraded to tier 1 (plain fetch). Targets see your ' +
          'real TLS fingerprint.',
      );
    }
    return _fetchLightImpl(url, options);
  }

  // why V1: wrap impit's abort/timeout in TIMEOUT_ERROR — the light tier wraps
  // its fetches; without this, tier 0 leaks impit's raw "Request timeout (N ms)
  // exceeded" past the [CODE] message. Suggestion: contract AI agents parse.
  let response;
  try {
    response = await followRedirects(url, (u) => impit.fetch(u));
  } catch (err) {
    // why: impit may throw TimeoutError for connection resets (not just timeouts).
    // Check transport classifier FIRST — if it's a transport error (ECONNRESET, etc.),
    // wrap as FETCH_FAILED, not TIMEOUT_ERROR.
    const transportInfo = _normalizeTransportError(err);
    if (transportInfo.code !== null) {
      throw _wrapTransportError(err);
    }
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    // why F8: non-timeout transport failures previously leaked RAW (bestbuy's
    // ~400-char uncoded hyper_util dump — no [CODE] prefix), breaking the
    // [CODE] message. Suggestion: contract AI agents parse.
    throw _wrapTransportError(err) ?? err;
  }
  // SEC: post-fetch DNS rebinding check — defense-in-depth. impit resolves DNS
  // independently (no custom resolver API), so a TOCTOU gap remains between
  // initial validateUrl and impit.connect(). This catches the final URL.
  try {
    if (response.url && !(await validateFinalUrl(response.url))) {
      throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: final URL ${redactUrl(response.url)}`);
    }
  } catch (err) {
    if (err?.code === 'DNS_LOOKUP_FAILED') {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked: final URL DNS failed — ${redactUrl(response.url)}`,
        { cause: err },
      );
    }
    throw err;
  }
  // why V1 (cont): body read inside try — same trickle-body rationale as the
  // light tier's wrap; impit timeouts can fire mid-body too.
  try {
    const body = await _readBodyWithLimit(response, _maxBytes(options));
    return body;
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    // why impit TimedOut: impit's Rust body decode surfaces timeout as a plain
    // Error embedding "reqwest::Error { kind: Body, source: TimedOut }" —
    // none of the standard names above match, so it leaked raw past V1's wrap
    // (found by the taxonomy family pin with a FLUSHED partial body, which the
    // old unflushed /hang-body route never reached).
    if (/source: TimedOut/.test(err?.message || '')) {
      const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    throw _wrapTransportError(err) ?? err; // why F8: coded, never raw (same as connect)
  }
}

// ─── Client Hints (Tier 1 only) ─────────────────────────────────────────────
// ponytail: "Not(A:Brand" version must track Chrome — check every 6 months
// For Firefox/Safari, Client Hints are not standard — we don't send them
function deriveClientHints(ua) {
  // Only Chrome/Edge send Client Hints — Firefox and Safari don't use them
  if (!ua.includes('Chrome') || ua.includes('Edg/')) return {};
  const chromeMatch = ua.match(/Chrome\/(\d+)/);
  if (!chromeMatch) return {};
  const v = chromeMatch[1];
  return {
    'sec-ch-ua': `"Chromium";v="${v}", "Google Chrome";v="${v}", "Not(A:Brand";v="24"`,
    'sec-ch-ua-mobile': ua.includes('Mobile') ? '?1' : '?0',
    'sec-ch-ua-platform': ua.includes('Windows')
      ? '"Windows"'
      : ua.includes('Macintosh')
        ? '"macOS"'
        : ua.includes('Linux')
          ? '"Linux"'
          : '"Android"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
  };
}
export { deriveClientHints };

// ─── Cookie Jar + Request Throttling (Tier 1 only) ─────────────────────────
// SEC-AUDIT: cookie jar toggle — PAGEHAUL_COOKIE_JAR_ENABLE=0 disables entirely.
// Default: enabled (preserves existing behavior). Disable for multi-user server isolation.
const COOKIE_JAR_ENABLED = process.env.PAGEHAUL_COOKIE_JAR_ENABLE !== '0';
const _cookieJar = new Map(); // Map<domain, {cookies: string, expires: number}>
const _lastRequestTime = new Map(); // Map<domain, number> (Date.now() timestamps)
const COOKIE_TTL_MS = 30 * 60 * 1000; // 30 minutes — matches __cf_bm TTL
export const DOMAIN_MAP_MAX = 5000; // matches crawl dedup ceiling
const THROTTLE_MIN_MS = 200;
const THROTTLE_MAX_MS = 800;

/**
 * Parse Set-Cookie headers and store cookies per domain.
 * Extracts only name=value pairs, ignores Path/Domain/HttpOnly/Secure/SameSite attributes.
 * Expired entries are dropped lazily by getCookies on read, not swept on write.
 * Enforces DOMAIN_MAP_MAX cap (evicts oldest).
 * @param {string} domain
 * @param {string[]|null} setCookieHeaders - Array of raw Set-Cookie header values, or null
 */
export function setCookies(domain, setCookieHeaders, jar) {
  if (!COOKIE_JAR_ENABLED) return; // SEC-AUDIT: cookie jar disabled per PAGEHAUL_COOKIE_JAR_ENABLE=0
  if (!setCookieHeaders || !setCookieHeaders.length) return;
  const now = Date.now();
  const target = jar || _cookieJar;
  // why no expiry sweep here: this ran a FULL O(n) walk of the jar before EVERY insert,
  // deleting nothing unless something happened to be stale — so a crawl paid O(n) per page
  // fetch, i.e. O(n^2) in distinct domains (25M Map iterations at the 5,000 cap). The read
  // path already drops stale entries lazily (getCookies deletes on read), and the
  // DOMAIN_MAP_MAX eviction below still bounds memory, so the sweep bought nothing but
  // the scan. DO NOT re-add it without a measurement showing the read path no longer covers
  // expiry.
  while (target.size >= DOMAIN_MAP_MAX) {
    target.delete(target.keys().next().value);
  }
  const pairs = setCookieHeaders.map((h) => h.split(';')[0].trim()).filter(Boolean);
  if (pairs.length) {
    target.set(domain, { cookies: pairs.join('; '), expires: now + COOKIE_TTL_MS });
  }
}

/**
 * Get stored cookies for a domain as a Cookie header value.
 * Returns null if no cookies or all expired.
 * @param {string} domain
 * @returns {string|null}
 */
export function getCookies(domain, jar) {
  if (!COOKIE_JAR_ENABLED) return ''; // SEC-AUDIT: cookie jar disabled per PAGEHAUL_COOKIE_JAR_ENABLE=0
  const source = jar || _cookieJar;
  const entry = source.get(domain);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    source.delete(domain);
    return null;
  }
  return entry.cookies;
}

/**
 * Random delay (200-800ms + jitter) before request to same domain.
 * Skipped when called from crawl.mjs (which has its own createDomainRateLimiter).
 * @param {string} domain
 * @param {boolean} [skipThrottle=false]
 */
export async function throttleRequest(domain, skipThrottle = false) {
  if (skipThrottle) return;
  const now = Date.now();
  const last = _lastRequestTime.get(domain) || 0;
  const elapsed = now - last;
  const base = THROTTLE_MIN_MS + Math.random() * (THROTTLE_MAX_MS - THROTTLE_MIN_MS);
  const delay = Math.max(0, base - elapsed);
  if (delay > 0) await new Promise((r) => setTimeout(r, delay));
  // ponytail: cap _lastRequestTime — prevents unbounded growth in long-running servers
  if (_lastRequestTime.size >= DOMAIN_MAP_MAX) {
    _lastRequestTime.delete(_lastRequestTime.keys().next().value);
  }
  _lastRequestTime.set(domain, Date.now());
}

/** Reset cookie jar and throttle state — test-only. */
export function clearCookieJar() {
  _cookieJar.clear();
  _lastRequestTime.clear();
}

// ─── Tier 1: Light ──────────────────────────────────────────────────────────

/** Tier 1: native fetch(), ~0MB RAM. Fastest for static HTML. @returns {Promise<string>} Raw HTML */
export function fetchLight(url, options = {}) {
  return _withProxyFallback(_fetchLightImpl, url, options);
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchLightImpl(url, options = {}) {
  const hostname = new URL(url).hostname;
  // TLS Impersonation (Task 1): for native fetch, apply TLS fingerprint via undici Agent
  // Note: full TLS impersonation requires Node 22+ with custom TLS context; for now
  // we apply matching Client Hints headers. impit (Tier 0) provides full fingerprint.
  // Select UA based on impersonate profile
  let ua;
  if (options.impersonate && options.impersonate !== 'auto') {
    const profile = options.impersonate;
    // Map impersonate profile to appropriate UA
    if (profile.startsWith('firefox')) {
      // Use a Firefox UA for firefox profiles
      // why: drawn from the shared UAS pool, not an inline list — 9 Firefox UAs spanning
      // 4 Android + 5 desktop across rv 125–128, instead of 3 desktop-only strings pinned
      // to 128.0. One UA source of truth.
      ua = UAS.filter((u) => /Firefox/i.test(u));
      ua = ua[Math.floor(Math.random() * ua.length)];
    } else if (profile.startsWith('safari') || profile === 'ios') {
      // Use Safari UA for safari/ios profiles
      // why: the Safari filter MUST exclude Chrome (Chrome UAs embed "Safari/537.36") and
      // Firefox, or a Safari-impersonation request sends a Chromium UA.
      ua = UAS.filter((u) => /Safari/i.test(u) && !/Chrome/i.test(u) && !/Firefox/i.test(u));
      ua = ua[Math.floor(Math.random() * ua.length)];
    } else {
      // Default to Chrome UA for chrome profiles - filter to Chrome UAs only
      const chromeUas = UAS.filter((u) => u.includes('Chrome') && !u.includes('Edg/'));
      const randomChromeUa = chromeUas[Math.floor(Math.random() * chromeUas.length)];
      ua = options.noRotateUA ? matchUAVersion(DEFAULT_USER_AGENT) : matchUAVersion(randomChromeUa);
    }
  } else {
    ua = options.noRotateUA ? matchUAVersion(DEFAULT_USER_AGENT) : matchUAVersion(randomUA());
  }
  // SEC-AUDIT: per-request cookie jar isolation — prevents cross-user leakage in server mode.
  // Server mode: each request gets its own jar via options._jar (set by serve-handlers).
  // CLI mode: options._jar is undefined → falls back to process-global _cookieJar.
  if (!options._jar && COOKIE_JAR_ENABLED) options._jar = _cookieJar;
  const jar = options._jar;
  await throttleRequest(hostname, options?.skipThrottle);
  const baseHeaders = {
    'User-Agent': ua,
    Accept: 'text/markdown, text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br',
    ...deriveClientHints(ua),
  };
  if (options.googleSearch) baseHeaders['Referer'] = 'https://www.google.com/';
  const storedCookies = getCookies(hostname, jar);
  if (storedCookies) baseHeaders['Cookie'] = storedCookies;

  const timeout = Number(options.timeout) || HTTP_LIGHT_TIMEOUT_MS;
  // Combine external signal (e.g., from MCP timeout) with internal timeout signal
  const externalSignal = options.signal;
  const timeoutSignal = AbortSignal.timeout(timeout);
  const combinedSignal = externalSignal
    ? AbortSignal.any([externalSignal, timeoutSignal])
    : timeoutSignal;
  const fetchOpts = {
    headers: { ...baseHeaders, ...options.customHeaders },
    redirect: 'manual',
    // Performance: enable keepalive for connection reuse (Task 2)
    keepalive: true,
    signal: combinedSignal, // why: signal last — a later spread must never override the timeout (FL-12)
  };
  // why no `&& ProxyAgent` guard: undici is a pinned hard dependency — see the note at
  // buildProxyFetchOpts. There, a false guard meant the request went out with the real IP.
  if (options.proxy) fetchOpts.dispatcher = _getProxyAgent(options.proxy);

  // SEC: DNS rebinding mitigation — resolveAndPin validates AND pins the IP,
  // closing the TOCTOU window where undici re-resolves independently.
  // Proxy path: ProxyAgent handles its own DNS — pinning applies to direct-connect only.
  // ponytail: impit path (tier 0) has no custom-resolver API — residual rebinding window
  // accepted (removing impit = perf regression; pinning everything = dropping tier 0).
  // Performance (Task 2): use shared undici Agent for connection reuse when no proxy.
  const _buildDispatcher = async (u) => {
    // why not `instanceof ProxyAgent`: naming the class here loads all of undici on
    // every unpinned direct fetch — the exact cost this defers. Constructor name is the
    // discriminator this file already uses to recognise a proxy dispatcher (see the
    // close() guards below), it is `undefined`-safe, and it cannot throw the TypeError
    // that `instanceof null` raised on an install without undici.
    if (fetchOpts.dispatcher?.constructor?.name === 'ProxyAgent') return fetchOpts.dispatcher;
    const pin = await resolveAndPin(u);
    if (!pin.ok) throw new PagehaulError(SSRF_BLOCKED, `URL blocked by SSRF — ${redactUrl(u)}`);
    if (!pin.ip) {
      // No pinning needed — use shared agent for connection reuse
      return _getUndiciAgent();
    }
    const ip = pin.ip;
    const family = pin.family;
    const Agent = getUndiciAgent();
    return new Agent({
      connect: {
        lookup: (hostname, opts, cb) => {
          cb(null, [{ address: ip, family }]);
        },
      },
    });
  };

  let response;
  try {
    response = await followRedirects(url, async (u) => {
      // why: close previous dispatcher to release connection pool before reassigning.
      // ProxyAgent handles its own DNS — only close custom Agent instances.
      // Don't close the shared undici Agent — it's meant to be reused across requests.
      const prev = fetchOpts.dispatcher;
      const sharedAgent = _getUndiciAgent();
      if (
        prev &&
        typeof prev.close === 'function' &&
        !(prev.constructor?.name === 'ProxyAgent') &&
        prev !== sharedAgent
      ) {
        prev.close();
      }
      fetchOpts.dispatcher = await _buildDispatcher(u);
      return fetch(u, fetchOpts);
    });
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      const timeout = Number(options.timeout) || HTTP_LIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    throw _wrapTransportError(err) ?? err; // why F8: coded, never raw (same as body read)
  } finally {
    // SECURITY: close pinned Agent — undici Agent holds keep-alive sockets;
    // per-fetch Agents without close() leak fds across long crawl/server lifetime.
    // BUT: don't close the shared undici Agent (_getUndiciAgent) - it's meant to be reused.
    // Also don't close if it's the same agent we started with (in case of redirects).
    const d = fetchOpts.dispatcher;
    const sharedAgent = _getUndiciAgent();
    if (
      d &&
      typeof d.close === 'function' &&
      !(d.constructor?.name === 'ProxyAgent') &&
      d !== sharedAgent
    ) {
      d.close();
    }
  }
  // ponytail: parse Set-Cookie for cookie jar persistence across requests
  setCookies(hostname, response.headers.getSetCookie?.() || null, jar);
  // SEC-AUDIT: body read inside try so AbortError from slow targets is also wrapped as TIMEOUT_ERROR.
  // Without this, a server that sends headers quickly then trickles body would leak a raw AbortError.
  let text;
  try {
    text = await _readBodyWithLimit(response, _maxBytes(options));
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      const timeout = Number(options.timeout) || HTTP_LIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    throw _wrapTransportError(err) ?? err; // why F8: coded, never raw (same as connect)
  }
  // ponytail: \x00 prefixes — native content types skip Readability+Turndown pipeline.
  // text/plain (llms.txt) passes through untouched (turndown corrupts underscores in URLs).
  // application/json gets fenced as a code block, not parsed as HTML.
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('text/markdown') || ct.includes('text/x-markdown')) {
    return '\x00MD:' + text;
  }
  if (ct.includes('text/plain')) {
    return '\x00TX:' + text;
  }
  if (ct.includes('application/json')) {
    return '\x00JS:' + text;
  }
  return text;
}

// Helper: maxBytes option with MAX_HTTP_BODY_SIZE default — used by HTTP tiers
function _maxBytes(opts) {
  return Number(opts.maxBytes) || MAX_HTTP_BODY_SIZE;
}

// ─── Shared raw fetch (non-HTML resources) ────────────────────────────────────

/**
 * Fetch a non-HTML resource (robots.txt, sitemap.xml) through the same
 * proxy/redirect/timeout machinery as the scrape tiers — WITHOUT the HTML
 * processing fetchLight applies (Readability prefixes, cookie jar, UA rotation,
 * throttling are all wrong for one-shot metadata fetches).
 * why V4+V5: robots.mjs used raw fetch() — proxy users got silently ignored
 * (ProxyAgent LRU never attached), no retry, and no coded errors. Reusing the
 * tier machinery here means a proxy config fix lands in one place.
 * @param {string} url - URL to fetch (SSRF-validated here AND per redirect hop)
 * @param {Object} [options] - { proxy, timeout (ms, default 10000), maxBytes (default 2MB), retries (default 2) }
 * @returns {Promise<string>} raw body text — NEVER passed through Readability
 * @throws {PagehaulError} coded errors on timeout/blocked/oversize (TIMEOUT_ERROR,
 *   SSRF_BLOCKED, ROBOTS_BODY_TOO_LARGE via maxBytes, FETCH_FAILED)
 */
export async function fetchRaw(url, options = {}) {
  // why validate HERE, not only at callers: followRedirects validates every hop
  // AFTER the first, so the entry URL was the one unvalidated request. All three
  // current callers (robots.mjs x2, cli-handlers.mjs x1) pre-validate, so this is
  // redundant today — and deliberately so. This is a fetch primitive: the next caller
  // that forgets validateUrl gets an SSRF hole with no test to catch it, because the
  // hole is a missing line, not a wrong one. The extra lookup is a DNS_CACHE hit
  // (5s TTL) for every current caller, so the redundancy is free.
  // why OUTSIDE the try: a DNS_LOOKUP_FAILED throw must not be swallowed into FETCH_FAILED.
  if (!(await validateUrl(url))) {
    throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: ${redactUrl(url)}`);
  }
  const timeout = Number(options.timeout) || 10_000;
  const maxBytes = Number(options.maxBytes) || 2_000_000;
  // why retries=0 default: metadata probes (robots/sitemap) previously used bare
  // fetch() — single-shot. Retrying a 404 robots.txt or a redirect loop 2× adds
  // latency without value and breaks single-shot call-count contracts in tests.
  const retries = Number.isFinite(Number(options.retries)) ? Number(options.retries) : 0;
  // why timeout wrap: same contract as the tiers — AI agents parse [TIMEOUT_ERROR]
  // programmatically; raw AbortError from slow robots.txt targets breaks the
  // [CODE] message. Suggestion: contract.
  const _oneAttempt = async () => {
    const fetchOpts = buildProxyFetchOpts(options.proxy, timeout);
    let response;
    try {
      response = await followRedirects(url, (u) => fetch(u, fetchOpts));
    } catch (err) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
        throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
          cause: err,
        });
      }
      // why DNS wrap: undici surfaces fetch-time DNS failure as bare TypeError
      // with cause.code=ENOTFOUND. validateUrl normally codes DNS first
      // (SSRF_BLOCKED) — this covers the bypass/TOCTOU window where the URL
      // validated but resolution failed at fetch time. DNS_LOOKUP_FAILED (not
      // TIMEOUT_ERROR) keeps the taxonomy honest; its default suggestion already
      // matches this case, so no override.
      if (err?.cause?.code === 'ENOTFOUND' || err?.cause?.code === 'EAI_AGAIN') {
        throw new PagehaulError(DNS_LOOKUP_FAILED, `DNS lookup failed — ${redactUrl(url)}`, {
          cause: err,
        });
      }
      throw _wrapTransportError(err) ?? err; // why F8: coded, never raw (same as body read)
    }
    // why NOT fetchLight's _readBodyWithLimit: robots/sitemap bodies are metadata,
    // not page content — the caller's cap (2MB robots cap, 256B probe snippet)
    // is the security boundary. Streaming reader caps mid-read, before buffering.
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > maxBytes) {
      response.body?.cancel?.();
      throw new PagehaulError(
        FETCH_FAILED,
        `Response too large: ${contentLength}B (max ${maxBytes}B)`,
      );
    }
    const reader = response.body?.getReader?.();
    if (!reader) return await response.text(); // non-ReadableStream (test mocks)
    const chunks = [];
    let totalBytes = 0;
    // why body read inside the SAME wrap: a server that flushes headers + a
    // partial chunk then stalls fires the abort mid-reader — the connect-phase
    // try/catch above doesn't cover it (found by the taxonomy pin, V1 residue).
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.length;
        if (totalBytes > maxBytes) {
          reader.cancel();
          throw new PagehaulError(FETCH_FAILED, `Response body exceeded ${maxBytes}B during read`);
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
        throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
          cause: err,
        });
      }
      // why F8: the mid-read PagehaulError(oversize) above must pass through
      // UNWRAPPED — it classifies non-transport (PagehaulError codes), so the
      // helper rethrows it untouched instead of double-wrapping.
      throw _wrapTransportError(err) ?? err;
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  };
  return withRetry(_oneAttempt, 'light', retries);
}
