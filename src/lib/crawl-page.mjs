// SPDX-License-Identifier: MIT
// ─── CRAWL PAGE PROCESSING ──────────────────────────────────────────────────────
// Per-page fetch, validation, WAF detection, link extraction, and result assembly.
// Extracted from crawl.mjs per Ponytail decomposition (Task 8).

import { fetchRaw } from './fetch.mjs';
import { detectWaf } from './waf.mjs';
import { detectSoftBlock } from './quality.mjs';
import { extractLinks } from './crawl-frontier.mjs';
import { validateUrl } from './ssrf.mjs';
import { redactUrlsInText } from './ssrf.mjs';
import { createLogger } from './logger.mjs';
const log = createLogger({ module: 'crawl-page' });
import {
  PagehaulError,
  CONTENT_BLOCKED,
  INVALID_URL,
  DNS_LOOKUP_FAILED,
  TIMEOUT_ERROR,
  CONTENT_TOO_SHORT,
} from './errors.mjs';
import { getAbortSignal } from './browser.mjs';

/**
 * Process a single crawl page: fetch, validate, check WAF, extract links, build result.
 * @param {Object} params
 * @param {string} params.url - URL to fetch
 * @param {number} params.depth - Current crawl depth
 * @param {Object} params.crawlOpts - Crawl options from normalizeCrawlParams
 * @param {Object} params.seedUrl - Normalized seed URL object
 * @param {number} params.maxPages - Maximum pages to crawl
 * @param {Object} params.watchState - Mutable state for pause/resume
 * @param {Function} params.saveActiveCheckpoint - Checkpoint saver
 * @returns {Promise<{result: Object, newLinks: string[], shouldContinue: boolean}>}
 */
export async function processCrawlPage({
  url,
  depth,
  crawlOpts,
  seedUrl,
  maxPages,
  watchState,
  saveActiveCheckpoint,
}) {
  const {
    sameDomain,
    obeyRobots,
    robotsRules,
    format,
    includeMetadata,
    tier,
    proxy,
    timeout,
    includeXhr,
    includeHeaders,
    captureXhr,
    maxBodySize,
    maxBytes,
  } = crawlOpts;

  // Skip if we've hit the page limit (but allow the current one to complete)
  if (watchState.results.length >= maxPages) {
    return { result: null, newLinks: [], shouldContinue: false };
  }

  // Fetch the page
  let html, finalUrl, headers;
  try {
    const fetchOpts = {
      timeout,
      proxy,
      maxBytes,
      maxBodySize,
      followRedirects: true,
      includeHeaders: true,
      headers: { 'User-Agent': 'pagehaul-crawl/0.2.0' },
    };
    const fetchResult = await fetchRaw(url, fetchOpts);
    html = fetchResult.body;
    finalUrl = fetchResult.url;
    headers = fetchResult.headers;
  } catch (err) {
    // Handle different error types
    if (err instanceof PagehaulError) {
      // DNS failure — skip this URL, don't fail the whole crawl
      if (err.code === DNS_LOOKUP_FAILED) {
        log(`[crawl] DNS lookup failed for ${redactUrlsInText(url)} — skipping`);
        return {
          result: {
            url,
            finalUrl: url,
            depth,
            error: { code: err.code, message: err.message, suggestion: err.suggestion },
          },
          newLinks: [],
          shouldContinue: true,
        };
      }
      // Timeout — skip
      if (err.code === TIMEOUT_ERROR) {
        log(`[crawl] Timeout for ${redactUrlsInText(url)} — skipping`);
        return {
          result: {
            url,
            finalUrl: url,
            depth,
            error: { code: err.code, message: err.message, suggestion: err.suggestion },
          },
          newLinks: [],
          shouldContinue: true,
        };
      }
      // Invalid URL — skip
      if (err.code === INVALID_URL) {
        log(`[crawl] Invalid URL ${redactUrlsInText(url)} — skipping`);
        return {
          result: {
            url,
            finalUrl: url,
            depth,
            error: { code: err.code, message: err.message, suggestion: err.suggestion },
          },
          newLinks: [],
          shouldContinue: true,
        };
      }
    }
    // Other errors — log and continue
    log(`[crawl] Fetch error for ${redactUrlsInText(url)}: ${redactUrlsInText(err.message)}`);
    return {
      result: {
        url,
        finalUrl: url,
        depth,
        error: { code: 'FETCH_ERROR', message: err.message, suggestion: 'Check URL and try again' },
      },
      newLinks: [],
      shouldContinue: true,
    };
  }

  // Check for WAF challenge page
  const waf = detectWaf(html);
  if (waf.detected) {
    log(
      `[crawl] WAF challenge detected (${waf.vendor}) for ${redactUrlsInText(finalUrl)} — skipping page`,
    );
    return {
      result: {
        url,
        finalUrl,
        depth,
        error: {
          code: CONTENT_BLOCKED,
          message: `WAF challenge: ${waf.vendor}`,
          suggestion: 'Try browser tier',
        },
      },
      newLinks: [],
      shouldContinue: true,
    };
  }

  // Check for soft-block (CAPTCHA, cookie wall, etc.)
  const softBlock = detectSoftBlock(html);
  if (softBlock.detected) {
    log(
      `[crawl] Soft block detected (${softBlock.type}) for ${redactUrlsInText(finalUrl)} — skipping page`,
    );
    return {
      result: {
        url,
        finalUrl,
        depth,
        error: {
          code: CONTENT_BLOCKED,
          message: `Soft block: ${softBlock.type}`,
          suggestion: 'Try browser tier with cookies',
        },
      },
      newLinks: [],
      shouldContinue: true,
    };
  }

  // Check content length
  if (html.length < 50) {
    log(
      `[crawl] Content too short (${html.length} chars) for ${redactUrlsInText(finalUrl)} — skipping`,
    );
    return {
      result: {
        url,
        finalUrl,
        depth,
        error: {
          code: CONTENT_TOO_SHORT,
          message: 'Page content too short',
          suggestion: 'Try browser tier',
        },
      },
      newLinks: [],
      shouldContinue: true,
    };
  }

  // Extract links for frontier
  const newLinks = extractLinks(html, finalUrl, sameDomain, seedUrl.host);

  // Validate and filter links (SSRF check happens in crawl loop before enqueue)
  const validLinks = [];
  for (const link of newLinks) {
    try {
      validateUrl(link, { allowPrivate: false, allowLocalhost: false });
      validLinks.push(link);
    } catch {
      // SSRF blocked — don't enqueue
    }
  }

  // Build result object
  const result = {
    url,
    finalUrl,
    depth,
    title: '',
    content: '',
    contentType: 'text/html',
    statusCode: 200,
    headers: includeHeaders ? headers : undefined,
    metadata: undefined,
    xhr: captureXhr ? [] : undefined,
  };

  // Extract title
  try {
    const $ = (await import('./lazy-deps.mjs')).getCheerio().load(html);
    result.title = $('title').first().text().trim() || '';
    // Extract metadata if requested
    if (includeMetadata) {
      result.metadata = extractMetadata($, finalUrl);
    }
  } catch {
    // Ignore metadata extraction errors
  }

  // Extract content for format
  if (format !== 'html') {
    const content = await extractReadable(html, finalUrl);
    result.content = content.textContent;
  } else {
    result.content = html;
  }

  // Check if we should continue
  const shouldContinue = watchState.results.length < maxPages;

  return { result, newLinks: validLinks, shouldContinue };
}

/**
 * Extract metadata from page (Open Graph, Twitter Cards, JSON-LD, microdata).
 * @param {CheerioStatic} $ - Cheerio instance
 * @param {string} url - Page URL
 * @returns {Object} Metadata object
 */
function extractMetadata($, url) {
  const metadata = { openGraph: {}, twitter: {}, jsonLd: [], microdata: [] };

  // Open Graph
  $('meta[property^="og:"]').each((_, el) => {
    const prop = $(el).attr('property');
    const content = $(el).attr('content');
    if (prop && content) metadata.openGraph[prop.replace('og:', '')] = content;
  });

  // Twitter Cards
  $('meta[name^="twitter:"]').each((_, el) => {
    const name = $(el).attr('name');
    const content = $(el).attr('content');
    if (name && content) metadata.twitter[name.replace('twitter:', '')] = content;
  });

  // JSON-LD
  $('script[type="application/ld+json"]').each((_, el) => {
    const content = $(el).html();
    if (content) {
      try {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object') metadata.jsonLd.push(parsed);
      } catch {
        // Ignore invalid JSON-LD
      }
    }
  });

  // Microdata
  $('[itemscope]').each((_, el) => {
    const item = {};
    $(el)
      .find('[itemprop]')
      .each((_, propEl) => {
        const prop = $(propEl).attr('itemprop');
        const value = $(propEl).attr('content') || $(propEl).text().trim();
        if (prop && value) item[prop] = value;
      });
    if (Object.keys(item).length > 0) metadata.microdata.push(item);
  });

  return metadata;
}

/**
 * Extract readable content using readability (worker thread).
 * @param {string} html - HTML content
 * @param {string} url - Page URL
 * @returns {Promise<{textContent: string, content: string}>}
 */
async function extractReadable(html, url) {
  // Import dynamically to avoid circular deps
  const { extractReadable: extract } = await import('./format.mjs');
  return extract(html, url);
}
