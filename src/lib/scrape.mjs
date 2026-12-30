// SPDX-License-Identifier: MIT
// ─── SCRAPE ORCHESTRATION ──────────────────────────────────────────────────
// Shared scrapeUrl used by HTTP handler, MCP server, and programmatic API.
// why: extracted from serve.mjs (P1-07) — lib modules must not import from server entry points.

import { validateUrl, redactUrl, assertProxyUrlSafe } from './ssrf.mjs';
import { getEnvProxy } from './proxy.mjs';
import { TIER_FETCH, autoEscalate, getRetryCount, assessFinalOutput } from './tier-decision.mjs';
import { VALID_FORMATS, normalizeTimeout, isBrowserTier } from './constants.mjs';
import { withRetry } from './retry.mjs';
import { formatOutput } from './format.mjs';
import { detectWaf } from './waf.mjs';
import { checkRobotsAndAiTxt } from './robots.mjs';
import {
  PagehaulError,
  SSRF_BLOCKED,
  INVALID_TIER,
  FORMAT_INVALID,
  DNS_LOOKUP_FAILED,
  CONTENT_BLOCKED,
  CONTENT_TOO_SHORT,
  ROBOTS_BLOCKED,
} from './errors.mjs';

/**
 * Scrape a URL through the tier engine and return formatted content.
 * Used by HTTP handler, MCP server, and programmatic API.
 * @param {string} url - URL to scrape (must pass SSRF validation)
 * @param {string} tier - Tier to use: 'ultralight' | 'light' | 'balanced' | 'heavy' | 'auto'
 * @param {string} format - Output format: 'markdown' | 'html' | 'json' | 'citation'
 * @param {object} [opts] - Additional options
 * @param {string} [opts.selector] - CSS selector to extract specific content
 * @param {string} [opts.proxy] - Proxy URL override
 * @param {boolean} [opts.captureXhr] - Capture XHR/fetch responses during browser scrape
 * @returns {Promise<{content: string, tier: string, waf: boolean, format: string, contentLength: number, elapsed: number, xhr?: object[]}>}
 */
async function scrapeUrl(
  url,
  tier,
  format,
  {
    selector,
    proxy,
    captureXhr,
    _jar,
    skipThrottle,
    timeout,
    tenantId,
    signal,
    checkRobots,
    tlsProfile,
    customHeaders,
  } = {},
) {
  const _startMs = Date.now();
  // Normalize scheme-less URLs: 'httpbin.org/html' → 'http://httpbin.org/html'
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
  // why: SSRF validation at the orchestration layer — both HTTP handler and MCP server
  // route through scrapeUrl, so one check covers all entry points.
  // SEC: validateUrl now throws DNS_LOOKUP_FAILED — catch and rethrow as SSRF_BLOCKED
  try {
    if (!(await validateUrl(url)))
      throw new PagehaulError(SSRF_BLOCKED, `URL blocked by SSRF protection — ${redactUrl(url)}`);
  } catch (err) {
    if (err?.code === DNS_LOOKUP_FAILED)
      throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: DNS failed — ${redactUrl(url)}`, {
        cause: err,
      });
    throw err;
  }
  // SEC-AUDIT: validate format BEFORE fetch — fail-fast prevents wasting
  // a full fetch+browser launch on invalid format from MCP/programmatic path.
  const validFormat = format || 'markdown';
  if (!VALID_FORMATS.includes(validFormat))
    throw new PagehaulError(
      FORMAT_INVALID,
      `Invalid format '${validFormat}' — use: ${VALID_FORMATS.join(', ')}`,
    );

  // Proxy privacy: resolve + validate proxy BEFORE any robots/ai.txt fetch so a
  // configured proxy is never bypassed (leaking the real IP on compliance checks).
  const proxyUrl = proxy || getEnvProxy(new URL(url).hostname);
  await assertProxyUrlSafe(proxyUrl);
  // why: normalize at the shared chokepoint — all 3 entry points route through
  // scrapeUrl, so the 100ms floor/120s clamp applies even where callers skip it
  // (MCP had no timeout param at all before this). Idempotent for the already-
  // normalized CLI/HTTP values. undefined stays undefined → per-tier defaults.
  const normalizedTimeout = timeout === undefined ? undefined : normalizeTimeout(timeout);

  // Compliance check: robots.txt + ai.txt — default on, opt-out via checkRobots: false.
  // Forwarded { proxy, timeout } so compliance fetches respect the same proxy and
  // timeout as the scrape itself (no real-IP leak, no dropped timeout).
  if (checkRobots !== false) {
    const result = await checkRobotsAndAiTxt(url, undefined, {
      proxy: proxyUrl,
      timeout: normalizedTimeout,
    });
    if (!result.allowed) {
      throw new PagehaulError(
        ROBOTS_BLOCKED,
        `Blocked by robots.txt or ai.txt: ${result.robotsState || 'disallowed'}, ${result.aiTxtState || 'disallowed'} — ${redactUrl(url)}`,
      );
    }
  }

  let html;
  // ponytail: XHR accumulator — populated by extractFromContext when captureXhr is set
  const xhrResults = captureXhr ? [] : undefined;
  const fetchOpts = {
    proxy: proxyUrl,
    captureXhr,
    xhrResults,
    _jar,
    skipThrottle,
    timeout: normalizedTimeout,
    signal,
    tlsProfile,
    customHeaders,
  };
  if (tier === 'auto') {
    html = await autoEscalate(url, fetchOpts, { tenantId, checkRobots });
  } else {
    const fetchFn = TIER_FETCH[tier];
    if (!fetchFn) throw new PagehaulError(INVALID_TIER, `Unknown tier: ${tier}`);
    const retries = getRetryCount(tier);
    html = await withRetry(() => fetchFn(url, fetchOpts), tier, retries);
  }
  // WAF detection: body-only (fetch functions return HTML, not headers)
  const waf = detectWaf(html);
  const _elapsed = Date.now() - _startMs;
  const diagnostics = {};
  const content = await formatOutput(html, url, validFormat, {
    selector,
    scrapeMeta: { tier, waf: waf.detected, elapsed: _elapsed },
    diagnostics,
  });
  // Outcome gate: challenge pages that survive conversion are caught here
  const gate = assessFinalOutput(content, { tier, selector, format: validFormat });
  if (!gate.ok) {
    const code = gate.reason === 'too-short' ? CONTENT_TOO_SHORT : CONTENT_BLOCKED;
    // M1: override default suggestion when already on browser tier —
    // "try --tier=balanced" is dishonest on balanced/heavy
    const isBrowser = isBrowserTier(tier);
    throw new PagehaulError(code, `Outcome gate: ${gate.reason}`, {
      suggestion: isBrowser
        ? "already on browser tier — the site may be blocking this client or the page needs JS that didn't render; retry later, use a proxy, or try a different URL"
        : undefined,
    });
  }
  const result = {
    content,
    tier,
    waf,
    format: validFormat,
    contentLength: html.length,
    elapsed: _elapsed,
  };
  if (xhrResults && xhrResults.length > 0) result.xhr = xhrResults;
  // why: format is consumer-chosen and markdown is the default, so an in-band JSON key cannot reach
  // most consumers. The HTTP lane returns this object verbatim; the MCP lane reads one more key.
  if (diagnostics.degraded) result.degraded = true;
  if (diagnostics.truncated) result.truncated = true;
  return result;
}

export { scrapeUrl };
