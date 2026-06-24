// ─── SSRF PROTECTION ──────────────────────────────────────────────────────────
// Validates URLs against private/internal IP ranges to prevent server-side
// request forgery. Runs at input AND after redirects in all tiers.
//
// Security: resolves DNS before checking IPs (OWASP May 2025 mandate).
// CVE-2026-43929 bypassed regex-only checks via hostname→private-IP resolution.
// Fail-closed: ENOTFOUND returns false.

import { promises as dns } from 'node:dns';

// ─── BLOCKED IP RANGES (synchronous, built at module load) ───────────────────

/**
 * Check if an IPv4 address is within a CIDR range.
 * @param {string} ip - Dotted-decimal IPv4 address
 * @param {number} rangeStart - Network start as 32-bit int
 * @param {number} prefixLen - CIDR prefix length (0-32)
 * @returns {boolean}
 */
function ip4InCidr(ip, rangeStart, prefixLen) {
  const parts = ip.split('.').map(Number);
  const ipInt = ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (rangeStart & mask);
}

// why: manual CIDR check avoids a dependency — Termux has limited npm ecosystem.
// Covers all RFC 1918, RFC 5735, CGNAT, multicast, reserved, documentation, and benchmarking ranges.
const BLOCKED_IPV4 = [
  { range: '0.0.0.0/8',       start: 0x00000000, prefix: 8  },
  { range: '10.0.0.0/8',      start: 0x0A000000, prefix: 8  },
  { range: '100.64.0.0/10',   start: 0x64400000, prefix: 10 }, // CGNAT (RFC 6598)
  { range: '127.0.0.0/8',     start: 0x7F000000, prefix: 8  },
  { range: '169.254.0.0/16',  start: 0xA9FE0000, prefix: 16 }, // link-local
  { range: '172.16.0.0/12',   start: 0xAC100000, prefix: 12 },
  { range: '192.0.0.0/24',    start: 0xC0000000, prefix: 24 }, // documentation (RFC 6890)
  { range: '192.0.2.0/24',    start: 0xC0000200, prefix: 24 }, // TEST-NET-1
  { range: '192.88.99.0/24',  start: 0xC0586300, prefix: 24 }, // 6to4 relay
  { range: '192.168.0.0/16',  start: 0xC0A80000, prefix: 16 },
  { range: '198.18.0.0/15',   start: 0xC6120000, prefix: 15 }, // benchmarking (RFC 2544)
  { range: '198.51.100.0/24', start: 0xC6336400, prefix: 24 }, // TEST-NET-2
  { range: '203.0.113.0/24',  start: 0xCB007100, prefix: 24 }, // TEST-NET-3
  { range: '224.0.0.0/4',     start: 0xE0000000, prefix: 4  }, // multicast
  { range: '240.0.0.0/4',     start: 0xF0000000, prefix: 4  }, // reserved
];

/**
 * Check if an IPv4 address is blocked.
 * @param {string} ip - Dotted-decimal IPv4
 * @returns {boolean} True if blocked (private/internal/reserved)
 */
function isIp4Blocked(ip) {
  for (const { start, prefix } of BLOCKED_IPV4) {
    if (ip4InCidr(ip, start, prefix)) return true;
  }
  return false;
}

// why: IPv6 regex catches loopback (::1), ULA (fc00::/7 = fc00::/8 + fd00::/8), link-local (fe80::/10), unspecified (::)
const BLOCKED_IPV6_RE = /^(::1$|::|0:0:0:0:0:0:0:[0-1]$|fe[89ab][0-9a-f]{1,2}:|f[cd][0-9a-f]{2}:)/i;

/**
 * Check if an IPv6 address is blocked.
 * @param {string} ip - IPv6 address
 * @returns {boolean} True if blocked
 */
function isIp6Blocked(ip) {
  // Normalize: remove brackets, lowercase
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  return BLOCKED_IPV6_RE.test(clean);
}

/**
 * Check if an IP address is blocked (private/internal/reserved).
 * @param {string} ip - IPv4 or IPv6 address string
 * @returns {boolean} True if blocked
 */
function isIpBlocked(ip) {
  if (ip.includes(':')) return isIp6Blocked(ip);
  return isIp4Blocked(ip);
}

// ─── URL VALIDATION (async with DNS resolution) ─────────────────────────────

/**
 * Validate a URL against SSRF attacks.
 * Resolves DNS before checking IPs (OWASP May 2025 mandate).
 * Fail-closed: DNS lookup failures return false.
 * @param {string} url - The URL to validate
 * @param {Object} [opts] - Options
 * @param {boolean} [opts.checkProtocol=true] - Whether to enforce http/https protocol
 * @returns {Promise<boolean>} True if safe to fetch, false if blocked
 */
export async function validateUrl(url, { checkProtocol = true } = {}) {
  try {
    const parsed = new URL(url);

    // Protocol enforcement
    if (checkProtocol && !['http:', 'https:'].includes(parsed.protocol)) return false;

    const hostname = parsed.hostname;

    // why: localhost is always unsafe — check before DNS to avoid lookup overhead
    if (/^(localhost|0)$/i.test(hostname)) return false;

    // DNS resolution — fail-closed per OWASP
    try {
      const result = await dns.lookup(hostname, { all: true, verbatim: true });
      if (!result || result.length === 0) return false;
      // Check ALL resolved addresses — if ANY is blocked, reject (TOCTOU defense)
      for (const { address: addr } of result) {
        if (isIpBlocked(addr)) return false;
      }
    } catch {
      // ENOTFOUND, ENOTIMP, etc. — fail closed
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Validate a URL after redirect (no protocol enforcement — redirects already passed protocol check).
 * @param {string} url - The redirected URL
 * @returns {Promise<boolean>} True if safe, false if blocked
 */
export const validateFinalUrl = (url) => validateUrl(url, { checkProtocol: false });

// ─── REDIRECT HOOK (for got-scraping beforeRedirect) ────────────────────────

/**
 * Create a beforeRedirect hook that validates each redirect hop.
 * Usage: gotOpts.hooks = { beforeRedirect: [createRedirectHook()] }
 * @returns {Function} got-scraping beforeRedirect callback
 */
export function createRedirectHook() {
  // why: got v14 (used by got-scraping v4) calls hooks as async functions without next callback
  return async (options, response) => {
    const redirectUrl = options.href || options.url;
    if (redirectUrl && !(await validateFinalUrl(redirectUrl))) {
      throw new Error(`SSRF blocked: redirect to ${redirectUrl}`);
    }
  };
}
