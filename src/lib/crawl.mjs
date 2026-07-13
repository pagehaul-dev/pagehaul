// SPDX-License-Identifier: MIT
// ─── BFS CRAWL ENGINE ─────────────────────────────────────────────────────────
// Sequential same-domain crawl with SSRF validation on every link.
// HTTP tiers only — no browser overhead. Returns raw HTML per page.
// Defaults: maxDepth=2, maxPages=50, delay=1000ms

import { validateUrl, redactUrl } from './ssrf.mjs';
import { fetchLight, fetchUltraLight } from './fetch.mjs';
import { fetchRobotsTxt, isAllowed } from './robots.mjs';
import * as cheerio from 'cheerio';

// ponytail: simple URL normalizer for dedup — strips fragment, trailing slash,
// lowercases hostname to prevent duplicate crawls for case-variant URLs.
function norm(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    return u.href.replace(/\/$/, '');
  } catch {
    return url.replace(/#.*$/, '').replace(/\/$/, '');
  }
}

/**
 * BFS crawl starting from seed URL. Yields {url, html, depth, links}.
 * @param {string} seedUrl - Starting URL
 * @param {Object} [opts] - Crawl options
 * @param {number} [opts.maxDepth=2] - Maximum link-follow depth
 * @param {number} [opts.maxPages=50] - Maximum pages to fetch
 * @param {number} [opts.delay=1000] - Delay between requests in ms
 * @param {boolean} [opts.sameDomain=true] - Stay on same hostname as seed
 * @param {boolean} [opts.checkRobots=false] - Respect robots.txt
 * @param {Function} [opts.log] - Logger function
 * @returns {AsyncGenerator<{url: string, html: string, depth: number, links: string[]}>}
 */
export async function* crawl(seedUrl, opts = {}) {
  const {
    maxDepth = 2,
    maxPages = 50,
    delay = 1000,
    sameDomain = true,
    checkRobots = false,
    log = () => {},
    // ponytail: test injection overrides — callers don't set these
    _fetchLight = fetchLight,
    _fetchUltraLight = fetchUltraLight,
  } = opts;

  // Validate seed URL before starting
  if (!(await validateUrl(seedUrl))) {
    throw new Error(`Seed URL blocked by SSRF protection — ${redactUrl(seedUrl)}`);
  }

  const seedHost = new URL(seedUrl).hostname;

  // BFS state
  const visited = new Set();
  const queue = [{ url: seedUrl, depth: 0 }];
  let head = 0;
  let pagesFetched = 0;

  visited.add(norm(seedUrl));

  while (head < queue.length && pagesFetched < maxPages) {
    // why: safety ceiling — prevents unbounded memory growth from dedup set on link-heavy sites
    if (visited.size > 50000) {
      log('[crawl] dedup ceiling reached (50K unique URLs), stopping discovery');
      break;
    }
    const { url, depth } = queue[head++];

    // SSRF: defense-in-depth — validate before every fetch
    if (!(await validateUrl(url))) {
      log(`[crawl] SSRF blocked: ${redactUrl(url)}`);
      continue;
    }

    // Robots.txt check (opt-in)
    if (checkRobots) {
      try {
        const rules = await fetchRobotsTxt(url);
        if (!isAllowed(url, rules)) {
          log(`[crawl] robots.txt blocked: ${redactUrl(url)}`);
          continue;
        }
      } catch {
        // ponytail: robots.txt failure is non-fatal — continue crawling
        log(`[crawl] robots.txt fetch failed for ${redactUrl(url)}, continuing`);
      }
    }

    // Fetch the page (HTTP tiers only)
    let html;
    try {
      html = await _fetchLight(url);
    } catch {
      try {
        // ponytail: fallback to ultralight if light fails (e.g. anti-bot pages)
        html = await _fetchUltraLight(url);
      } catch (err) {
        log(`[crawl] fetch failed: ${redactUrl(url)} — ${err.message}`);
        continue;
      }
    }

    pagesFetched++;

    // Extract links using cheerio
    const $ = cheerio.load(html);
    const links = [];
    const linkSet = new Set();

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      let resolved;
      try {
        resolved = new URL(href, url).href;
      } catch {
        return; // Invalid URL, skip
      }
      // Protocol filter
      if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) return;
      // Same domain
      if (sameDomain && new URL(resolved).hostname !== seedHost) return;
      // Dedup within this page
      const n = norm(resolved);
      if (linkSet.has(n)) return;
      linkSet.add(n);
      links.push(resolved);
    });

    // Validate discovered links and enqueue for BFS
    const ssrfBlocked = new Set();
    for (const link of links) {
      const n = norm(link);
      if (visited.has(n)) continue;
      visited.add(n);
      // SSRF check on every discovered link (defense-in-depth)
      if (!(await validateUrl(link))) {
        log(`[crawl] SSRF blocked: ${redactUrl(link)}`);
        ssrfBlocked.add(n);
        continue;
      }
      if (depth + 1 <= maxDepth) {
        queue.push({ url: link, depth: depth + 1 });
      }
    }

    yield { url, html, depth, links: links.filter(l => !ssrfBlocked.has(norm(l))) };

    // Delay between requests (not after the last page)
    if (head < queue.length && pagesFetched < maxPages) {
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}