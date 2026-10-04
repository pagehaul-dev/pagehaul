// SPDX-License-Identifier: MIT
// ─── BULK SCRAPE ─────────────────────────────────────────────────────────────
// Sequential multi-URL scrape with per-URL error isolation.
// Used by MCP bulk_scrape tool. Capped at MAX_BULK_URLS to prevent OOM.
// Sequential processing (not Promise.all) to respect memory and stdio budget.

import { scrapeUrl } from './scrape.mjs';
import { validateUrl, redactUrl, redactUrlsInText } from './ssrf.mjs';
import { PagehaulError, BULK_LIMIT, DNS_LOOKUP_FAILED } from './errors.mjs';

const MAX_BULK_URLS = 5;
const MAX_BULK_TIMEOUT_MS = 120_000;

/**
 * Scrape multiple URLs sequentially with per-URL error isolation.
 * @param {string[]} urls - URLs to scrape (max 5)
 * @param {object} [opts] - Options forwarded to scrapeUrl (tier, format, selector, proxy)
 * @returns {Promise<{results: Array<{url: string, ok: boolean, content?: string, error?: string}>, meta: {total: number, succeeded: number, failed: number}}>}
 */
export async function bulkScrape(urls, opts = {}) {
  if (!Array.isArray(urls) || urls.length === 0) {
    throw new PagehaulError(BULK_LIMIT, 'urls must be a non-empty array');
  }
  if (urls.length > MAX_BULK_URLS) {
    throw new PagehaulError(BULK_LIMIT, `max ${MAX_BULK_URLS} URLs per bulk call`);
  }

  // Per-URL SSRF validation — fail-closed, don't abort batch on one bad URL
  const validated = [];
  for (const u of urls) {
    if (typeof u !== 'string') {
      validated.push({ url: String(u), ok: false, error: 'URL must be a string' });
      continue;
    }
    try {
      if (!(await validateUrl(u))) {
        validated.push({ url: u, ok: false, error: `SSRF blocked: ${redactUrl(u)}` });
        continue;
      }
    } catch (err) {
      if (err?.code === DNS_LOOKUP_FAILED) {
        validated.push({ url: u, ok: false, error: `DNS failed: ${redactUrl(u)}` });
        continue;
      }
      validated.push({ url: u, ok: false, error: 'Validation failed' });
      continue;
    }
    validated.push({ url: u, ok: true });
  }

  const results = [];
  const deadline = Date.now() + MAX_BULK_TIMEOUT_MS;
  const tier = opts.tier || 'auto';
  const format = opts.format || 'markdown';

  for (const entry of validated) {
    if (!entry.ok) {
      results.push({ url: entry.url, ok: false, error: entry.error });
      continue;
    }
    if (Date.now() >= deadline) {
      results.push({ url: entry.url, ok: false, error: 'bulk deadline exceeded' });
      continue;
    }
    try {
      const remaining = deadline - Date.now();
      const result = await scrapeUrl(entry.url, tier, format, {
        selector: opts.selector,
        proxy: opts.proxy,
        _jar: new Map(),
        skipThrottle: false, // bulk = crawl-like politeness
        timeout: Math.min(remaining, opts.timeout || 15_000),
      });
      results.push({ url: entry.url, ok: true, content: result.content });
    } catch (err) {
      // why redact here: a transport error (undici fetch, Playwright page.goto)
      // embeds the full request URL — query string and userinfo included — in
      // err.message. This result is JSON-framed and returned straight to an MCP
      // client, so an unredacted message is a credential leak into the LLM's
      // context. The source-scan pin could not see this line: it matches
      // `${...message}` template holes and `, ident.message)` comma-form
      // arguments, and a property-VALUE position (`error: err?.message`) is
      // neither.
      results.push({
        url: entry.url,
        ok: false,
        error: err?.message ? redactUrlsInText(err.message) : 'Scrape failed',
      });
    }
  }

  const succeeded = results.filter((r) => r.ok).length;
  return { results, meta: { total: urls.length, succeeded, failed: urls.length - succeeded } };
}

export { MAX_BULK_URLS };
