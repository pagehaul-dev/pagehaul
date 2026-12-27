// SPDX-License-Identifier: MIT
// ─── COOKIE JAR + REQUEST THROTTLING (Tier 1 only) ───────────────────────────────
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

// SEC-AUDIT: cookie jar toggle — PAGEHAUL_COOKIE_JAR_ENABLE=0 disables entirely.
// Default: enabled (preserves existing behavior). Disable for multi-user server isolation.
export const COOKIE_JAR_ENABLED = process.env.PAGEHAUL_COOKIE_JAR_ENABLE !== '0';
export const _cookieJar = new Map(); // Map<domain, {cookies: string, expires: number}>
const _lastRequestTime = new Map(); // Map<domain, number> (Date.now() timestamps)
const COOKIE_TTL_MS = 30 * 60 * 1000; // 30 minutes — matches __cf_bm TTL
export const DOMAIN_MAP_MAX = 5000; // matches crawl dedup ceiling
const THROTTLE_MIN_MS = 200;
const THROTTLE_MAX_MS = 800;

// charCodeAt-based control-char check so no /[\x00-\x1f\x7f]/ literal is needed
// (ESLint no-control-regex is an error in this repo).
function hasControlChar(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return true;
  }
  return false;
}

/**
 * Parse one Set-Cookie header into a name=value pair.
 * Blocks control characters (incl. CR/LF) header injection and rejects a `Domain`
 * attribute that doesn't exactly match the request host — mismatched or superdomain
 * domains are dropped, never keyed under another host. Path/HttpOnly/Secure/SameSite
 * attributes are ignored.
 * @param {string} header - raw Set-Cookie header value
 * @param {string} requestDomain - host the cookie was received from (already normalized)
 * @returns {{name: string, value: string}|null} null when the header must be rejected
 */
function _parseSetCookie(header, requestDomain) {
  if (typeof header !== 'string' || hasControlChar(header)) return null;
  const parts = header.split(';');
  const pair = parts[0].trim();
  if (!pair) return null;
  const eq = pair.indexOf('=');
  if (eq <= 0) return null; // need a non-empty name
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (
    !name ||
    hasControlChar(name) ||
    hasControlChar(value) ||
    name.includes(';') ||
    value.includes(';')
  ) {
    return null;
  }
  // Only accept a Domain attribute that exactly matches (case-insensitive) the
  // request host; a mismatched or superdomain domain is rejected to keep cookies
  // keyed by the host they came from (no cross-origin keying).
  let cookieDomain = null;
  for (let i = 1; i < parts.length; i++) {
    const m = /^domain=(.+)$/i.exec(parts[i].trim());
    if (m) {
      let val = m[1].trim();
      if (hasControlChar(val)) return null;
      // strip at most one leading dot — `Domain=..example.com` becomes `.example.com`
      val = val.replace(/^\./, '');
      if (!val) return null; // `Domain=.` or `Domain=..` → empty after one strip
      cookieDomain = val.toLowerCase();
    }
  }
  if (cookieDomain !== null && cookieDomain !== requestDomain) {
    return null;
  }
  return { name, value };
}

/**
 * Parse Set-Cookie headers and store cookies per domain.
 * Expired entries are dropped lazily by getCookies on read, not swept on write.
 * Enforces DOMAIN_MAP_MAX cap (evicts oldest).
 * @param {string} domain
 * @param {string[]|null} setCookieHeaders - Array of raw Set-Cookie header values, or null
 */
export function setCookies(domain, setCookieHeaders, jar) {
  if (!COOKIE_JAR_ENABLED) return; // SEC-AUDIT: cookie jar disabled per PAGEHAUL_COOKIE_JAR_ENABLE=0
  const key = typeof domain === 'string' ? domain.trim().toLowerCase() : '';
  if (!key) return; // fail closed on missing/empty domain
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
  const pairs = setCookieHeaders
    .filter((h) => typeof h === 'string') // skip non-string header values cleanly
    .map((h) => _parseSetCookie(h, key))
    .filter(Boolean)
    .map(({ name, value }) => `${name}=${value}`);
  if (pairs.length) {
    target.set(key, { cookies: pairs.join('; '), expires: now + COOKIE_TTL_MS });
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
  const key = typeof domain === 'string' ? domain.trim().toLowerCase() : '';
  if (!key) return null;
  const source = jar || _cookieJar;
  const entry = source.get(key);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    source.delete(key);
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
