// SPDX-License-Identifier: MIT
// ─── SMART LRU CACHE WITH CONDITIONAL REVALIDATION ──────────────────────────
// In-memory Map-based cache for repeated URL fetches. HTTP tiers only.
// 100 entries max, 5min TTL. Disabled via PAGEHAUL_CACHE_DISABLE=1.
// Stores ETag/Last-Modified for conditional revalidation (RFC 7232).
// Parses Cache-Control max-age for per-entry TTL override.

const _cache = new Map();
const MAX_ENTRIES = 100;
const MAX_CACHE_BYTES = 64 * 1024 * 1024; // 64MB hard cap — fits 2.7GB budget
let _cacheBytes = 0;
const DEFAULT_TTL_MS = 5 * 60 * 1000;

const _disabled = process.env.PAGEHAUL_CACHE_DISABLE === '1';

// ─── Cache-Control Parsing ──────────────────────────────────────────────────

/**
 * Test-only: backdate a cache entry's timestamp to force expiry.
 * Eliminates flaky setTimeout-based expiry tests.
 * @param {string} url
 * @param {number} ageMs - how old the entry should appear (ms)
 */
export function _backdoorExpireEntry(url, ageMs) {
  const entry = _cache.get(url);
  if (entry) entry.ts = Date.now() - ageMs;
}

/**
 * Parse Cache-Control header into a directives map.
 * Handles comma-separated directives and quoted values.
 * @param {string} header
 * @returns {Object} e.g. { 'max-age': 300, 'no-store': true, 'no-cache': true }
 */
function parseCacheControl(header) {
  const directives = Object.create(null); // no prototype — header keys (__proto__, constructor) cannot pollute Object.prototype
  if (!header) return directives;
  let current = '';
  let inQuotes = false;
  for (const ch of header) {
    if (inQuotes) {
      current += ch;
      if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      current += ch;
      continue;
    }
    if (ch === ',') {
      pushCacheDirective(directives, current);
      current = '';
      continue;
    }
    current += ch;
  }
  pushCacheDirective(directives, current);
  return directives;
}

// Parse one "key" or "key=value" Cache-Control directive into `directives`.
// Skips empty keys (double/trailing commas) and prototype keys; max-age is parsed
// to a number (may be NaN/negative — setCache validates finiteness and sign).
function pushCacheDirective(directives, part) {
  const trimmed = part.trim().toLowerCase();
  if (!trimmed) return; // empty key from ",," or leading/trailing ","
  const eqIdx = trimmed.indexOf('=');
  let key, val;
  if (eqIdx > 0) {
    key = trimmed.slice(0, eqIdx).trim();
    val = trimmed
      .slice(eqIdx + 1)
      .trim()
      .replace(/^"|"$/g, '');
  } else {
    key = trimmed;
    val = true;
  }
  if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') return;
  directives[key] = key === 'max-age' ? parseInt(val, 10) : val;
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
 * Refreshes LRU recency on access (re-insertion moves to end of Map); entry.ts/TTL
 * is intentionally unchanged — access does not extend the entry's lifetime.
 * @param {string} url
 * @returns {string|null}
 */
export function getCached(url) {
  if (_disabled) return null;
  const entry = _cache.get(url);
  if (!entry) return null;
  if (Date.now() - entry.ts > entry.ttlMs) {
    _cacheBytes -= entry.size || 0;
    _cache.delete(url);
    return null;
  }
  // ponytail: refresh LRU recency on access — re-insertion moves to end of Map;
  // entry.ts/TTL unchanged (access does not extend lifetime).
  _cache.delete(url);
  _cache.set(url, entry);
  return entry.html;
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
  const size = Buffer.byteLength(html, 'utf8');
  // skip caching single entries larger than the whole budget (fail-safe)
  if (size > MAX_CACHE_BYTES) return;
  // Parse Cache-Control for no-store / max-age override
  let ttlMs = DEFAULT_TTL_MS;
  if (opts.cacheControl) {
    const cc = parseCacheControl(opts.cacheControl);
    // no-store / no-cache / private → never store (INC-10; pagehaul does not revalidate,
    // and 'private' responses are single-user — the in-memory cache must not hold them)
    if (cc['no-store'] || cc['no-cache'] || cc['private']) return;
    // max-age: only a finite, positive value overrides the default TTL.
    // max-age=0 (no-cache), negative, or malformed (NaN) → do not store.
    if (typeof cc['max-age'] === 'number') {
      if (!Number.isFinite(cc['max-age']) || cc['max-age'] <= 0) return;
      ttlMs = cc['max-age'] * 1000;
    }
  }
  // If overwriting an existing entry, subtract the old size first so
  // _cacheBytes stays accurate (INC-10: overwrite never subtracts old size).
  const existing = _cache.get(url);
  if (existing) {
    _cacheBytes -= existing.size || 0;
    _cache.delete(url);
  }
  // evict oldest entries until both count and byte budget are satisfied
  while ((_cache.size >= MAX_ENTRIES || _cacheBytes + size > MAX_CACHE_BYTES) && _cache.size > 0) {
    const oldest = _cache.keys().next().value;
    const removed = _cache.get(oldest);
    _cacheBytes -= removed.size || 0;
    _cache.delete(oldest);
  }
  _cacheBytes += size;
  _cache.set(url, {
    html,
    ts: Date.now(),
    ttlMs,
    size,
    etag: opts.etag,
    lastModified: opts.lastModified,
  });
}

/** Clear entire cache. Used by session sweep. */
export function clearCache() {
  _cache.clear();
  _cacheBytes = 0;
}
