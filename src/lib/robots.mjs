// ─── ROBOTS.TXT + SITEMAP.XML ────────────────────────────────────────────────
// Lightweight robots.txt parser and sitemap.xml fetcher.
// Uses native fetch() — no dependencies.

import { validateUrl } from './ssrf.mjs';

// ─── DOMAIN CACHE ─────────────────────────────────────────────────────────────
// why: batch mode scrapes many URLs per domain — fetching robots.txt once per domain
// avoids redundant network calls. Entries never expire within a process lifetime.

const _robotsCache = new Map();

/**
 * Fetch and parse robots.txt for a given URL.
 * Caches results by domain so batch mode doesn't re-fetch.
 * @param {string} baseUrl - Full URL of any page on the domain
 * @returns {Promise<Object>} { disallow: string[], allow: string[], sitemap: string|null }
 */
export async function fetchRobotsTxt(baseUrl) {
  try {
    const url = new URL(baseUrl);
    const domain = url.host;
    if (_robotsCache.has(domain)) return _robotsCache.get(domain);
    const robotsUrl = `${url.protocol}//${domain}/robots.txt`;
    if (!(await validateUrl(robotsUrl))) return { disallow: [], allow: [], sitemap: null };
    const res = await fetch(robotsUrl, {
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': 'pagehaul/1.0' },
    });
    if (!res.ok) return { disallow: [], allow: [], sitemap: null };

    const text = await res.text();
    const lines = text.split('\n').map((l) => l.trim());
    const disallow = [];
    const allow = [];
    let sitemap = null;

    for (const line of lines) {
      if (line.startsWith('#') || !line) continue;
      const [directive, ...rest] = line.split(':');
      const value = rest.join(':').trim();
      const d = directive.trim().toLowerCase();
      if (d === 'disallow' && value) disallow.push(value);
      if (d === 'allow' && value) allow.push(value);
      if (d === 'sitemap' && value) sitemap = value;
    }

    const result = { disallow, allow, sitemap };
    _robotsCache.set(domain, result);
    return result;
  } catch (err) {
    // ponytail: log fetch failure — silent failure makes robots.txt debugging impossible
    console.warn('[robots] fetch failed for', baseUrl, err.message);
    return { disallow: [], allow: [], sitemap: null };
  }
}

/**
 * Check if a URL is allowed by robots.txt rules.
 * Per RFC 9309: most-specific rule (longest path prefix) wins.
 * If allow and disallow match at equal length, allow wins.
 * @param {string} url - Full URL to check
 * @param {Object} rules - Rules from fetchRobotsTxt()
 * @returns {boolean} true if allowed (default: allowed)
 */
export function isAllowed(url, rules) {
  if (!rules || (!rules.disallow.length && !rules.allow.length)) return true;

  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    return true;
  }

  // why: RFC 9309 — longest matching prefix wins across both allow and disallow
  let bestMatch = null;
  let bestLen = -1;
  let bestType = null; // 'allow' or 'disallow'

  for (const rule of rules.allow) {
    if (path.startsWith(rule) && rule.length > bestLen) {
      bestLen = rule.length;
      bestType = 'allow';
      bestMatch = rule;
    }
  }
  for (const rule of rules.disallow) {
    if (path.startsWith(rule) && rule.length > bestLen) {
      bestLen = rule.length;
      bestType = 'disallow';
      bestMatch = rule;
    }
  }

  // No match = allowed by default
  if (!bestMatch) return true;
  // Equal-length allow wins over disallow (RFC 9309 §2.1)
  return bestType === 'allow';
}

/**
 * Fetch sitemap.xml and extract all URLs.
 * Supports standard sitemap.xml and sitemap index files.
 * @param {string} url - URL of the sitemap.xml (or any page to auto-detect)
 * @returns {Promise<string[]>} Array of URLs found in sitemap
 */
export async function fetchSitemap(url) {
  try {
    if (!(await validateUrl(url))) return [];
    // Try to fetch as sitemap directly
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'pagehaul/1.0' },
    });
    if (!res.ok) return [];

    const text = await res.text();
    const urls = [];
    // Extract <loc> tags — works for both sitemap and sitemap index
    const locRegex = /<loc>(.*?)<\/loc>/g;
    let match;
    while ((match = locRegex.exec(text)) !== null) {
      urls.push(match[1].trim());
    }
    return urls;
  } catch (err) {
    console.warn('[robots] sitemap fetch failed:', err.message);
    return [];
  }
}
