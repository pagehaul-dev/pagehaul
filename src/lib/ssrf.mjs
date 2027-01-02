// SPDX-License-Identifier: MIT
// ─── SSRF PROTECTION ──────────────────────────────────────────────────────────
// Validates URLs against private/internal IP ranges to prevent server-side
// request forgery. Runs at input AND after redirects in all tiers.
//
// Defense-in-depth: net.BlockList (Node.js built-in) + dns.lookup() with
// IPv4-mapped IPv6 blocking (::ffff:0.0.0.0/96) + 5s DNS result cache.
// Fail-closed: ENOTFOUND returns false.

import { promises as dns } from 'node:dns';
import * as net from 'node:net';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  PagehaulError,
  PATH_TRAVERSAL,
  HEADER_INVALID,
  SSRF_BLOCKED,
  DNS_LOOKUP_FAILED,
} from './errors.mjs';

// SSRF bypass warning — loud and visible
if (process.env.PAGEHAUL_SSRF_BYPASS === '1') {
  console.error(
    '[SECURITY WARNING] SSRF validation is DISABLED via PAGEHAUL_SSRF_BYPASS. This is insecure and should never be used in production.',
  );
}
// why: fires at module load time — every process that imports ssrf.mjs gets this warning.
// Only `=== '1'` (strict) triggers the bypass — `=true` or `=1` (number) do NOT.
// This is intentional: bypass requires explicit, deliberate operator action.

// ─── BLOCKED IP RANGES (built at module load via net.BlockList) ──────────────
// Covers all RFC 1918, RFC 5735, RFC 5737, RFC 6598, RFC 6890, CGNAT,
// multicast, reserved, documentation, benchmarking, loopback, link-local,
// ULA, and IPv4-mapped IPv6 equivalents.
//
// why: Two separate BlockLists because net.BlockList.check() with an IPv6
// subnet covering ::ffff:0.0.0.0/96 incorrectly blocks ALL IPv4
// SocketAddresses. Workaround: check IPv4-mapped IPv6 by extracting the
// embedded IPv4 and checking against the IPv4 list.
const BLOCK_LIST_V4 = new net.BlockList();
const BLOCK_LIST_V6 = new net.BlockList();

// IPv4 ranges
for (const [ip, prefix] of [
  ['0.0.0.0', 8], // "This" network (RFC 1122)
  ['10.0.0.0', 8], // Private (RFC 1918)
  ['100.64.0.0', 10], // CGNAT (RFC 6598)
  ['127.0.0.0', 8], // Loopback (RFC 1122)
  ['169.254.0.0', 16], // Link-local (RFC 3927)
  ['172.16.0.0', 12], // Private (RFC 1918)
  ['192.0.0.0', 24], // IETF Protocol (RFC 6890)
  ['192.0.2.0', 24], // TEST-NET-1 (RFC 5737)
  ['192.88.99.0', 24], // 6to4 relay (RFC 3068)
  ['192.168.0.0', 16], // Private (RFC 1918)
  ['198.18.0.0', 15], // Benchmarking (RFC 2544)
  ['198.51.100.0', 24], // TEST-NET-2 (RFC 5737)
  ['203.0.113.0', 24], // TEST-NET-3 (RFC 5737)
  ['224.0.0.0', 4], // Multicast (RFC 5771)
  ['240.0.0.0', 4], // Reserved (RFC 1112)
]) {
  BLOCK_LIST_V4.addSubnet(ip, prefix, 'ipv4');
}

// IPv6 ranges (::/96 included below; ::ffff:0.0.0.0/96 NOT here — handled manually in isBlocked)
for (const [ip, prefix] of [
  ['::1', 128], // Loopback
  ['::', 128], // Unspecified
  ['fc00::', 7], // ULA (RFC 4193, fc00::/7 = fc00::/8 + fd00::/8)
  ['fe80::', 10], // Link-local (RFC 4291)
  ['fec0::', 10], // Deprecated site-local
  ['::', 96], // IPv4-compatible IPv6 (RFC 4291 §3) — ::/96 blocks embedded IPv4 targets
  ['2001::', 32], // Teredo tunneling (RFC 4380) — embeds private IPv4
  ['2002::', 16], // 6to4 tunneling (RFC 3056) — embeds private IPv4
  ['64:ff9b::', 96], // NAT64 well-known prefix (RFC 6052) — embeds IPv4 in low 32 bits
  ['64:ff9b:1::', 48], // NAT64 local-use prefix (RFC 8215) — embeds IPv4 in low 32 bits
  ['ff00::', 8], // IPv6 multicast (RFC 4291) — never a legitimate external target
  ['100::', 64], // IANA reserved / discarded prefix block — never routable externally
  ['2001:db8::', 32], // RFC 3849 documentation prefix — never a routable external target
]) {
  BLOCK_LIST_V6.addSubnet(ip, prefix, 'ipv6');
}

/**
 * Expand a possibly-compressed IPv6 address to full 8-group lowercase hex form.
 * Handles the IPv4-mapped dotted-quad tail (`::ffff:a.b.c.d`) by converting it
 * to two hex groups. Returns null on any parse failure so the caller can fail
 * CLOSED — an address we cannot parse is an address we cannot vouch for.
 * @param {string} ip - IPv6 address string (any spelling, case, or compression)
 * @returns {string|null} Full `0000:0000:...` form, or null if unparseable
 */
function expandIPv6(ip) {
  try {
    ip = String(ip).toLowerCase();
    let v4Tail = null;
    const m = ip.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (m) {
      v4Tail = m[1];
      // why: reject leading zeros in dotted-quad octets (0177.0.0.1, 0012.0.0.1) —
      // ambiguous with octal/inet_aton parsing, and a crafted spelling that the
      // block list's canonical parser would read differently. Fail closed.
      if (v4Tail.split('.').some((o) => o.length > 1 && o[0] === '0')) return null;
      // why: the dotted quad must be preceded by ':' — a trailing bare IPv4
      // ("1.2.3.4") is not an IPv6 address and must fail closed, not be sliced
      // into a mangled group list.
      if (ip[ip.length - v4Tail.length - 1] !== ':') return null;
      ip = ip.slice(0, ip.length - v4Tail.length - 1);
      const qs = v4Tail.split('.').map(Number);
      if (qs.some((q) => Number.isNaN(q) || q < 0 || q > 255)) return null;
      const hi = (qs[0] << 8) | qs[1];
      const lo = (qs[2] << 8) | qs[3];
      ip = ip + ':' + hi.toString(16) + ':' + lo.toString(16);
    }
    // why: a second '::' gap is malformed IPv6; the old code silently collapsed
    // it into a plausible address, letting `1::2::3` vouch for itself.
    if (ip.split('::').length > 2) return null;
    // why: three consecutive colons (`:::`) and a leading/trailing SINGLE colon
    // (`:1:…`, `…:1`) are malformed — a single leading/trailing colon is not the
    // `::` compression, so accepting it would re-interpret the address wrongly.
    if (ip.includes(':::')) return null;
    if (ip.startsWith(':') && !ip.startsWith('::')) return null;
    if (ip.endsWith(':') && !ip.endsWith('::')) return null;
    const parts = ip.split(':');
    const validHex = (g) => /^[0-9a-f]{1,4}$/.test(g);
    if (!parts.includes('')) {
      // Uncompressed form — must have exactly 8 groups, all valid hex.
      if (parts.length !== 8 || parts.some((g) => !validHex(g))) return null;
      return parts.map((g) => g.padStart(4, '0')).join(':');
    }
    const gap = parts.indexOf('');
    const left = parts.slice(0, gap).filter(Boolean);
    const right = parts.slice(gap + 1).filter(Boolean);
    if (left.some((g) => !validHex(g)) || right.some((g) => !validHex(g))) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    return [...left, ...Array(missing).fill('0000'), ...right]
      .map((g) => g.padStart(4, '0'))
      .join(':');
  } catch {
    return null;
  }
}

/**
 * True when `ip` is an IPv4-mapped IPv6 address (`::ffff:/96`) in ANY spelling,
 * case, or compression (`::ffff:a.b.c.d`, `::FFFF:7f00:1`, `0:0:0:0:0:ffff:a.b.c.d`).
 * @param {string} ip - IPv6 address string
 * @returns {boolean}
 */
function isIPv4Mapped(ip) {
  const expanded = expandIPv6(ip);
  return expanded !== null && expanded.startsWith('0000:0000:0000:0000:0000:ffff');
}

/**
 * True when `ip` is an RFC 2765 IPv4-translated IPv6 address
 * (prefix 0:0:0:0:ffff:0::/96, expanded 0000:0000:0000:0000:ffff:0000:xxxx:yyyy).
 * why: this is a DIFFERENT prefix from IPv4-mapped (::ffff:0:0/96) and net.BlockList
 * covers neither — an unhandled translated address embeds a private IPv4 in its
 * last 32 bits and would otherwise pass as a public IPv6.
 * @param {string} ip - IPv6 address string
 * @returns {boolean}
 */
function isIPv4Translated(ip) {
  const expanded = expandIPv6(ip);
  return expanded !== null && expanded.startsWith('0000:0000:0000:0000:ffff:0000');
}

/**
 * Extract the embedded IPv4 dotted-quad from an IPv4-mapped IPv6 address.
 * @param {string} ip - IPv6 address string (must be ::ffff:/96 mapped)
 * @returns {string|null} Dotted quad, or null if unparseable
 */
function embeddedV4FromIPv6(ip) {
  const expanded = expandIPv6(ip);
  if (!expanded) return null;
  const groups = expanded.split(':');
  const hi = parseInt(groups[6], 16);
  const lo = parseInt(groups[7], 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

/**
 * Check if an IP address is blocked (private/internal/reserved).
 * Handles IPv4, IPv6, and IPv4-mapped IPv6 (::ffff:x.x.x.x) correctly.
 * @param {string} ip - IP address string
 * @param {number} family - 4 or 6 (from dns.lookup result)
 * @returns {boolean} True if blocked
 */
export function isBlocked(ip, family) {
  // why: RFC 4007 zone IDs (%eth0) are scope suffixes, not part of the address —
  // strip before parsing so a scoped address cannot bypass the block list.
  const bare = typeof ip === 'string' && ip.includes('%') ? ip.split('%')[0] : ip;
  // why: a non-string (null/undefined/number) is not an address we can vouch for —
  // fail closed instead of relying on a downstream throw or a String() coercion.
  if (typeof bare !== 'string') return true;
  // IPv4-mapped IPv6: extract embedded IPv4 and check against IPv4 list.
  // why: net.BlockList with ::ffff:0.0.0.0/96 incorrectly blocks ALL IPv4
  // SocketAddresses, so we extract the embedded address and check explicitly.
  // isIPv4Mapped normalizes case + compression before matching — the old
  // `startsWith('::ffff:')` missed uppercase (`::FFFF:`) and uncompressed
  // (`0:0:0:0:0:ffff:`) spellings, both of which bypassed the check (INC-02).
  if (family === 6) {
    // IPv4-translated (RFC 2765, 0:0:0:0:ffff:0::/96) — handled explicitly because
    // it shares no prefix with IPv4-mapped and net.BlockList has no rule for it.
    if (isIPv4Translated(bare)) {
      const embeddedV4 = embeddedV4FromIPv6(bare);
      if (!embeddedV4) return true;
      return BLOCK_LIST_V4.check(new net.SocketAddress({ address: embeddedV4, family: 'ipv4' }));
    }
    if (bare.toLowerCase().startsWith('::ffff:')) {
      // ::ffff:/96 mapped — validate it's a real mapped address; any malformed tail
      // fails CLOSED (an address we cannot parse is an address we cannot vouch for).
      if (!isIPv4Mapped(bare)) return true;
      const embeddedV4 = embeddedV4FromIPv6(bare);
      if (!embeddedV4) return true;
      return BLOCK_LIST_V4.check(new net.SocketAddress({ address: embeddedV4, family: 'ipv4' }));
    }
    if (isIPv4Mapped(bare)) {
      // Other mapped spellings (uncompressed 0:0:0:0:0:ffff:..., uppercase ::FFFF:…).
      const embeddedV4 = embeddedV4FromIPv6(bare);
      if (!embeddedV4) return true;
      return BLOCK_LIST_V4.check(new net.SocketAddress({ address: embeddedV4, family: 'ipv4' }));
    }
  }
  if (family === 4) {
    try {
      return BLOCK_LIST_V4.check(new net.SocketAddress({ address: bare, family: 'ipv4' }));
    } catch {
      // why: net.BlockList throws ERR_INVALID_ADDRESS on malformed IPv4 (zone IDs,
      // port suffixes, whitespace) — fail closed instead of propagating a throw.
      return true;
    }
  }
  try {
    return BLOCK_LIST_V6.check(new net.SocketAddress({ address: bare, family: 'ipv6' }));
  } catch {
    // why: net.BlockList throws ERR_INVALID_ADDRESS on malformed input (whitespace,
    // excess groups) — fail closed instead of propagating a throw that callers may
    // not wrap. An address we cannot parse is one we cannot vouch for.
    return true;
  }
}

// ─── DNS RESULT CACHE ────────────────────────────────────────────────────────
// Reduces redundant lookups in crawl mode (50+ same-domain links).
// 5s TTL shrinks TOCTOU window from indefinite to 5 seconds.
// LRU eviction at 100 entries (matches pagehaul's disk cache pattern).

const DNS_CACHE = new Map();
const DNS_CACHE_TTL = 5_000; // ponytail: 5s TOCTOU window — 30s was too wide for SSRF mitigation
const DNS_CACHE_MAX = 100;
const DNS_FAIL_TTL = 500; // SEC-061: 500ms — failed lookups should resolve fast, shortest practical cache
// SEC-AUDIT: per-hostname in-flight dedup (MED-1) — prevents TOCTOU race on concurrent lookups
const _dnsInflight = new Map();

/**
 * Get cached DNS result for a hostname.
 * @param {string} hostname
 * @returns {string[]|undefined} Cached addresses, or undefined on miss/expiry
 */
function dnsCacheGet(hostname) {
  const entry = DNS_CACHE.get(hostname);
  if (!entry) return undefined;
  if (Date.now() - entry.timestamp > (entry.failed ? DNS_FAIL_TTL : DNS_CACHE_TTL)) {
    DNS_CACHE.delete(hostname);
    return undefined;
  }
  // LRU: move to end (most recently used)
  DNS_CACHE.delete(hostname);
  DNS_CACHE.set(hostname, entry);
  return entry.addresses;
}

/**
 * Two-pass DNS cache eviction:
 * 1. Evict EXPIRED records first (both live and failed) — re-resolution is what dnsCacheGet would do anyway
 * 2. Evict oldest LIVE record (addresses.length > 0) — never a fresh blocked/failed record (GAP-9)
 * 3. If every record is fresh blocked/failed, evict nothing — the rebinding guard wins over the cap
 * @returns {boolean} True if an entry was evicted
 */
function _evictDnsEntry() {
  const now = Date.now();
  // Pass 1: evict expired records (both live and failed)
  for (const [key, val] of DNS_CACHE) {
    const ttl = val.failed ? DNS_FAIL_TTL : DNS_CACHE_TTL;
    if (now - val.timestamp > ttl) {
      DNS_CACHE.delete(key);
      return true;
    }
  }
  // Pass 2: evict oldest LIVE record (never a blocked/failed one — GAP-9)
  for (const [key, val] of DNS_CACHE) {
    if (val.addresses.length > 0) {
      DNS_CACHE.delete(key);
      return true;
    }
  }
  // Every record is fresh blocked/failed — evict nothing; GAP-9 wins over the cap
  return false;
}

/**
 * Cache DNS result for a hostname.
 * @param {string} hostname
 * @param {string[]} addresses - Resolved addresses (empty = failure)
 */
function dnsCacheSet(hostname, addresses) {
  if (DNS_CACHE.has(hostname)) DNS_CACHE.delete(hostname);
  // SEC-AUDIT: evict on EVERY insert at the cap, so a blocked-heavy workload cannot grow the map
  // The GAP-9 guard holds in BOTH passes — a fresh blocked/failed record is never evicted.
  // Trade-off: when EVERY record is fresh-blocked, nothing is evictable and the map temporarily
  // exceeds DNS_CACHE_MAX — the rebinding guard wins over the cap.
  if (DNS_CACHE.size >= DNS_CACHE_MAX) _evictDnsEntry();
  DNS_CACHE.set(hostname, { addresses, timestamp: Date.now(), failed: addresses.length === 0 });
}

// ─── DNS RESOLUTION + VALIDATION ─────────────────────────────────────────────

/**
 * Resolve DNS and validate all addresses against the block list.
 * Uses DNS cache to deduplicate lookups and reduce TOCTOU window.
 * Fail-closed: DNS errors return null (blocked).
 * @param {string} hostname
 * @returns {Promise<string[]|null>} Array of safe addresses, or null if blocked
 */
async function resolveAndCheck(hostname) {
  // SEC-AUDIT: per-hostname in-flight dedup (MED-1) — serializes concurrent lookups
  const existing = _dnsInflight.get(hostname);
  if (existing) return existing;
  const promise = _resolveAndCheckInner(hostname);
  _dnsInflight.set(hostname, promise);
  // ponytail: safety TTL — if promise never settles (hung DNS), entry leaks forever
  const safetyTimer = setTimeout(() => _dnsInflight.delete(hostname), 30_000);
  try {
    return await promise;
  } finally {
    clearTimeout(safetyTimer);
    _dnsInflight.delete(hostname);
  }
}

async function _resolveAndCheckInner(hostname) {
  const cached = dnsCacheGet(hostname);
  if (cached !== undefined) return cached.length > 0 ? cached : null;

  // why: strip brackets from IPv6 hostnames — new URL('http://[2001:db8::1]/')
  // returns hostname '[2001:db8::1]' with brackets, which breaks dns.lookup().
  const lookupHost =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

  // SEC: DNS-over-HTTPS opt-in — when enabled, resolve via DoH instead of system DNS.
  // DoH prevents DNS leaks when using proxies. All addresses still pass through isBlocked().
  const { isDoHEnabled, resolveViaDoH } = await import('./doh.mjs');
  if (isDoHEnabled()) {
    const dohAddrs = await resolveViaDoH(lookupHost);
    if (!dohAddrs || dohAddrs.length === 0) {
      dnsCacheSet(hostname, []);
      return null;
    }
    // DoH returns string IPs — check against block list, family-aware: A → 4,
    // AAAA → 6 (INC-03). net.isIP returns 4, 6, or 0 (not an IP).
    for (const addr of dohAddrs) {
      const family = net.isIP(addr);
      if (!family || isBlocked(addr, family)) {
        dnsCacheSet(hostname, []);
        return null;
      }
    }
    dnsCacheSet(hostname, dohAddrs);
    return dohAddrs;
  }

  let results;
  // why: single retry with 500ms backoff — handles transient DNS resolver overload
  // (e.g. 92 parallel test workers hammering the system resolver, or production
  // under concurrent crawl requests). Total worst case: 10.5s (2×5s + 500ms).
  const DNS_TIMEOUT = 5000;
  const DNS_RETRY_DELAY = 500;
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer;
    try {
      results = await Promise.race([
        dns.lookup(lookupHost, { all: true, verbatim: true }),
        new Promise(
          (_, reject) =>
            (timer = setTimeout(() => reject(new Error('DNS lookup timeout')), DNS_TIMEOUT)),
        ),
      ]);
      break; // success — exit retry loop
    } catch (err) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, DNS_RETRY_DELAY));
        continue; // retry once
      }
      // SEC: distinguish DNS failure from blocked — callers surface DNS_LOOKUP_FAILED
      // instead of misleading "SSRF blocked" when the domain simply doesn't exist.
      throw new PagehaulError(
        DNS_LOOKUP_FAILED,
        `DNS lookup failed for ${hostname}: ${err.code || err.message}`,
      );
    } finally {
      clearTimeout(timer); // never leave the 5s race timer armed across retries/exits
    }
  }

  if (!results || results.length === 0) {
    dnsCacheSet(hostname, []);
    return null;
  }

  for (const { address, family } of results) {
    if (isBlocked(address, family)) {
      dnsCacheSet(hostname, []);
      return null;
    }
  }

  const addresses = results.map((r) => r.address);
  dnsCacheSet(hostname, addresses);
  return addresses;
}

// ─── URL VALIDATION (public API) ─────────────────────────────────────────────

/**
 * Validate a URL against SSRF attacks.
 * Layers: protocol check → hostname fast-path → DNS resolve → BlockList check.
 * Fail-closed: any error returns false.
 * @param {string} url - The URL to validate
 * @param {Object} [opts] - Options
 * @param {boolean} [opts.checkProtocol=true] - Whether to enforce http/https protocol
 * @returns {Promise<boolean>} True if safe to fetch, false if blocked
 */
export async function validateUrl(url, { checkProtocol = true } = {}) {
  // SEC-AUDIT: test-only bypass — set PAGEHAUL_SSRF_BYPASS=1 to skip validation.
  // Used by integration tests where mock.module() is unavailable (Node <22.x).
  // NEVER set this in production — it disables ALL SSRF protection.
  // Why OUTSIDE try/catch: the throw for blocked envs must not be caught by
  // the fail-closed catch below (which returns false, swallowing the error).
  if (process.env.PAGEHAUL_SSRF_BYPASS === '1') {
    // SEC: explicit blocklist — bypass blocked in production and custom envs.
    // Unset NODE_ENV allowed for local dev (matches original behavior).
    const env = process.env.NODE_ENV;
    if (env === 'production' || (env && env !== 'development' && env !== 'test')) {
      throw new Error(
        `pagehaul: SSRF bypass is not allowed in "${env}" environment. Remove PAGEHAUL_SSRF_BYPASS or set NODE_ENV=development`,
      );
    }
    console.error(
      `⚠️  SSRF validation bypassed (${env || 'no NODE_ENV'}) — this is a security risk`,
    );
    return true;
  }

  try {
    // SEC: propagate DNS_LOOKUP_FAILED — callers need to distinguish DNS failure from SSRF block.
    // NUL byte SSRF bypass defense (Node <24.17.0 truncates hostname at \0)
    if (url.includes('\0') || url.includes('%00')) return false;

    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      // Malformed URL — return false (blocked), don't throw.
      // Callers expect boolean; throwing breaks the contract.
      return false;
    }

    // Protocol enforcement
    if (checkProtocol && !['http:', 'https:'].includes(parsed.protocol)) return false;

    const hostname = parsed.hostname;

    // Hostless URIs (data:, blob:, about:, file:, javascript:) have no resolvable host.
    // Fail-closed: throw DNS_LOOKUP_FAILED so callers treat them as blocked on every
    // Node version — dns.lookup('') throws ERR_INVALID_ARG_VALUE on Node 25.x but may
    // resolve or return empty on Node 24.x, so don't depend on version-specific DNS behavior.
    if (!hostname) {
      throw new PagehaulError(
        DNS_LOOKUP_FAILED,
        `DNS lookup failed for (hostless): ${redactUrl(url)}`,
      );
    }

    // why: localhost is always unsafe — check before DNS to avoid lookup overhead
    if (/^(localhost|0)$/i.test(hostname)) return false;

    // Resolve + validate all addresses
    const result = await resolveAndCheck(hostname);
    return result !== null;
  } catch (err) {
    // SEC: propagate DNS_LOOKUP_FAILED — callers surface as distinct error, not generic SSRF block.
    if (err?.code === 'DNS_LOOKUP_FAILED') throw err;
    // Propagate INVALID_URL for malformed URLs
    if (err?.code === 'INVALID_URL') throw err;
    return false; // fail-closed
  }
}

/**
 * Validate AND pin: resolve ONCE via resolveAndCheck (reuses DNS_CACHE +
 * in-flight dedup), run addresses through isBlocked(), return the first
 * validated address for IP pinning. Closes DNS-rebinding TOCTOU on the
 * undici path — the fetcher re-resolves independently; pinning forces
 * the validated IP.
 *
 * BYPASS: mirrors validateUrl's PAGEHAUL_SSRF_BYPASS short-circuit FIRST
 * — resolveAndCheck blocks 127.0.0.1 regardless, so without the mirror
 * every mock-based test (bypass=1, NODE_ENV unset) dies SSRF_BLOCKED.
 * Env check is OUTSIDE try/catch (ssrf.mjs gotcha: inside a try/catch
 * the production-env throw is swallowed by the fail-closed catch).
 * @param {string} url
 * @returns {Promise<{ok: boolean, ip?: string, family?: 4|6, reason?: string}>}
 */
export async function resolveAndPin(url) {
  if (process.env.PAGEHAUL_SSRF_BYPASS === '1') {
    const env = process.env.NODE_ENV;
    if (env === 'production' || (env && env !== 'development' && env !== 'test')) {
      throw new Error(
        `pagehaul: SSRF bypass is not allowed in "${env}" environment. Remove PAGEHAUL_SSRF_BYPASS or set NODE_ENV=development`,
      );
    }
    return { ok: true, pin: null }; // no pin → default dispatcher
  }

  try {
    if (url.includes('\0') || url.includes('%00')) return { ok: false, reason: 'NUL byte in URL' };
    const parsed = new URL(url);
    const hostname = parsed.hostname;
    // Hostless schemes (data:, file:, about:, javascript:) and bare `http://`
    // have no resolvable host. Fail-closed here so the version-dependent
    // dns.lookup('') behaviour (Node DEP0118) can never surface as
    // DNS_LOOKUP_FAILED or a misleading allow. Mirrors validateUrl's protocol
    // + !hostname guards; fetch-light.mjs turns !pin.ok into SSRF_BLOCKED.
    if (!['http:', 'https:'].includes(parsed.protocol))
      return { ok: false, reason: 'blocked protocol' };
    if (!hostname) return { ok: false, reason: 'hostless URL' };
    if (/^(localhost|0)$/i.test(hostname)) return { ok: false, reason: 'localhost' };
    const addrs = await resolveAndCheck(hostname);
    if (!addrs || addrs.length === 0) return { ok: false, reason: 'blocked or DNS failure' };
    const ip = addrs[0];
    return { ok: true, ip, family: net.isIP(ip) || 4 };
  } catch (err) {
    if (err?.code === 'DNS_LOOKUP_FAILED') throw err;
    return { ok: false, reason: redactUrlsInText(err?.message) || 'validation failed' };
  }
}

/**
 * Validate URL against SSRF rules. Throws PagehaulError on block.
 * @param {string} url - URL to validate (must be string)
 * @returns {Promise<void>} Resolves if safe, throws SSRF_BLOCKED if blocked
 * @throws {PagehaulError} SSRF_BLOCKED if URL fails validation
 */
export async function assertUrlSafe(url) {
  if (typeof url !== 'string') {
    throw new PagehaulError(SSRF_BLOCKED, 'URL must be a string');
  }
  try {
    if (!(await validateUrl(url))) {
      throw new PagehaulError(SSRF_BLOCKED, ssrfBlockedError(url));
    }
  } catch (err) {
    // Propagate DNS_LOOKUP_FAILED instead of converting to generic SSRF_BLOCKED
    if (err?.code === 'DNS_LOOKUP_FAILED') throw err;
    throw new PagehaulError(SSRF_BLOCKED, ssrfBlockedError(url));
  }
}

/**
 * SSRF-validate a proxy URL before any proxy-based network fetch.
 *
 * Mirrors assertUrlSafe but uses checkProtocol: false because pagehaul accepts
 * socks4:///socks5:// proxy URLs (proxy.mjs:28); internal hosts are still blocked
 * via DNS + isBlocked(). A DNS failure on the proxy host = blocked proxy, fail closed.
 *
 * why the falsy early return: without it, validateUrl(undefined) throws
 * `undefined.includes` and every non-proxy fetch becomes SSRF_BLOCKED. Non-proxy
 * fetches are intentionally untouched — this helper is a no-op when no proxy is configured.
 *
 * @param {string} proxyUrl - Proxy URL to validate
 * @returns {Promise<void>} Resolves if safe; throws PagehaulError(SSRF_BLOCKED, ...) if blocked
 * @throws {PagehaulError} SSRF_BLOCKED for blocked/unresolvable proxies, message redacted via redactUrl
 */
export async function assertProxyUrlSafe(proxyUrl) {
  if (!proxyUrl) return; // no proxy configured → nothing to validate
  if (typeof proxyUrl !== 'string') {
    throw new PagehaulError(SSRF_BLOCKED, 'Proxy must be a string');
  }
  try {
    if (!(await validateUrl(proxyUrl, { checkProtocol: false }))) {
      throw new PagehaulError(SSRF_BLOCKED, ssrfBlockedError(proxyUrl));
    }
  } catch (err) {
    // DNS failure on the proxy host = blocked proxy, fail closed
    if (err?.code === DNS_LOOKUP_FAILED)
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked proxy: DNS failed — ${redactUrl(proxyUrl)}`,
        { cause: err },
      );
    throw err;
  }
}

/**
 * Validate a URL after redirect (no protocol enforcement).
 *
 * Throws `PagehaulError(DNS_LOOKUP_FAILED)` when the host cannot be resolved, exactly
 * like `validateUrl`. That is deliberate and fail-closed: an unresolvable host means the
 * target IP cannot be verified, so the request is refused rather than allowed.
 * Callers MUST wrap in try/catch and treat a throw as blocked — both call sites
 * (fetch.mjs, post-redirect and post-connect checks) do.
 *
 * why no special case for empty hostnames: a `data:`/`blob:` URI has no host, so it
 * reaches `resolveAndCheck('')` and throws DNS_LOOKUP_FAILED. That is the correct
 * outcome here. The JSDoc once described this function as serving a "browser route
 * interceptor" that "needs to pass data:, blob:" — that consumer no longer exists
 * (SECURITY.md:91: all browser-tier SSRF checks migrated to `validateUrl` with
 * checkProtocol: true). `validateFinalUrl` now has exactly two callers, both on
 * http(s) redirect targets. Do NOT add a bypass for schemeless URIs to satisfy the
 * old contract — it would fail OPEN on the one input that has no verifiable target.
 *
 * @param {string} url - The redirected URL
 * @returns {Promise<boolean>} True if safe, false if blocked
 * @throws {PagehaulError} DNS_LOOKUP_FAILED if the host cannot be resolved
 */
export const validateFinalUrl = (url) => validateUrl(url, { checkProtocol: false });

/**
 * Validate a redirect target URL — enforces http/https protocol.
 * Use this in fetch.mjs redirect loops instead of validateFinalUrl.
 * validateFinalUrl is kept without protocol check for browser route interceptor
 * which needs to pass data:, blob:, and other browser-internal protocols.
 * @param {string} url - The redirect target URL
 * @returns {Promise<boolean>} True if safe and http/https, false otherwise
 */
export const validateRedirectUrl = async (url) => {
  if (typeof url !== 'string') return false; // why: non-string (null/number/object) is not a redirect target
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // why: URL parsing, not a case-sensitive string prefix — schemes are
  // case-insensitive (RFC 3986 §3.1), so "HTTP://…" was rejected as a non-http(s)
  // scheme and then treated as a same-origin/safe redirect. Compare .protocol.
  if (!['http:', 'https:'].includes(parsed.protocol)) return false;
  // why: validate the NORMALIZED href (what the request will actually use), not
  // the raw input — avoids re-parsing divergences between the two calls.
  return validateUrl(parsed.href, { checkProtocol: false });
};

// ponytail: exported for test isolation — clears DNS cache between test cases
export function clearDnsCache() {
  DNS_CACHE.clear();
}

/** Return cached DNS addresses for host, or undefined if not cached. */
export function dnsGetAddresses(host) {
  return dnsCacheGet(host);
}

// Exported for test isolation — evict one DNS cache entry per the two-pass strategy
export function _evictDnsEntryTest() {
  return _evictDnsEntry();
}

// ─── URL REDACTION ──────────────────────────────────────────────────────────
// Never log raw URLs — they may contain API keys, tokens, or PII in
// query strings or userinfo. Strip sensitive parts before logging.
/**
 * Redact sensitive info from URL for logging — strips query params and credentials.
 * @param {string} url - URL to redact
 * @returns {string} Redacted URL (origin + pathname only)
 */
export function redactUrl(url) {
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    if (u.password || u.username) {
      u.username = '';
      u.password = '';
    }
    return u.href;
  } catch {
    return '[invalid URL]';
  }
}

// Free-text URL match. Requires a scheme, and stops ONLY at characters that cannot
// legally appear in a URL at all — whitespace, double quote, backtick, and angle brackets.
// Every one of those is a real terminator in an error string, so nothing is given up.
//
// Two rules, both learned from the guard leaking rather than protecting:
//
// 1. TERMINATORS: "may this character appear in a URL?", never "does this character look
//    like punctuation?". Two earlier classes broke it, and each was a leak caused by the
//    guard itself — terminating on a legal character truncates the match BEFORE the
//    secret, so `?x=<char>&token=SECRET` leaves `&token=SECRET` bare in the output:
//      a. `{}|\\^[]` — can never appear unencoded in a path or query. Terminating on them
//         bought nothing. Removed.
//      b. `'` — an RFC 3986 sub-delim, legal unencoded in path, query, and fragment, so
//         `https://host/?x='&token=SECRET` is a real URL. Removed. Cost: prose like
//         `Cannot load 'https://a.test/x' failed` swallows its closing quote into the
//         match. Cosmetic, and strictly better than the alternative.
//
// 2. SCHEME CASE: URL schemes are case-insensitive (RFC 3986 §3.1), and upstreams do
//    emit them mixed-case. `HTTPS://host/?token=SECRET` did not match a lowercase-only
//    pattern at all, so the whole URL passed through raw. The `i` flag closes that.
//
// 3. SCHEME SET: an http(s)-only class was itself a leak. pagehaul accepts socks5 proxies,
//    so a `socks5://user:hunter2@proxy.invalid:1080` embedded in a transport error passed
//    through here ENTIRELY UNREDACTED — measured, before this fix — while `redactUrl()`
//    handled the same string correctly when called directly. The guard was the only gap.
//    Any scheme now matches; the terminator class above is deliberately UNCHANGED.
//
//    Over-match cost measured: the `[^\s"`<>]+` requires a non-space character after the
//    `//`, so prose like `doc:// note` or a bare `x://` does not match. Real URLs in error
//    text always do.
//
// Pinned in redact-urls-in-text.test.mjs for every character in both removed sets, for
// mixed-case schemes, and for a non-http proxy URL.
const _URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"`<>]+/gi;

/**
 * Redact every URL embedded in a free-text string (error messages, log lines).
 *
 * Why this exists: Playwright and undici embed the full request URL — query string and
 * userinfo included — inside `err.message`. Interpolating that into a `reason:` or a log
 * line leaks API keys and PII past the redaction the caller already applied to its own
 * `url` argument. Every site that forwards a transport error to a caller must run it
 * through here, or the URL arrives raw regardless.
 *
 * ponytail: regex, not a parser. Error text is not a URL stream — a tokenizing parser
 * costs more than it recovers here. Replace with a real tokenizer if a false positive
 * (some non-URL token starting with http://) ever shows up in practice.
 *
 * @param {string} text
 * @returns {string} `text` with every matched URL stripped of query, hash, and userinfo
 */
export function redactUrlsInText(text) {
  if (!text) return text;
  return String(text).replace(_URL_IN_TEXT, (m) => redactUrl(m));
}

/**
 * Strip username and password from a URL, preserving query params and hash.
 * Unlike redactUrl(), does NOT strip search or hash — for output links and proxy URLs.
 * @param {string|null|undefined} url
 * @returns {string}
 */
export function stripUrlCredentials(url) {
  if (!url) return url;
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    return u.href;
  } catch {
    return url;
  }
}

// ─── PATH TRAVERSAL GUARD ──────────────────────────────────────────────────
// Shared validation for file paths — prevents writes outside safe boundaries.
// Used by checkpoint.mjs (checkpoint files) and scrape.mjs (output files).

// canonicalize resolves the real (symlink-free) path of `p`. When `p` or
// intermediate components don't exist yet, it walks up to the nearest
// existing ancestor, realpaths it via realpathSync.native, then re-appends
// the remaining segments. Fail-closed: any non-ENOENT/ENOTDIR error throws
// PATH_TRAVERSAL so no path can slip through validation.
function canonicalize(p) {
  const abs = path.resolve(p);
  const trailing = [];
  let cur = abs;
  let real;
  while (true) {
    try {
      real = fs.realpathSync.native(cur);
      break;
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        // Broken symlink: lstat says it's a symlink but the target doesn't
        // exist — fail-closed instead of walking up past it.
        let isBrokenLink = false;
        try {
          isBrokenLink = fs.lstatSync(cur).isSymbolicLink();
        } catch {
          // lstat also failed — path genuinely doesn't exist, walk up
        }
        if (isBrokenLink) {
          throw new PagehaulError(PATH_TRAVERSAL, 'Path rejected — broken symlink');
        }
        const parent = path.dirname(cur);
        if (parent === cur) {
          throw new PagehaulError(PATH_TRAVERSAL, 'Path rejected — cannot resolve');
        }
        trailing.push(path.basename(cur));
        cur = parent;
      } else {
        throw new PagehaulError(PATH_TRAVERSAL, 'Path rejected — cannot resolve');
      }
    }
  }
  if (trailing.length) {
    return path.join(real, ...trailing.reverse());
  }
  return real;
}

/**
 * Validate a file path is within allowed directories (cwd, homedir, tmpdir).
 * All paths — target and allowed roots — are canonicalized through the same
 * helper so symlinks, drive-letter casing and 8.3 short names match on both
 * sides. Fail-closed: throws PATH_TRAVERSAL on escape.
 * @param {string} filePath - The path to validate
 * @returns {string} Canonicalized path
 * @throws {Error} If path escapes allowed directories
 */
export function validatePath(filePath) {
  // Null byte check BEFORE path.resolve() — prevents truncation-based
  // SSRF bypass where the OS syscall truncates at \x00 while our
  // validation sees the full string. Fail-closed: reject immediately.
  if (typeof filePath !== 'string' || filePath.includes('\x00')) {
    throw new PagehaulError(PATH_TRAVERSAL, 'Path rejected — contains null bytes');
  }

  const target = canonicalize(filePath);

  const isWin = process.platform === 'win32';
  const norm = (p) => (isWin ? p.toLowerCase() : p);

  const roots = [process.cwd(), os.homedir(), os.tmpdir()].map((dir) => norm(canonicalize(dir)));

  const nTarget = norm(target);
  const contained = roots.some((root) => {
    // Never allow "/" or an empty root as an allowed prefix — it would
    // match everything and defeat the boundary check.
    if (!root || root === '/') return false;
    const prefix = root.endsWith(path.sep) ? root : root + path.sep;
    return nTarget === root || nTarget.startsWith(prefix);
  });

  if (!contained) {
    throw new PagehaulError(PATH_TRAVERSAL, 'Path outside safe boundary');
  }
  return target;
}

/**
 * Standard SSRF-blocked error message with redacted URL.
 * @param {string} url - the blocked URL
 * @returns {string}
 */
export function ssrfBlockedError(url) {
  return `URL blocked by SSRF protection — ${redactUrl(url)}`;
}

/**
 * Strip bidi override characters from a string.
 * Removes LRM (U+200E), RLM (U+200F), LRE (U+202A), RLE (U+202B),
 * PDF (U+202C), LRO (U+202D), RLO (U+202E).
 * @param {string} str - String to sanitize
 * @returns {string} String with bidi override chars removed
 */
export function stripBidiChars(str) {
  if (typeof str !== 'string') return String(str);
  // Strip zero-width + bidi override code points:
  // \\u200B-\\u200D ZWS, ZWNJ, ZWJ | \\u200E\\u200F LRM, RLM
  // \\u2028\\u2029 line/paragraph separator
  // \\u202A-\\u202E LRE-RLO bidi overrides
  // \\u2066-\\u2069 LRI, RLI, FSI, PDI bidi isolates
  // \\uFEFF BOM / zero-width no-break space
  // Attackers inject these via page content to confuse bidi rendering
  // or downstream parsers (zero-width injection / bidi attack).
  return str.replace(/[\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
}

/**
 * Strip bidi override chars from every attacker-controlled string in a result
 * object before it is serialized to stdout / the wire. Mutates `result` in place
 * and returns it \u2014 one call replaces the six duplicated blocks (crawl links+url,
 * extract fields map) across cli-crawl, cli-server, serve-handlers and mcp-tools.
 * Handles the `url` + `links[]` shape and the `fields` map shape.
 * @param {Object} result - Result object (mutated in place)
 * @returns {Object} The same `result` object
 */
export function stripBidiFromResult(result) {
  if (!result || typeof result !== 'object') return result;
  if (typeof result.url === 'string') result.url = stripBidiChars(result.url);
  if (Array.isArray(result.links)) {
    result.links = result.links.map((link) => {
      if (typeof link === 'string') return stripBidiChars(link);
      if (link && typeof link === 'object') {
        if (typeof link.text === 'string') link.text = stripBidiChars(link.text);
        if (typeof link.href === 'string') link.href = stripBidiChars(link.href);
      }
      return link;
    });
  }
  if (result.fields && typeof result.fields === 'object' && !Array.isArray(result.fields)) {
    for (const [key, value] of Object.entries(result.fields)) {
      if (typeof value === 'string') result.fields[key] = stripBidiChars(value);
    }
  }
  return result;
}

/**
 * Validate an HTTP header name and value for CRLF injection.
 * Validates both name (RFC 7230 token charset) and value (no CR/LF).
 * @param {string} name - Header name
 * @param {string} value - Header value
 * @throws {Error} If name or value contains \r or \n, or name has invalid chars
 */
export function validateHeader(name, value) {
  if (typeof name !== 'string' || typeof value !== 'string') {
    throw new PagehaulError(HEADER_INVALID, 'Header name and value must be strings');
  }
  if (/[\r\n]/.test(name) || !/^[!-~]+$/.test(name)) {
    throw new PagehaulError(
      HEADER_INVALID,
      `Invalid header name "${name}" — contains control characters or non-ASCII`,
    );
  }
  if (/[\r\n]/.test(value)) {
    throw new PagehaulError(
      HEADER_INVALID,
      `Header value for "${name}" contains CRLF — possible header injection`,
    );
  }
}
