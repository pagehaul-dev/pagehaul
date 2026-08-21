// SPDX-License-Identifier: MIT
// ─── SIMPLE LRU CACHE ────────────────────────────────────────────────────────
// In-memory Map-based cache for repeated URL fetches. HTTP tiers only.
// 100 entries max, 5min TTL. Disabled via PAGEHAUL_CACHE_DISABLE=1.

const _cache = new Map();
const MAX_ENTRIES = 100;
const TTL_MS = 5 * 60 * 1000;

const _disabled = process.env.PAGEHAUL_CACHE_DISABLE === '1';

/**
 * Get cached HTML for a URL. Returns null on miss or if cache is disabled.
 * @param {string} url
 * @returns {string|null}
 */
export function getCached(url) {
  if (_disabled) return null;
  const entry = _cache.get(url);
  if (!entry) return null;
  if (Date.now() - entry.ts > TTL_MS) {
    _cache.delete(url);
    return null;
  }
  // ponytail: refresh TTL on access — LRU by recency, not insertion order
  _cache.delete(url);
  _cache.set(url, entry);
  return entry.html;
}

/**
 * Store HTML in cache. Evicts oldest entry when at capacity.
 * @param {string} url
 * @param {string} html
 */
export function setCache(url, html) {
  if (_disabled) return;
  if (_cache.size >= MAX_ENTRIES) {
    // ponytail: Map iterator yields insertion order — first key is oldest
    const oldest = _cache.keys().next().value;
    _cache.delete(oldest);
  }
  _cache.set(url, { html, ts: Date.now() });
}

/** Clear entire cache. Used by session sweep. */
export function clearCache() {
  _cache.clear();
}
