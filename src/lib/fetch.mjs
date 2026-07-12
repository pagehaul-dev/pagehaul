// SPDX-License-Identifier: MIT
// ─── FETCH TIERS ─────────────────────────────────────────────────────────────
// Tier 0: impit (anti-detection HTTP, ~30MB RAM)
// Tier 1: native fetch() (instant, ~0 RAM, for static HTML)
// Tier 2/3: see browser.mjs

import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { Impit } from 'impit';
import { validateFinalUrl } from './ssrf.mjs';
import { randomUA } from './ua.mjs';

// ponytail: 50MB body cap — prevents OOM on 2.7GB device from large HTML/JSON responses
const MAX_BODY_SIZE = 50 * 1024 * 1024;
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Redmi 4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

// why: undici is bundled with Node 18+, no new dependency needed.
// ProxyAgent is used by both got-scraping and native fetch via the dispatcher option.
let ProxyAgent = null;
try {
  ({ ProxyAgent } = require('undici'));
} catch {
  /* undici unavailable — proxy support disabled */
}

// ─── Tier 0: UltraLight ─────────────────────────────────────────────────────

/** Tier 0: impit anti-detection HTTP, ~30MB RAM. @returns {Promise<string>} Raw HTML */
export async function fetchUltraLight(url, options = {}) {
  try {
    return await _fetchUltraLightImpl(url, options);
  } catch (err) {
    // why: proxy fallback — if proxy fails, retry without proxy. SSRF protection
    // runs before fetch functions, so direct connection is safe.
    if (options.proxy) {
      try {
        return await _fetchUltraLightImpl(url, { ...options, proxy: undefined });
      } catch {
        throw err; // throw original error if direct also fails
      }
    }
    throw err;
  }
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchUltraLightImpl(url, options = {}) {
  // ponytail: manual redirect loop — impit is Fetch-API-compatible with no beforeRedirect hook
  const opts = {
    browser: 'chrome124',
    timeout: Number(options.timeout) || 20000,
    followRedirects: false,
  };
  if (options.proxy) opts.proxyUrl = options.proxy;
  const impit = new Impit(opts);

  const MAX_HOPS = 10;
  let currentUrl = url;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const response = await impit.fetch(currentUrl);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect ${response.status} without Location header`);
      const nextUrl = new URL(location, currentUrl).href;
      if (!(await validateFinalUrl(nextUrl))) {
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

    const text = await response.text();
    // why: enforce limit after read — CL may be absent or mismatched
    if (text.length > MAX_BODY_SIZE) throw new Error(`Response body exceeds 50MB limit`);
    return text;
  }
  throw new Error(`Too many redirects (>${MAX_HOPS})`);
}

// ─── Tier 1: Light ──────────────────────────────────────────────────────────

/** Tier 1: native fetch(), ~0MB RAM. Fastest for static HTML. @returns {Promise<string>} Raw HTML */
export async function fetchLight(url, options = {}) {
  try {
    return await _fetchLightImpl(url, options);
  } catch (err) {
    // why: proxy fallback — if proxy fails, retry without proxy. SSRF protection
    // runs before fetch functions, so direct connection is safe.
    if (options.proxy) {
      try {
        return await _fetchLightImpl(url, { ...options, proxy: undefined });
      } catch {
        throw err; // throw original error if direct also fails
      }
    }
    throw err;
  }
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
    if (options.proxy && ProxyAgent) fetchOpts.dispatcher = new ProxyAgent(options.proxy);
    const response = await fetch(currentUrl, fetchOpts);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect ${response.status} without Location header`);
      // why: resolve relative redirects against current URL, then validate each hop
      const nextUrl = new URL(location, currentUrl).href;
      if (!(await validateFinalUrl(nextUrl))) {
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

    const textRd = await response.text();
    // why: enforce limit after read — CL may be absent or mismatched
    if (textRd.length > MAX_BODY_SIZE) throw new Error(`Response body exceeds 50MB limit`);
    const ct = response.headers.get('content-type') || '';
    // ponytail: \x00MD: prefix — native markdown skips Readability+Turndown pipeline.
    // Readability expects HTML; feeding it markdown mangles the output.
    if (ct.includes('text/markdown') || ct.includes('text/x-markdown')) {
      return '\x00MD:' + textRd;
    }
    return textRd;
  }
  throw new Error(`Too many redirects (>${MAX_HOPS})`);
}

// Re-export browser functions for backward compatibility.
// New code should import directly from './browser.mjs'.
export {
  getAbortSignal,
  triggerShutdown,
  _resetAbortController,
  BALANCED_BLOCK_PATTERNS,
  HEAVY_BLOCK_PATTERNS,
  extractFromContext,
  scrapeBalanced,
  scrapeHeavy,
} from './browser.mjs';
export { createBrowserPool, closeBrowserPool } from './browser-pool.mjs';