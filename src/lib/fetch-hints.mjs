// SPDX-License-Identifier: MIT
// ─── CLIENT HINTS (Tier 1 only) ──────────────────────────────────────────────────
// Derive Client Hints headers from User-Agent string.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

// ponytail: "Not(A:Brand" version must track Chrome — check every 6 months
// For Firefox/Safari, Client Hints are not standard — we don't send them
export function deriveClientHints(ua) {
  // Only Chrome/Edge send Client Hints — Firefox and Safari don't use them
  if (!ua.includes('Chrome') || ua.includes('Edg/')) return {};
  const chromeMatch = ua.match(/Chrome\/(\d+)/);
  if (!chromeMatch) return {};
  const v = chromeMatch[1];
  return {
    'sec-ch-ua': `"Chromium";v="${v}", "Google Chrome";v="${v}", "Not(A:Brand";v="24"`,
    'sec-ch-ua-mobile': ua.includes('Mobile') ? '?1' : '?0',
    'sec-ch-ua-platform': ua.includes('Windows')
      ? '"Windows"'
      : ua.includes('Macintosh')
        ? '"macOS"'
        : ua.includes('Linux')
          ? '"Linux"'
          : '"Android"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
  };
}
