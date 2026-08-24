// SPDX-License-Identifier: MIT
// ─── SMART LRU CACHE WITH CONDITIONAL REVALIDATION ──────────────────────────
// In-memory Map-based cache for repeated URL fetches. HTTP tiers only.
// 100 entries max, 5min TTL. Disabled via PAGEHAUL_CACHE_DISABLE=1.
// Stores ETag/Last-Modified for conditional revalidation (RFC 7232).
// Parses Cache-Control max-age for per-entry TTL override.

const _cache = new Map();
const MAX_ENTRIES = 100;
const DEFAULT_TTL_MS = 5 * 60 * 1000;

const _disabled = process.env.PAGEHAUL_CACHE_DISABLE === '1';

// ─── Cache-Control Parsing ──────────────────────────────────────────────────

/**
 * Parse Cache-Control header into a directives map.
 * Handles comma-separated directives and quoted values.
 * @param {string} header
 * @returns {Object} e.g. { 'max-age': 300, 'no-store': true, 'no-cache': true }
 */
function parseCacheControl(header) {
  if (!header) return {};
  const directives = {};
  for (const part of header.split(',')) {
    const trimmed = part.trim().toLowerCase();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed
        .slice(eqIdx + 1)
        .trim()
        .replace(/^"|"$/g, '');
      directives[key] = key === 'max-age' ? parseInt(val, 10) || 0 : val;
    } else {
      directives[trimmed] = true;
    }
  }
  return directives;
}

/**
 * Extract ETag and Last-Modified from response headers.
 * @param {Object} headers - Response headers (case-insensitive)
 * @returns {{ etag?: string, lastModified?: string }}
 */
function extractCacheHeaders(headers) {
  if (!headers) return {};
  const h =
    typeof headers.get === 'function'
      ? (k) => headers.get(k)
      : (k) => headers[k] || headers[k.toLowerCase()];
  return {
    etag: h('etag') || h('ETag') || undefined,
    lastModified: h('last-modified') || h('Last-Modified') || undefined,
  };
}

// ─── Core Cache API ─────────────────────────────────────────────────────────

/**
 * Normalize a URL for consistent cache key generation.
 * Strips www prefix, lowercases hostname, removes credentials, sorts params, strips hash/trailing slashes.
 * @param {string} url
 * @returns {string}
 */
export function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hostname = u.hostname.replace(/^www\./, '').toLowerCase();
    u.username = '';
    u.password = '';
    u.searchParams.sort();
    u.hash = '';
    let result = u.href;
    result = result.replace(/\/+$/, '').replace(/\?+$/, '');
    return result;
  } catch {
    return url;
  }
}

/**
 * Get cached HTML for a URL. Returns null on miss or if cache is disabled.
 * Refreshes TTL on access (LRU by recency).
 * @param {string} url
 * @returns {string|null}
 */
export function getCached(url) {
  if (_disabled) return null;
  const entry = _cache.get(url);
  if (!entry) return null;
  if (Date.now() - entry.ts > entry.ttlMs) {
    _cache.delete(url);
    return null;
  }
  // ponytail: refresh TTL on access — LRU by recency, not insertion order
  _cache.delete(url);
  _cache.set(url, entry);
  return entry.html;
}

/**
 * Get stale cache entry for conditional revalidation.
 * Returns { html, etag, lastModified, age } if entry exists past TTL.
 * Returns null if not cached or cache is disabled.
 * @param {string} url
 * @returns {{ html: string, etag?: string, lastModified?: string, age: number }|null}
 */
function getStaleEntry(url) {
  if (_disabled) return null;
  const entry = _cache.get(url);
  if (!entry) return null;
  const age = Date.now() - entry.ts;
  if (age <= entry.ttlMs) return null; // still fresh — use getCached instead
  return {
    html: entry.html,
    etag: entry.etag,
    lastModified: entry.lastModified,
    age,
  };
}

/**
 * Store HTML in cache with optional response headers for conditional revalidation.
 * Evicts oldest entry when at capacity.
 * @param {string} url
 * @param {string} html
 * @param {Object} [opts]
 * @param {string} [opts.etag] - ETag header value
 * @param {string} [opts.lastModified] - Last-Modified header value
 * @param {string} [opts.cacheControl] - Cache-Control header value (overrides default TTL)
 */
export function setCache(url, html, opts = {}) {
  if (_disabled) return;
  if (_cache.size >= MAX_ENTRIES) {
    // ponytail: Map iterator yields insertion order — first key is oldest
    const oldest = _cache.keys().next().value;
    _cache.delete(oldest);
  }
  // Parse Cache-Control for max-age override
  let ttlMs = DEFAULT_TTL_MS;
  if (opts.cacheControl) {
    const cc = parseCacheControl(opts.cacheControl);
    // no-store / no-cache → don't cache (but caller already decided to cache, so respect it)
    if (typeof cc['max-age'] === 'number' && cc['max-age'] > 0) {
      ttlMs = cc['max-age'] * 1000;
    }
  }
  _cache.set(url, {
    html,
    ts: Date.now(),
    ttlMs,
    etag: opts.etag,
    lastModified: opts.lastModified,
  });
}

/** Clear entire cache. Used by session sweep. */
export function clearCache() {
  _cache.clear();
}
