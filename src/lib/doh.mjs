// SPDX-License-Identifier: MIT
// why: DNS-over-HTTPS — prevents DNS leaks when using proxies (opt-in via PAGEHAUL_DNS_OVER_HTTPS=1)
// Uses Cloudflare/Google JSON DNS API. DoH endpoint resolved via system DNS (public IP, safe to pin).
// SECURITY: ALL resolved addresses pass through isBlocked() + DNS_CACHE — same as system DNS path.

import { createLogger } from './logger.mjs';
// ponytail: ssrf.mjs imports this module DYNAMICALLY (await import), so this static
// import back is not a cycle — ESM resolves it fine. Don't "fix" it to a dynamic import.

const _dohLog = createLogger({ module: 'doh' });

const DOH_ENDPOINTS = {
  cloudflare: 'https://1.1.1.1/dns-query',
  google: 'https://dns.google/resolve',
};

/**
 * Resolve a hostname via DNS-over-HTTPS (JSON API).
 * Returns array of IP address strings, or null on failure.
 * @param {string} hostname - Domain to resolve
 * @param {string} [provider='cloudflare'] - DoH provider
 * @returns {Promise<string[]|null>}
 */
export async function resolveViaDoH(hostname, provider = 'cloudflare') {
  const endpoint = DOH_ENDPOINTS[provider];
  if (!endpoint) throw new Error(`Unknown DoH provider: ${provider}`);

  const urlA = `${endpoint}?name=${encodeURIComponent(hostname)}&type=A`;
  const urlAAAA = `${endpoint}?name=${encodeURIComponent(hostname)}&type=AAAA`;

  // Query both A and AAAA records in parallel — IPv6 must be blocked the same as
  // IPv4 (INC-03). A failure in one record type is not fatal; the other may still
  // return addresses. All addresses are run through isBlocked() at the call site
  // in ssrf.mjs (family-aware: A → 4, AAAA → 6).
  const [respA, respAAAA] = await Promise.all([
    globalThis
      .fetch(urlA, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(5000),
      })
      .catch(() => null),
    globalThis
      .fetch(urlAAAA, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(5000),
      })
      .catch(() => null),
  ]);

  const addresses = new Set();
  let hardFailure = false;
  for (const resp of [respA, respAAAA]) {
    if (!resp || !resp.ok) {
      // HTTP 5xx / transport failure / timeout — hard failure for this query type.
      hardFailure = true;
      continue;
    }
    let data;
    try {
      data = await resp.json();
    } catch {
      // malformed JSON — hard failure for this query type
      hardFailure = true;
      continue;
    }
    // why: a JSON body that is null / a primitive / not an object (e.g. the literal
    // "null", a number, or an array) has no usable Status/Answer — fail closed for
    // this query type rather than reading undefined fields.
    if (!data || typeof data !== 'object') {
      hardFailure = true;
      continue;
    }
    // why: Status 2 (SERVFAIL) is a hard failure for this query type; Status 3
    // (NXDOMAIN) is a normal, non-fatal "no such name" answer. Treating either as
    // a fatal error would fail closed on an AAAA NXDOMAIN even when A returned
    // valid addresses — breaking IPv4-only hosts. Status 2 only logs/serves as a
    // hard failure when no type produced answers; a valid answer from the other
    // type is still usable.
    if (data.Status === 2) {
      hardFailure = true;
      continue;
    }
    if (data.Status === 3) continue; // NXDOMAIN — not fatal on its own
    if (data.Status !== 0) {
      hardFailure = true; // unknown status — do not trust it
      continue;
    }
    if (!Array.isArray(data.Answer)) {
      if (data.Answer != null) hardFailure = true; // malformed Answer — not a usable record set
      continue;
    }
    for (const a of data.Answer) {
      // why: skip malformed entries (null / non-A/AAAA / non-string data) per-record
      // instead of trusting them or throwing — one bad record must not poison the set.
      if (!a || (a.type !== 1 && a.type !== 28) || typeof a.data !== 'string') continue;
      addresses.add(a.data); // A or AAAA
    }
  }

  if (addresses.size === 0) {
    // why: both log branches return null — the contract (no usable addresses).
    // The distinction keeps SERVFAIL/transport/malformed visible in logs while
    // an NXDOMAIN-only failure stays the ordinary "name does not exist".
    _dohLog.warn(
      hardFailure
        ? `DoH hard failure (SERVFAIL/transport/malformed) for ${hostname} with no answers`
        : `DoH returned no answers for ${hostname}`,
    );
    return null;
  }

  return [...addresses];
}

/**
 * Check if DoH is enabled via environment variable.
 * @returns {boolean}
 */
export function isDoHEnabled() {
  return process.env.PAGEHAUL_DNS_OVER_HTTPS === '1';
}

export { DOH_ENDPOINTS };
