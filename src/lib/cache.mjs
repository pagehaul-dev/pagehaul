// SPDX-License-Identifier: MIT
// ─── DISK CACHE ──────────────────────────────────────────────────────────────
// 5-minute TTL cache with LRU eviction at 100 entries.
// Cache key = SHA-256(normalizedUrl|tier|format) hex-encoded, truncated to 64 chars.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CACHE_DIR = path.join(__dirname, '..', '.cache');
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;

// ponytail: one-time startup sweep per directory — removes expired files accumulated across restarts
const _sweepDone = new Set();
function _sweepExpired(cacheDir) {
  if (_sweepDone.has(cacheDir)) return;
  _sweepDone.add(cacheDir);
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(cacheDir)) {
      if (f === '.gitkeep') continue;
      try {
        const stat = fs.statSync(path.join(cacheDir, f));
        if (now - stat.mtimeMs > CACHE_TTL_MS) fs.unlinkSync(path.join(cacheDir, f));
      } catch {
        /* file deleted between readdir and stat */
      }
    }
  } catch {
    /* cache dir doesn't exist yet */
  }
}

/**
 * Normalize URL for cache deduplication.
 * Strips fragments, trailing slashes/question marks, sorts query params,
 * removes www. prefix, lowercases hostname.
 * @param {string} url - Raw URL string
 * @returns {string} Normalized URL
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
 * Generate a deterministic cache key from URL, tier, and format.
 * Normalizes URL first (strip fragment, sort params, remove www).
 * Hex-encodes the SHA-256 hash, truncated to 64 chars.
 * @param {string} url - The scraped URL
 * @param {string} tier - The tier used (ultralight|light|balanced|heavy|auto)
 * @param {string} format - The output format (markdown|html|json)
 * @param {string} [selector] - Optional CSS selector for scoped extraction
 * @returns {string} Cache key safe for filenames
 */
export function getCacheKey(url, tier, format, selector) {
  return createHash('sha256')
    .update(`${normalizeUrl(url)}|${tier}|${format}|${selector || ''}`)
    .digest('hex')
    .slice(0, 64);
}

/**
 * Read from disk cache. Returns null on miss or expired entry.
 * Cache entries older than 5 minutes are auto-deleted.
 * @param {string} url - The scraped URL
 * @param {string} tier - The tier used
 * @param {string} format - The output format
 * @param {string} [selector] - Optional CSS selector for scoped extraction
 * @param {Object} [opts] - Options
 * @param {string} [opts.cacheDir] - Custom cache directory (default: .cache relative to module)
 * @returns {string|null} Cached content or null
 */
export function cacheRead(url, tier, format, selector, { cacheDir } = {}) {
  const CACHE_DIR = cacheDir || DEFAULT_CACHE_DIR;
  try {
    const cacheFile = path.join(CACHE_DIR, getCacheKey(url, tier, format, selector));
    const stat = fs.statSync(cacheFile);
    if (Date.now() - stat.mtimeMs > CACHE_TTL_MS) {
      fs.unlinkSync(cacheFile);
      return null;
    }
    return fs.readFileSync(cacheFile, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Write scraped content to disk cache.
 * Creates the cache directory if needed. Evicts oldest entries when count exceeds 100.
 * Write failures are silently ignored (cache is non-critical).
 * @param {string} url - The scraped URL
 * @param {string} tier - The tier used
 * @param {string} format - The output format
 * @param {string} content - The formatted output to cache
 * @param {string} [selector] - Optional CSS selector for scoped extraction
 * @param {Object} [opts] - Options
 * @param {string} [opts.cacheDir] - Custom cache directory (default: .cache relative to module)
 */
export function cacheWrite(url, tier, format, content, selector, { cacheDir } = {}) {
  const CACHE_DIR = cacheDir || DEFAULT_CACHE_DIR;
  _sweepExpired(CACHE_DIR);
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(CACHE_DIR, getCacheKey(url, tier, format, selector)), content, {
      encoding: 'utf8',
      mode: 0o600,
    });
    // LRU eviction: if too many entries, delete oldest
    // ponytail: race condition fix — statSync/unlinkSync can throw if concurrent
    // process deletes the file between readdirSync and statSync
    const entries = fs
      .readdirSync(CACHE_DIR)
      .filter((f) => f !== '.gitkeep')
      .map((f) => {
        try {
          return { name: f, mtime: fs.statSync(path.join(CACHE_DIR, f)).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.mtime - b.mtime);
    while (entries.length > MAX_CACHE_ENTRIES) {
      try {
        fs.unlinkSync(path.join(CACHE_DIR, entries.shift().name));
      } catch {
        /* already deleted by concurrent process */
      }
    }
  } catch (err) {
    // ponytail: generic message — err.message may leak cache directory path
    console.warn('[cache] write failed:', err.code || 'write error');
  }
}
