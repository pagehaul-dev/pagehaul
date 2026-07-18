// SPDX-License-Identifier: MIT
// ─── FETCH TIERS ─────────────────────────────────────────────────────────────
// Tier 0: impit (anti-detection HTTP, ~30MB RAM)
// Tier 1: native fetch() (instant, ~0 RAM, for static HTML)
// Tier 2/3: see browser.mjs

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { Impit } from 'impit';
import { validateFinalUrl, validateRedirectUrl } from './ssrf.mjs';
import { randomUA, DEFAULT_USER_AGENT } from './ua.mjs';

// SEC-063: strip credentials from proxy URL — prevents leak in process listings (ps aux)
// ponytail: reused by both impit (proxyUrl) and native fetch (ProxyAgent)
function stripProxyCredentials(proxyUrl) {
  if (!proxyUrl) return proxyUrl;
  try {
    const u = new URL(proxyUrl);
    u.username = '';
    u.password = '';
    return u.href;
  } catch {
    return proxyUrl;
  }
}

// ponytail: 50MB body cap — prevents OOM on 2.7GB device from large HTML/JSON responses
const MAX_BODY_SIZE = 50 * 1024 * 1024;

// ─── Ad/Tracker Domain Blocklist ──────────────────────────────────────────────
const AD_DOMAINS = new Set([
  'doubleclick.net',
  'googlesyndication.com',
  'google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'googleadservices.com',
  'facebook.com',
  'connect.facebook.net',
  'fbcdn.net',
  'twitter.com',
  'ads.twitter.com',
  'syndication.twitter.com',
  'amazon-adsystem.com',
  'media.net',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'scorecardresearch.com',
  'quantserve.com',
  'quantcast.com',
  'moatads.com',
  'adsrvr.org',
  'adnxs.com',
  'bidswitch.net',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'casalemedia.com',
  'indexexchange.com',
  'sharethrough.com',
  'teads.tv',
  'spotxchange.com',
  'chartbeat.com',
  'chartbeat.net',
  'hotjar.com',
  'crazyegg.com',
  'fullstory.com',
  'mouseflow.com',
  'luckyorange.com',
  'optimizely.com',
  'segment.com',
  'segment.io',
  'amplitude.com',
  'mixpanel.com',
  'heap.io',
  'pendo.io',
  'launchdarkly.com',
  'branch.io',
  'appsflyer.com',
  'adjust.com',
  'singular.net',
  'kochava.com',
  'hasoffers.com',
  'impact.com',
]);

/**
 * Check if a URL's hostname matches a known ad/tracker domain.
 * @param {string} url - URL to check
 * @returns {boolean} True if hostname is an ad/tracker domain
 */
export function isAdDomain(url) {
  try {
    const hostname = new URL(url).hostname;
    // ponytail: check exact match and parent domains (e.g. sub.doubleclick.net)
    let h = hostname;
    while (h) {
      if (AD_DOMAINS.has(h)) return true;
      const dot = h.indexOf('.');
      if (dot === -1) break;
      h = h.slice(dot + 1);
    }
  } catch {}
  return false;
}

// why: undici is bundled with Node 18+, no new dependency needed.
// ProxyAgent is used by both got-scraping and native fetch via the dispatcher option.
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
    throw new Error(
      `Binary content detected (${ct.split(';')[0].trim()}) — cannot be formatted as HTML/Markdown`,
    );
  }
}

// ─── Tier 0: UltraLight ─────────────────────────────────────────────────────

/** Tier 0: impit anti-detection HTTP, ~30MB RAM. @returns {Promise<string>} Raw HTML */
export function fetchUltraLight(url, options = {}) {
  return _withProxyFallback(_fetchUltraLightImpl, url, options);
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchUltraLightImpl(url, options = {}) {
  // ponytail: manual redirect loop — impit is Fetch-API-compatible with no beforeRedirect hook
  const opts = {
    browser: 'chrome124',
    timeout: Number(options.timeout) || 20000,
    followRedirects: false,
  };
  if (options.proxy) opts.proxyUrl = stripProxyCredentials(options.proxy);
  const impit = new Impit(opts);

  const MAX_HOPS = 10;
  let currentUrl = url;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const response = await impit.fetch(currentUrl);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect ${response.status} without Location header`);
      const nextUrl = new URL(location, currentUrl).href;
      if (!(await validateRedirectUrl(nextUrl))) {
        throw new Error(`SSRF blocked: redirect hop ${hop + 1} → ${new URL(nextUrl).hostname}`);
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    // SSRF: final URL check (belt-and-suspenders)
    if (response.url && response.url !== url && !(await validateFinalUrl(response.url))) {
      throw new Error(`SSRF blocked: redirected to ${new URL(response.url).hostname}`);
    }

    // ponytail: Content-Length upfront check — prevents OOM for known-size responses
    const cl = parseInt(response.headers.get('content-length') || '0', 10);
    if (cl > MAX_BODY_SIZE) throw new Error(`Response body exceeds 50MB limit (${cl} bytes)`);

    // Binary content detection — prevents raw binary dump to stdout/terminal
    assertNotBinary(response);

    const text = await response.text();
    // why: enforce limit after read — CL may be absent or mismatched
    if (text.length > MAX_BODY_SIZE) throw new Error(`Response body exceeds 50MB limit`);
    return text;
  }
  throw new Error(`Too many redirects (>${MAX_HOPS})`);
}

// ─── Tier 1: Light ──────────────────────────────────────────────────────────

/** Tier 1: native fetch(), ~0MB RAM. Fastest for static HTML. @returns {Promise<string>} Raw HTML */
export function fetchLight(url, options = {}) {
  return _withProxyFallback(_fetchLightImpl, url, options);
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchLightImpl(url, options = {}) {
  const ua = options.noRotateUA ? DEFAULT_USER_AGENT : randomUA();
  const baseHeaders = {
    'User-Agent': ua,
    Accept: 'text/markdown, text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br',
  };
  // why: Google referer makes requests appear as organic search traffic
  if (options.googleSearch) baseHeaders['Referer'] = 'https://www.google.com/';

  // why: per-hop SSRF — manual redirect loop validates each hop individually,
  // not just the final URL. Prevents redirect chain from public IP → private IP.
  const MAX_HOPS = 10;
  let currentUrl = url;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const fetchOpts = {
      headers: { ...baseHeaders, ...options.customHeaders },
      signal: AbortSignal.timeout(Number(options.timeout) || 15000),
      redirect: 'manual',
    };
    // why: native fetch uses undici dispatcher for proxy (Node 18+)
    if (options.proxy && ProxyAgent)
      fetchOpts.dispatcher = new ProxyAgent(stripProxyCredentials(options.proxy));
    const response = await fetch(currentUrl, fetchOpts);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect ${response.status} without Location header`);
      // why: resolve relative redirects against current URL, then validate each hop
      const nextUrl = new URL(location, currentUrl).href;
      if (!(await validateRedirectUrl(nextUrl))) {
        throw new Error(`SSRF blocked: redirect hop ${hop + 1} → ${new URL(nextUrl).hostname}`);
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    // ponytail: Content-Length upfront check — prevents OOM for known-size responses
    const cl = parseInt(response.headers.get('content-length') || '0', 10);
    if (cl > MAX_BODY_SIZE) throw new Error(`Response body exceeds 50MB limit (${cl} bytes)`);

    // Binary content detection — prevents raw binary dump to stdout/terminal
    assertNotBinary(response);

    const ct = response.headers.get('content-type') || '';
    const textRd = await response.text();
    // why: enforce limit after read — CL may be absent or mismatched
    if (textRd.length > MAX_BODY_SIZE) throw new Error(`Response body exceeds 50MB limit`);
    // ponytail: \x00MD: prefix — native markdown skips Readability+Turndown pipeline.
    // Readability expects HTML; feeding it markdown mangles the output.
    if (ct.includes('text/markdown') || ct.includes('text/x-markdown')) {
      return '\x00MD:' + textRd;
    }
    return textRd;
  }
  throw new Error(`Too many redirects (>${MAX_HOPS})`);
}
