// SPDX-License-Identifier: MIT
// Serve helpers — auth, rate limiting, response utilities, semaphore factory.
// why: extracted from serve.mjs to keep entry point under 200 lines.

import { createHash, timingSafeEqual } from 'node:crypto';
import { PagehaulError, HEADER_INVALID, ERROR_CODES } from './errors.mjs';
import { redactUrlsInText } from './ssrf.mjs';

// ─── AUTH (non-loopback) ───────────────────────────────────────────────────
// SEC-042: When host !== 127.0.0.1, require PAGEHAUL_API_KEY env var.
// why: mutable — set by startServer() after resolving actual bind address.
let _authRequired = false;

function _isNonLoopback(host) {
  return host && host !== '127.0.0.1' && host !== '::1' && host !== 'localhost' && host !== '';
}

function checkAuth(req) {
  if (!_authRequired) return true;
  const key = process.env.PAGEHAUL_API_KEY;
  if (!key) return false;
  // why: headers.authorization can be an array (duplicate headers) or non-string in
  // some servers — a non-string would throw in digest(). Treat it as absent (fail
  // closed) instead of crashing the request.
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const expected = `Bearer ${key}`;
  // SEC-042: timing-safe comparison prevents character-by-character oracle
  // attacks. why: SHA-256 both sides to fixed 32-byte digests so timingSafeEqual
  // never sees a length branch — the old length check was itself an oracle
  // signal (timing/shape differed by token length).
  const digest = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(auth), digest(expected));
}

// ─── RESPONSE HELPERS ──────────────────────────────────────────────────────

function jsonRes(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

// ponytail: thin wrapper — adds machine-readable `code` when err is PagehaulError
function jsonError(res, status, message, err) {
  const code = err instanceof PagehaulError ? err.code : undefined;
  jsonRes(res, status, { ok: false, error: message, ...(code && { code }) });
}

function addCors(req, res) {
  const origin = req.headers.origin;
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Vary', 'Origin');
  }
  // Security headers (defense-in-depth)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
}

function parseQuery(urlStr) {
  try {
    return Object.fromEntries(new URL(urlStr, 'http://x').searchParams);
  } catch {
    return {};
  }
}

/**
 * Build the request base URL from the Host header, fail-closed.
 * A missing or malformed Host header makes `new URL(req.url, base)` throw
 * TypeError, which surfaces as an unhandled 500. Validate up front and
 * return 400 instead (INC-12).
 * @param {import('node:http').IncomingMessage} req
 * @returns {string} Base URL like `http://host:port/`
 * @throws {PagehaulError} status 400 when Host is missing or malformed
 */
export function resolveBaseUrl(req) {
  const host = req.headers.host;
  if (!host || typeof host !== 'string' || !host.trim()) {
    throw new PagehaulError(HEADER_INVALID, 'Missing or empty Host header', {
      statusCode: 400,
    });
  }
  // Reject hosts with control characters or whitespace — HTTP header values
  // must not contain them, and they can break URL parsing / request smuggling.
  if (/[\r\n\t ]/.test(host)) {
    throw new PagehaulError(HEADER_INVALID, 'Malformed Host header', { statusCode: 400 });
  }
  try {
    // `new URL('http://' + host)` validates the host syntax (port numeric, no
    // illegal chars, etc.) without needing a full request URL.
    new URL(`http://${host}`);
  } catch {
    throw new PagehaulError(HEADER_INVALID, 'Malformed Host header', { statusCode: 400 });
  }
  return `http://${host}/`;
}

// ─── RATE LIMITING (sliding window, per-IP) ────────────────────────────────
// why: prevents a single client from OOMing the device with rapid scrape requests.
// PAGEHAUL_RATE_MAX knob: the 09-12 soak proved hardcoded 30 starves legitimate
// multi-client HTTP deployments (76/112 throttled). Range [1,10000]; anything
// invalid/absent falls back to 30 — a typo must never disable rate limiting.
const RATE_WINDOW = 60_000;
const RATE_MAX = (() => {
  const v = Number(process.env.PAGEHAUL_RATE_MAX);
  return Number.isInteger(v) && v >= 1 && v <= 10_000 ? v : 30;
})();
const _ipHits = new Map();
const RATE_MAP_MAX = 1000;
let _sweepCounter = 0;

function _pruneRateLimits(now) {
  for (const [key, ts] of _ipHits) {
    if (ts.every((t) => now - t >= RATE_WINDOW)) _ipHits.delete(key);
  }
  if (_ipHits.size > RATE_MAP_MAX) {
    const sorted = [..._ipHits.entries()].sort((a, b) => Math.min(...a[1]) - Math.min(...b[1]));
    for (let i = 0; i < sorted.length - RATE_MAP_MAX; i++) _ipHits.delete(sorted[i][0]);
  }
}

function checkRateLimit(ip) {
  const now = Date.now();
  const hits = (_ipHits.get(ip) || []).filter((t) => now - t < RATE_WINDOW);
  if (++_sweepCounter % 100 === 0) _pruneRateLimits(now);
  if (hits.length >= RATE_MAX) return false;
  hits.push(now);
  _ipHits.set(ip, hits);
  return true;
}

// why: consolidates identical 3-line rate-limit guard repeated in 5 handlers
function requireRateLimit(req, res, errorMessage = 'Rate limit exceeded') {
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    jsonRes(res, 429, { ok: false, error: errorMessage });
    return false;
  }
  return true;
}

// why: normalize IPv6-mapped IPv4 — ::ffff:127.0.0.1 and 127.0.0.1 must share rate limit
// why: /64 normalization prevents rate-limit bypass via 2^64 IPv6 addresses
function normalizeIp(addr) {
  if (!addr || addr === 'unknown') return 'unknown';
  addr = addr.toLowerCase(); // INC-09: ::FFFF: (uppercase) bypassed the ::ffff: check
  // IPv4-mapped IPv6 — collapse to the embedded IPv4 so ::ffff:127.0.0.1 and
  // 127.0.0.1 share a rate-limit bucket (case normalized).
  if (addr.startsWith('::ffff:')) return addr.slice(7);
  // IPv6 /64 normalization — expand `::` then truncate to /64 prefix (first 4
  // hextets) so 2^64 addresses in one /64 share a rate-limit bucket (no bypass).
  // Short addresses like ::1 and fe80::1 have < 4 hextets — preserve as-is.
  if (addr.includes(':')) {
    const parts = addr.split(':');
    if (parts.length < 4) return addr;
    return ipv6Prefix64(addr);
  }
  return addr;
}

/**
 * Return the /64 prefix (first 4 hextets) of an IPv6 address, expanding `::`.
 * Returns the input unchanged on malformed input so callers can't be fooled.
 * @param {string} addr - Lowercased IPv6 address string
 * @returns {string} First 4 hextets joined by ':'
 */
function ipv6Prefix64(addr) {
  let parts = addr.split(':');
  if (parts.includes('')) {
    const gap = parts.indexOf('');
    const left = parts.slice(0, gap).filter(Boolean);
    const right = parts.slice(gap + 1).filter(Boolean);
    const missing = 8 - left.length - right.length;
    if (missing < 0) return addr; // malformed — return as-is, never invent a prefix
    parts = [...left, ...Array(missing).fill('0'), ...right];
  }
  return parts.slice(0, 4).join(':');
}

// ─── CONCURRENCY SEMAPHORE ─────────────────────────────────────────────────
// why: factory deduplicates two structurally identical semaphores (scrape + crawl)
// acquire() returns a release function — callers must call it to free the slot.
// If acquire() times out, no release function is ever returned, preventing
// the negative-counter bug where release() was called after a failed acquire.
// Each returned release function is single-use (idempotent) — safe against
// Promise.race settling both timer and wait paths.
function createSemaphore(max, timeout, label, maxQueue = Infinity) {
  let active = 0;
  const queue = []; // waiters' resolve fns — removed on fulfill, timeout, or abort
  const _release = () => {
    active--;
    if (queue.length) {
      active++;
      queue.shift()(); // hand the permit to the next waiter
    }
  };

  const busy = (msg) =>
    Promise.reject(new PagehaulError(ERROR_CODES.CONCURRENCY_LIMIT, redactUrlsInText(msg)));

  return {
    max,
    maxQueue,
    activeCount() {
      return active;
    },
    queueLength() {
      return queue.length;
    },
    acquire(signal) {
      if (signal?.aborted) return busy(`${label} — aborted`);
      // short-name error code for aborts — distinct from CONCURRENCY_LIMIT so a
      // cancelled acquire is never confused with a full-semaphore rejection.
      // ponytail: atomicity — Node's event loop guarantees synchronous check+increment
      // within a single turn. No TOCTOU race between `active < max` and `active++`.
      if (active < max) {
        active++;
        let released = false;
        const releaseSlot = () => {
          if (!released) {
            released = true;
            _release();
          }
        };
        return Promise.resolve(releaseSlot);
      }
      // Semaphore full — fast-fail when the capped wait queue is already full.
      if (queue.length >= maxQueue) {
        return busy(`${label} — wait queue full`);
      }
      let resolve, reject;
      let settled = false;
      const wait = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
        queue.push(resolve);
      });
      let timerId;
      const timer = new Promise((_, rej) => {
        timerId = setTimeout(() => {
          const idx = queue.indexOf(resolve);
          if (idx !== -1) queue.splice(idx, 1); // waiter leaves the queue
          settled = true;
          rej(
            new PagehaulError(
              ERROR_CODES.CONCURRENCY_LIMIT,
              `${label} — too many concurrent operations`,
            ),
          );
        }, timeout);
      });
      let abortListener;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const idx = queue.indexOf(resolve);
        if (idx !== -1) queue.splice(idx, 1); // waiter leaves the queue
        clearTimeout(timerId);
        reject(new PagehaulError(ERROR_CODES.ABORTED, `${label} — aborted`));
      };
      if (signal) {
        if (signal.aborted) onAbort();
        else {
          signal.addEventListener('abort', onAbort, { once: true });
          abortListener = onAbort;
        }
      }
      return Promise.race([wait, timer])
        .then(() => {
          if (settled) return; // aborted/timer already rejected — no release handed out
          clearTimeout(timerId);
          if (abortListener) signal.removeEventListener('abort', abortListener);
          settled = true;
          let released = false;
          return () => {
            if (!released) {
              released = true;
              _release();
            }
          };
        })
        .catch((err) => {
          if (abortListener) signal.removeEventListener('abort', abortListener);
          throw err;
        });
    },
    // ponytail: backward compat for tests that call release() directly
    release() {
      _release();
    },
  };
}

// Shared scrape concurrency cap (max 2). One instance so the HTTP scrape/extract
// endpoints and the MCP scrape tool draw from the same pool — 2+2 cannot become 4.
// Imported by serve-handler-helpers.mjs and mcp-tool-handlers.mjs.
export const scrapeSemaphore = createSemaphore(
  2,
  30000,
  'semaphore timeout — too many concurrent scrapes',
  8,
);

/**
 * Resolve tenant ID from request for multi-tenant domain intelligence.
 * Defaults to 'default' for backward compatibility (single-tenant behavior).
 * Tenant is derived ONLY from verified authentication context (API key)
 * or IP-based fallback — no unauthenticated header overrides to prevent IDOR.
 * @param {object} req - HTTP request object
 * @returns {string} tenantId
 */
function resolveTenantId(req) {
  // If auth is required, derive tenant from API key (SHA-256 prefix for isolation)
  // why: non-string/duplicate authorization header must not throw — treat as absent.
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  if (auth.startsWith('Bearer ')) {
    const key = auth.slice(7);
    // why: truncated SHA-256 instead of a 32-bit shift hash — the old hash
    // collided easily and its low bits leaked key structure. Deterministic per
    // key, not reversible to the key; never returns/stores the raw key.
    const digest = createHash('sha256').update(key).digest();
    return `key-${digest.subarray(0, 8).toString('hex')}`;
  }
  // Fallback: IP-based tenant (loopback gets 'default')
  const ip = req.socket?.remoteAddress || 'unknown';
  // why: normalizeIp collapses the IPv4-mapped form (any case) and /64-normalizes
  // IPv6, so the loopback check catches the mapped/uppercase spellings the old
  // inline list missed; other loopback spellings (hex-tail, translated,
  // uncompressed ::1) get a per-IP tenant — never a false 'default'.
  const normalizedIp = normalizeIp(ip);
  if (normalizedIp === '127.0.0.1' || normalizedIp === '::1' || normalizedIp === 'localhost') {
    return 'default';
  }
  return `ip-${ip.replace(/[^a-z0-9.-]/gi, '_')}`;
}

// ─── EXPORTS ───────────────────────────────────────────────────────────────

export {
  checkAuth,
  _isNonLoopback,
  jsonRes,
  jsonError,
  addCors,
  parseQuery,
  checkRateLimit,
  requireRateLimit,
  RATE_MAX,
  normalizeIp,
  createSemaphore,
  resolveTenantId,
};

// test-only: allows toggling auth requirement without starting a real server
export function _setAuthRequired(v) {
  _authRequired = v;
}
