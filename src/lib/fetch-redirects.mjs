// SPDX-License-Identifier: MIT
// ─── REDIRECT FOLLOWING WITH SSRF VALIDATION ─────────────────────────────────────
// Follow redirect chain with per-hop SSRF validation.
// Shared by fetch tiers and robots/sitemap fetches.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { validateRedirectUrl, validateFinalUrl, redactUrl } from './ssrf.mjs';
import {
  PagehaulError,
  SSRF_BLOCKED,
  FETCH_FAILED,
  MAX_HOPS_EXCEEDED,
  WAF_BLOCKED,
  NOT_FOUND,
  UPSTREAM_ERROR,
  RATE_LIMITED,
} from './errors.mjs';
import { MAX_HOPS } from './constants.mjs';

// Headers that must not survive a cross-origin redirect — forwarding them would
// exfiltrate credentials or targeting state to a different host. `referer` is
// additionally stripped on https:// → http:// scheme downgrade in _hopHeaders.
const REDIRECT_STRIP_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'referer',
  'host',
]);

// Only these statuses are genuine redirects per RFC 7231 / RFC 7538. Everything
// else in the 3xx range (e.g. the obsolete 305/306) is treated as an error.
const REDIRECT_STATUSES = new Set([300, 301, 302, 303, 307, 308]);

/**
 * Build the header set for the next redirect hop: drops credentials on
 * cross-origin hops and `referer` on https:// → http:// scheme downgrade.
 * @param {Object<string,string>} headers - current hop headers
 * @param {string} fromUrl - URL being redirected from
 * @param {string} toUrl - redirect target URL
 * @returns {Object<string,string>} sanitized headers (new object; input untouched)
 */
function _hopHeaders(headers, fromUrl, toUrl) {
  const crossOrigin = new URL(fromUrl).origin !== new URL(toUrl).origin;
  const refererDowngrade = /^https:/i.test(fromUrl) && /^http:/i.test(toUrl);
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = String(k).toLowerCase();
    if (REDIRECT_STRIP_HEADERS.has(lk) && crossOrigin) continue;
    if (lk === 'referer' && refererDowngrade) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Follow redirect chain with per-hop SSRF validation.
 * Extracted so fetch.mjs and robots.mjs share the same redirect + SSRF logic.
 *
 * @param {string} startUrl
 * @param {Function} fetchFn - async (url) => Response — performs one HTTP fetch
 * @returns {Response} final non-redirect response
 */
export async function followRedirects(startUrl, fetchFn, initialHeaders = {}) {
  let currentUrl = startUrl;
  // mutable hop headers — cloned so the caller's object is never mutated and
  // refreshed per hop so credentials don't survive a cross-origin jump.
  let hopHeaders = { ...initialHeaders };
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const response = await fetchFn(currentUrl, hopHeaders);

    // Redirect handling — 304 Not Modified is NOT a redirect; return it as-is.
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      if (!location)
        throw new PagehaulError(
          FETCH_FAILED,
          `Redirect ${response.status} without Location header`,
        );
      let nextUrl;
      try {
        nextUrl = new URL(location, currentUrl).href;
      } catch {
        throw new PagehaulError(FETCH_FAILED, `Invalid redirect Location: ${redactUrl(location)}`);
      }
      if (!(await validateRedirectUrl(nextUrl))) {
        throw new PagehaulError(
          SSRF_BLOCKED,
          `SSRF blocked: redirect hop ${hop + 1} → ${redactUrl(nextUrl)}`,
        );
      }
      // ponytail: cancel redirect body — undici won't close socket until body is consumed/GC'd
      // Absorb (don't await-off) a rejecting cancel() so an async-canceling stream can't
      // crash the process with an unhandled rejection.
      try {
        await response.body?.cancel?.();
      } catch {
        /* best-effort */
      }
      const fromUrl = currentUrl;
      currentUrl = nextUrl;
      // sanitize hop headers so credentials don't cross origins and Referer
      // isn't sent when downgrading from https to http.
      hopHeaders = _hopHeaders(hopHeaders, fromUrl, currentUrl);
      continue;
    }

    // 304 Not Modified is not a redirect and not an error — return as-is
    if (response.status === 304) {
      return response;
    }

    if (!response.ok) {
      const _meta = { status: response.status, statusText: response.statusText };
      // FL-07: cap hostile statusText at 100 chars — family rule: all four sites
      const _capStatusText = (s) => String(s ?? '').slice(0, 100);
      if (response.status === 401) {
        throw new PagehaulError(
          FETCH_FAILED,
          `HTTP 401: authentication required (${redactUrl(currentUrl)})`,
          {
            meta: _meta,
            suggestion: 'the target requires login credentials — this is not a network problem',
          },
        );
      }
      if (response.status === 403) {
        throw new PagehaulError(WAF_BLOCKED, `HTTP 403: ${_capStatusText(response.statusText)}`, {
          meta: _meta,
        });
      }
      if (response.status === 404) {
        throw new PagehaulError(NOT_FOUND, `HTTP 404: ${_capStatusText(response.statusText)}`, {
          meta: _meta,
        });
      }
      if (response.status === 429) {
        // why: capture the raw header so the rate limiter can honor it instead of blind-doubling;
        // RATE_LIMITED classifies as 'rate-limit' so tier-decision jumps to the browser tier.
        _meta.retryAfter = response.headers.get('retry-after') || undefined;
        throw new PagehaulError(
          RATE_LIMITED,
          `HTTP 429: rate-limited by target (${redactUrl(currentUrl)})`,
          {
            meta: _meta,
            suggestion: 'target rate-limited — retry later or reduce request rate',
          },
        );
      }
      if (response.status >= 500) {
        throw new PagehaulError(
          UPSTREAM_ERROR,
          `HTTP ${response.status}: ${_capStatusText(response.statusText)}`,
          {
            meta: _meta,
          },
        );
      }
      throw new PagehaulError(
        FETCH_FAILED,
        `HTTP ${response.status}: ${_capStatusText(response.statusText)}`,
        {
          meta: _meta,
        },
      );
    }

    // SSRF: final URL check — catch DNS failures (treat as blocked redirect)
    try {
      if (response.url && response.url !== startUrl && !(await validateFinalUrl(response.url))) {
        throw new PagehaulError(
          SSRF_BLOCKED,
          `SSRF blocked: redirected to ${redactUrl(response.url)}`,
        );
      }
    } catch (err) {
      if (err?.code === 'DNS_LOOKUP_FAILED') {
        throw new PagehaulError(
          SSRF_BLOCKED,
          `SSRF blocked: redirect DNS failed — ${redactUrl(response.url)}`,
          { cause: err },
        );
      }
      throw err;
    }

    return response;
  }
  throw new PagehaulError(MAX_HOPS_EXCEEDED, `Too many redirects (>${MAX_HOPS})`);
}
