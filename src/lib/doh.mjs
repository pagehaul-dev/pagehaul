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
  for (const resp of [respA, respAAAA]) {
    if (!resp || !resp.ok) continue; // transport/HTTP failure — skip this record type
    try {
      const data = await resp.json();
      if (data.Status !== 0 || !data.Answer) continue;
      for (const a of data.Answer) {
        if (a.type === 1 || a.type === 28) addresses.add(a.data); // A or AAAA
      }
    } catch {
      continue; // malformed JSON — skip this record type
    }
  }

  if (addresses.size === 0) {
    _dohLog.warn(`DoH returned no answers for ${hostname}`);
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
