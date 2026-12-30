// SPDX-License-Identifier: MIT
// ─── SHARED RAW FETCH (non-HTML resources) ────────────────────────────────────────
// Fetch a non-HTML resource (robots.txt, sitemap.xml) through the same
// proxy/redirect/timeout machinery as the scrape tiers — WITHOUT the HTML
// processing fetchLight applies (Readability prefixes, cookie jar, UA rotation,
// throttling are all wrong for one-shot metadata fetches).
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { validateUrl, redactUrl } from './ssrf.mjs';
import { followRedirects } from './fetch-redirects.mjs';
import { buildProxyFetchOpts } from './fetch-agents.mjs';
import {
  PagehaulError,
  TIMEOUT_ERROR,
  DNS_LOOKUP_FAILED,
  SSRF_BLOCKED,
  FETCH_FAILED,
} from './errors.mjs';
import { withRetry } from './retry.mjs';
import { _wrapTransportError } from './fetch-transport.mjs';

/**
 * Fetch a non-HTML resource (robots.txt, sitemap.xml) through the same
 * proxy/redirect/timeout machinery as the scrape tiers — WITHOUT the HTML
 * processing fetchLight applies (Readability prefixes, cookie jar, UA rotation,
 * throttling are all wrong for one-shot metadata fetches).
 * why V4+V5: robots.mjs used raw fetch() — proxy users got silently ignored
 * (ProxyAgent LRU never attached), no retry, and no coded errors. Reusing the
 * tier machinery here means a proxy config fix lands in one place.
 * @param {string} url - URL to fetch (SSRF-validated here AND per redirect hop)
 * @param {Object} [options] - { proxy, timeout (ms, default 10000), maxBytes (default 2MB), retries (default 2) }
 * @returns {Promise<string>} raw body text — NEVER passed through Readability
 * @throws {PagehaulError} coded errors on timeout/blocked/oversize (TIMEOUT_ERROR,
 *   SSRF_BLOCKED, ROBOTS_BODY_TOO_LARGE via maxBytes, FETCH_FAILED)
 */
export async function fetchRaw(url, options = {}) {
  // why validate HERE, not only at callers: followRedirects validates every hop
  // AFTER the first, so the entry URL was the one unvalidated request. All three
  // current callers (robots.mjs x2, cli-handlers.mjs x1) pre-validate, so this is
  // redundant today — and deliberately so. This is a fetch primitive: the next caller
  // that forgets validateUrl gets an SSRF hole with no test to catch it, because the
  // hole is a missing line, not a wrong one. The extra lookup is a DNS_CACHE hit
  // (5s TTL) for every current caller, so the redundancy is free.
  // why OUTSIDE the try: a DNS_LOOKUP_FAILED throw must not be swallowed into FETCH_FAILED.
  if (!(await validateUrl(url))) {
    throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: ${redactUrl(url)}`);
  }
  const timeout = Number(options.timeout) || 10_000;
  const maxBytes = Number(options.maxBytes) || 2_000_000;
  // why retries=0 default: metadata probes (robots/sitemap) previously used bare
  // fetch() — single-shot. Retrying a 404 robots.txt or a redirect loop 2× adds
  // latency without value and breaks single-shot call-count contracts in tests.
  const retries = Number.isFinite(Number(options.retries)) ? Number(options.retries) : 0;
  // why timeout wrap: same contract as the tiers — AI agents parse [TIMEOUT_ERROR]
  // programmatically; raw AbortError from slow robots.txt targets breaks the
  // [CODE] message. Suggestion: contract.
  const _oneAttempt = async () => {
    const fetchOpts = buildProxyFetchOpts(options.proxy, timeout);
    let response;
    try {
      response = await followRedirects(
        url,
        (u, hopHeaders) => fetch(u, { ...fetchOpts, headers: hopHeaders }),
        fetchOpts.headers,
      );
    } catch (err) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
        throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
          cause: err,
        });
      }
      // why DNS wrap: undici surfaces fetch-time DNS failure as bare TypeError
      // with cause.code=ENOTFOUND. validateUrl normally codes DNS first
      // (SSRF_BLOCKED) — this covers the bypass/TOCTOU window where the URL
      // validated but resolution failed at fetch time. DNS_LOOKUP_FAILED (not
      // TIMEOUT_ERROR) keeps the taxonomy honest; its default suggestion already
      // matches this case, so no override.
      if (err?.cause?.code === 'ENOTFOUND' || err?.cause?.code === 'EAI_AGAIN') {
        throw new PagehaulError(DNS_LOOKUP_FAILED, `DNS lookup failed — ${redactUrl(url)}`, {
          cause: err,
        });
      }
      throw _wrapTransportError(err) ?? err; // why F8: coded, never raw (same as body read)
    }
    // why NOT fetchLight's _readBodyWithLimit: robots/sitemap bodies are metadata,
    // not page content — the caller's cap (2MB robots cap, 256B probe snippet)
    // is the security boundary. Streaming reader caps mid-read, before buffering.
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > maxBytes) {
      // Absorb a rejecting cancel() so an async-canceling stream can't crash the
      // process with an unhandled rejection (same class of bug pinned in
      // fetch-redirects: body.cancel() must be awaited + caught).
      try {
        await response.body?.cancel?.();
      } catch {
        /* best-effort — stream may already be errored/closed */
      }
      throw new PagehaulError(
        FETCH_FAILED,
        `Response too large: ${contentLength}B (max ${maxBytes}B)`,
      );
    }
    const reader = response.body?.getReader?.();
    if (!reader) return await response.text(); // non-ReadableStream (test mocks)
    const chunks = [];
    let totalBytes = 0;
    // why body read inside the SAME wrap: a server that flushes headers + a
    // partial chunk then stalls fires the abort mid-reader — the connect-phase
    // try/catch above doesn't cover it (found by the taxonomy pin, V1 residue).
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.length;
        if (totalBytes > maxBytes) {
          // await + catch cancel() so an async-rejecting cancel can't surface as an
          // unhandled rejection (same class of bug pinned in fetch-redirects).
          try {
            await reader.cancel();
          } catch {
            /* best-effort — stream may already be errored/closed */
          }
          throw new PagehaulError(FETCH_FAILED, `Response body exceeded ${maxBytes}B during read`);
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
        throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
          cause: err,
        });
      }
      // why F8: the mid-read PagehaulError(oversize) above must pass through
      // UNWRAPPED — it classifies non-transport (PagehaulError codes), so the
      // helper rethrows it untouched instead of double-wrapping.
      throw _wrapTransportError(err) ?? err;
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  };
  return withRetry(_oneAttempt, 'light', retries);
}
