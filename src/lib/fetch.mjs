// SPDX-License-Identifier: MIT
// ─── FETCH TIERS ─────────────────────────────────────────────────────────────
// Tier 0: impit (anti-detection HTTP, ~30MB RAM)
// Tier 1: native fetch() (instant, ~0 RAM, for static HTML)
// Tier 2/3: see browser.mjs

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { Impit } from 'impit';
import {
  validateUrl,
  validateFinalUrl,
  validateRedirectUrl,
  redactUrl,
  dnsGetAddresses,
} from './ssrf.mjs';
import { randomUA, DEFAULT_USER_AGENT } from './ua.mjs';
import net from 'node:net';
import tls from 'node:tls';
import { MAX_HOPS, MAX_BODY_SIZE } from './constants.mjs';
import { PagehaulError, SSRF_BLOCKED, FETCH_FAILED, UPSTREAM_ERROR } from './errors.mjs';

// why: undici ProxyAgent for HTTP/HTTPS proxy + SSRF connect override.
// Declared as direct dependency (was phantom — relied on cheerio transitive).
let ProxyAgent = null;
try {
  ({ ProxyAgent } = require('undici'));
} catch {
  /* undici unavailable — proxy support disabled */
}

// ─── Proxy Fallback Wrapper ──────────────────────────────────────────────────
// why: deduplicated — both fetchUltraLight and fetchLight retry without proxy on failure.
// SSRF protection runs before fetch functions, so direct connection is safe.

// SEC-047: only retry without proxy for connection-level errors (not HTTP 4xx/5xx)
const _PROXY_RETRY_ERRORS = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET']);

// SEC-047: exported for testing
export async function _withProxyFallback(impl, url, options) {
  try {
    return await impl(url, options);
  } catch (err) {
    if (options.proxy && _PROXY_RETRY_ERRORS.has(err.code)) {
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
const BINARY_CT_RE = /^(image|audio|video|font)\//i;
const BINARY_APP_CT_RE =
  /^(application\/pdf|application\/octet-stream|application\/zip|application\/gzip)/i;

/** @throws if response Content-Type indicates binary (non-text) content */
function assertNotBinary(response) {
  const ct = response.headers.get('content-type') || '';
  if (BINARY_CT_RE.test(ct) || BINARY_APP_CT_RE.test(ct)) {
    throw new PagehaulError(
      FETCH_FAILED,
      `Binary content detected (${ct.split(';')[0].trim()}) — cannot be formatted as HTML/Markdown`,
    );
  }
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
      if (response.status >= 500) {
        throw new PagehaulError(UPSTREAM_ERROR, `HTTP ${response.status}: ${response.statusText}`);
      }
      throw new PagehaulError(FETCH_FAILED, `HTTP ${response.status}: ${response.statusText}`);
    }

    // SSRF: final URL check
    if (response.url && response.url !== startUrl && !(await validateFinalUrl(response.url))) {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked: redirected to ${new URL(response.url).hostname}`,
      );
    }

    return response;
  }
  throw new PagehaulError(FETCH_FAILED, `Too many redirects (>${MAX_HOPS})`);
}

// ─── Tier 0: UltraLight ─────────────────────────────────────────────────────

/** Tier 0: impit anti-detection HTTP, ~30MB RAM. @returns {Promise<string>} Raw HTML */
export function fetchUltraLight(url, options = {}) {
  return _withProxyFallback(_fetchUltraLightImpl, url, options);
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchUltraLightImpl(url, options = {}) {
  const opts = {
    browser: 'chrome124',
    timeout: Number(options.timeout) || 20000,
    followRedirects: false,
  };
  // ponytail: pass full credentials to proxy client; redactUrl handles logging
  if (options.proxy) opts.proxyUrl = options.proxy;
  // SEC-AUDIT: DNS rebinding TOCTOU — impit resolves DNS independently.
  // No custom resolver API available in impit (v0.14.3). Accept no fix until
  // upstream adds DNS pinning or custom lookup support. See SECURITY.md § DNS Rebinding.
  const impit = new Impit(opts);

  const response = await followRedirects(url, (u) => impit.fetch(u));
  // SEC: post-fetch DNS rebinding check — defense-in-depth. impit resolves DNS
  // independently (no custom resolver API), so a TOCTOU gap remains between
  // initial validateUrl and impit.connect(). This catches the final URL.
  if (response.url && !(await validateFinalUrl(response.url))) {
    throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: final URL ${redactUrl(response.url)}`);
  }
  const cl = parseInt(response.headers.get('content-length') || '0', 10);
  if (cl > MAX_BODY_SIZE) throw new PagehaulError(FETCH_FAILED, `Response body exceeds 50MB limit`);
  assertNotBinary(response);
  // SEC: streaming body read — Content-Length can be spoofed, so we enforce
  // the size limit on actual bytes received, not the declared length.
  const reader = response.body?.getReader?.();
  if (reader) {
    let totalBytes = 0;
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.length;
      if (totalBytes > MAX_BODY_SIZE)
        throw new PagehaulError(FETCH_FAILED, `Response body exceeds 50MB limit`);
      chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  }
  // ponytail: fallback if body.getReader unavailable (impit Response wrapping)
  const text = await response.text();
  if (text.length > MAX_BODY_SIZE)
    throw new PagehaulError(FETCH_FAILED, `Response body exceeds 50MB limit`);
  return text;
}

// ─── Client Hints (Tier 1 only) ─────────────────────────────────────────────
// ponytail: "Not(A:Brand" version must track Chrome — check every 6 months
function deriveClientHints(ua) {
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
const DOMAIN_MAP_MAX = 5000; // matches crawl dedup ceiling
const THROTTLE_MIN_MS = 200;
const THROTTLE_MAX_MS = 800;

/**
 * Parse Set-Cookie headers and store cookies per domain.
 * Extracts only name=value pairs, ignores Path/Domain/HttpOnly/Secure/SameSite attributes.
 * Evicts expired entries on write. Enforces DOMAIN_MAP_MAX cap (evicts oldest).
 * @param {string} domain
 * @param {string[]|null} setCookieHeaders - Array of raw Set-Cookie header values, or null
 */
export function setCookies(domain, setCookieHeaders) {
  if (!COOKIE_JAR_ENABLED) return; // SEC-AUDIT: cookie jar disabled per PAGEHAUL_COOKIE_JAR_ENABLE=0
  if (!setCookieHeaders || !setCookieHeaders.length) return;
  const now = Date.now();
  for (const [key, val] of _cookieJar) {
    if (val.expires < now) _cookieJar.delete(key);
  }
  while (_cookieJar.size >= DOMAIN_MAP_MAX) {
    _cookieJar.delete(_cookieJar.keys().next().value);
  }
  const pairs = setCookieHeaders.map((h) => h.split(';')[0].trim()).filter(Boolean);
  if (pairs.length) {
    _cookieJar.set(domain, { cookies: pairs.join('; '), expires: now + COOKIE_TTL_MS });
  }
}

/**
 * Get stored cookies for a domain as a Cookie header value.
 * Returns null if no cookies or all expired.
 * @param {string} domain
 * @returns {string|null}
 */
export function getCookies(domain) {
  if (!COOKIE_JAR_ENABLED) return ''; // SEC-AUDIT: cookie jar disabled per PAGEHAUL_COOKIE_JAR_ENABLE=0
  const entry = _cookieJar.get(domain);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    _cookieJar.delete(domain);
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
  await throttleRequest(hostname, options?.skipThrottle);

  const ua = options.noRotateUA ? DEFAULT_USER_AGENT : randomUA();
  const baseHeaders = {
    'User-Agent': ua,
    Accept: 'text/markdown, text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br',
    ...deriveClientHints(ua),
  };
  if (options.googleSearch) baseHeaders['Referer'] = 'https://www.google.com/';
  const storedCookies = getCookies(hostname);
  if (storedCookies) baseHeaders['Cookie'] = storedCookies;

  const fetchOpts = {
    headers: { ...baseHeaders, ...options.customHeaders },
    signal: AbortSignal.timeout(Number(options.timeout) || 15000),
    redirect: 'manual',
  };
  if (options.proxy && ProxyAgent) fetchOpts.dispatcher = new ProxyAgent(options.proxy);

  // SEC: DNS rebinding mitigation — use cached DNS to prevent TOCTOU race.
  // Rebuild dispatcher per redirect hop when hostname changes (B-H1 fix).
  // Cache miss = safe fallback to default resolver (no stale state to pin to).
  // Only applies to non-proxy requests (ProxyAgent handles its own DNS).
  const _buildDispatcher = async (u) => {
    if (fetchOpts.dispatcher instanceof ProxyAgent) return fetchOpts.dispatcher;
    const h = new URL(u).hostname;
    let cached = dnsGetAddresses(h);
    // SEC: fresh resolve on cache miss — falls back to system resolver without
    // validation if we don't re-resolve here. validateUrl caches the result.
    if (!cached || cached.length === 0) {
      // SEC: await validates + populates DNS cache before dnsGetAddresses check.
      // .catch() swallows — fail-closed: dnsGetAddresses returns empty on blocked hosts.
      await validateUrl(u).catch(() => {});
      cached = dnsGetAddresses(h);
    }
    if (cached && cached.length > 0) {
      const ip = cached[0];
      return new (require('undici').Agent)({
        connect: (opts, cb) => {
          const port = Number(opts.port) || (opts.protocol === 'https:' ? 443 : 80);
          const connectFn = opts.protocol === 'https:' ? tls.connect : net.connect;
          // CRITICAL: servername must be the original hostname, not the IP — preserves TLS SNI
          return connectFn({ host: ip, hostname: ip, port, servername: opts.hostname }, cb);
        },
      });
    }
    return undefined;
  };

  const response = await followRedirects(url, async (u) => {
    // why: close previous dispatcher to release connection pool before reassigning.
    // ProxyAgent handles its own DNS — only close custom Agent instances.
    const prev = fetchOpts.dispatcher;
    if (prev && typeof prev.close === 'function' && !(prev.constructor?.name === 'ProxyAgent')) {
      prev.close();
    }
    fetchOpts.dispatcher = await _buildDispatcher(u);
    return fetch(u, fetchOpts);
  });
  // ponytail: parse Set-Cookie for cookie jar persistence across requests
  setCookies(hostname, response.headers.getSetCookie?.() || null);
  // SEC: streaming body read — Content-Length can be spoofed, enforce limit on actual bytes
  const cl = parseInt(response.headers.get('content-length') || '0', 10);
  if (cl > MAX_BODY_SIZE) throw new PagehaulError(FETCH_FAILED, `Response body exceeds 50MB limit`);
  assertNotBinary(response);
  const reader = response.body?.getReader?.();
  let text;
  if (reader) {
    let totalBytes = 0;
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.length;
      if (totalBytes > MAX_BODY_SIZE)
        throw new PagehaulError(FETCH_FAILED, `Response body exceeds 50MB limit`);
      chunks.push(value);
    }
    text = new TextDecoder().decode(Buffer.concat(chunks));
  } else {
    text = await response.text();
    if (text.length > MAX_BODY_SIZE)
      throw new PagehaulError(FETCH_FAILED, `Response body exceeds 50MB limit`);
  }
  // ponytail: \x00MD: prefix — native markdown skips Readability+Turndown pipeline.
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('text/markdown') || ct.includes('text/x-markdown')) {
    return '\x00MD:' + text;
  }
  return text;
}
