// SPDX-License-Identifier: MIT
// why: DNS-over-HTTPS — prevents DNS leaks when using proxies (opt-in via PAGEHAUL_DNS_OVER_HTTPS=1)
// Uses Cloudflare/Google JSON DNS API. DoH endpoint resolved via system DNS (public IP, safe to pin).
// SECURITY: ALL resolved addresses pass through isBlocked() + DNS_CACHE — same as system DNS path.

import { createLogger } from './logger.mjs';
// ponytail: ssrf.mjs imports this module DYNAMICALLY (await import), so this static
// import back is not a cycle — ESM resolves it fine. Don't "fix" it to a dynamic import.
import { redactUrlsInText } from './ssrf.mjs';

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

  const url = `${endpoint}?name=${encodeURIComponent(hostname)}&type=A`;

  try {
    // why: use globalThis.fetch — injection seam for testing (same pattern as llm-client.mjs)
    const resp = await globalThis.fetch(url, {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5000),
    });
    const data = await resp.json();

    if (data.Status !== 0 || !data.Answer) {
      _dohLog.warn(`DoH returned no answers for ${hostname} (status: ${data.Status})`);
      return null;
    }

    const addresses = data.Answer.filter((a) => a.type === 1) // A records only (IPv4)
      .map((a) => a.data);

    if (addresses.length === 0) {
      _dohLog.warn(`DoH returned empty A record set for ${hostname}`);
      return null;
    }

    return addresses;
  } catch (err) {
    _dohLog.warn(`DoH resolution failed for ${hostname}: ${redactUrlsInText(err.message)}`);
    return null;
  }
}

/**
 * Check if DoH is enabled via environment variable.
 * @returns {boolean}
 */
export function isDoHEnabled() {
  return process.env.PAGEHAUL_DNS_OVER_HTTPS === '1';
}

export { DOH_ENDPOINTS };
