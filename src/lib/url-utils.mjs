// SPDX-License-Identifier: MIT
// ─── SHARED URL UTILITIES ────────────────────────────────────────────────────
// Canonical _extractDomain — single source of truth for domain normalization.

/**
 * Extract and normalize a domain from a URL string.
 * @param {string} url
 * @returns {string|null} Normalized domain (lowercase, no www, no trailing dot), or null on failure.
 */
export function extractDomain(url) {
  try {
    const { hostname } = new URL(url);
    const normalized = hostname
      .replace(/\.$/, '')
      .replace(/^www\./, '')
      .toLowerCase();
    return normalized.length > 0 && normalized.length <= 253 ? normalized : null;
  } catch {
    return null;
  }
}
