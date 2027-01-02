// SPDX-License-Identifier: MIT
// ─── TIER 1: LIGHT ───────────────────────────────────────────────────────────────
// native fetch(), ~57-108MB RAM. Fastest for static HTML.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { followRedirects } from './fetch-redirects.mjs';
import { _readBodyWithLimit, _maxBytes } from './fetch-body.mjs';
import { _withProxyFallback, _wrapTransportError } from './fetch-transport.mjs';
import { getUndiciAgent } from './lazy-deps.mjs';
import { redactUrl, resolveAndPin, validateHeader, validateUrl } from './ssrf.mjs';
import {
  PagehaulError,
  TIMEOUT_ERROR,
  INVALID_URL,
  SSRF_BLOCKED,
  DNS_LOOKUP_FAILED,
} from './errors.mjs';
import { DEFAULT_USER_AGENT, getHonestUA, matchUAVersion, randomUA, UAS } from './ua.mjs';
import { deriveClientHints } from './fetch-hints.mjs';
import {
  setCookies,
  getCookies,
  throttleRequest,
  COOKIE_JAR_ENABLED,
  _cookieJar,
} from './fetch-cookies.mjs';
import { HTTP_LIGHT_TIMEOUT_MS } from './constants.mjs';
import { _getUndiciAgent, buildProxyFetchOpts } from './fetch-agents.mjs';
import * as net from 'node:net';

/** Tier 1: native fetch(), ~57-108MB RAM. Fastest for static HTML. @returns {Promise<string>} Raw HTML */
export function fetchLight(url, options = {}) {
  return _withProxyFallback(_fetchLightImpl, url, options);
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchLightImpl(url, options = {}) {
  let hostname;
  try {
    hostname = new URL(url).hostname;
  } catch {
    throw new PagehaulError(INVALID_URL, `Invalid URL: ${redactUrl(url)}`);
  }
  // SSRF: validate initial URL before any network activity — catches IP addresses
  // that _buildDispatcher skips (resolveAndPin only runs for domain names).
  if (!(await validateUrl(url))) {
    throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: ${redactUrl(url)}`);
  }
  // TLS client profile (Task 1): for native fetch, apply TLS fingerprint via undici Agent
  // Note: full fingerprint coherence requires Node 22+ with custom TLS context; for now
  // we apply matching Client Hints headers. impit (Tier 0) provides full fingerprint.
  // Select UA based on tlsProfile
  let ua;
  if (options.tlsProfile && options.tlsProfile !== 'auto') {
    const profile = options.tlsProfile;
    // Map tlsProfile to appropriate UA
    if (profile.startsWith('firefox')) {
      // Use a Firefox UA for firefox profiles
      // why: drawn from the shared UAS pool, not an inline list — 9 Firefox UAs spanning
      // 4 Android + 5 desktop across rv 125–128, instead of 3 desktop-only strings pinned
      // to 128.0. One UA source of truth.
      ua = UAS.filter((u) => /Firefox/i.test(u));
      ua = ua[Math.floor(Math.random() * ua.length)];
    } else if (profile.startsWith('safari') || profile === 'ios') {
      // Use Safari UA for safari/ios profiles
      // why: the Safari filter MUST exclude Chrome (Chrome UAs embed "Safari/537.36") and
      // Firefox, or a Safari-tlsProfile request sends a Chromium UA.
      ua = UAS.filter((u) => /Safari/i.test(u) && !/Chrome/i.test(u) && !/Firefox/i.test(u));
      ua = ua[Math.floor(Math.random() * ua.length)];
    } else {
      // Chrome profile is an explicit impersonation request — always a Chrome UA
      // (Client Hints are derived from it); --no-rotate-ua pins the fixed one.
      const chromeUas = UAS.filter((u) => u.includes('Chrome') && !u.includes('Edg/'));
      const randomChromeUa = chromeUas[Math.floor(Math.random() * chromeUas.length)];
      ua =
        options.rotateUA === false
          ? matchUAVersion(DEFAULT_USER_AGENT)
          : matchUAVersion(randomChromeUa);
    }
  } else {
    ua = options.rotateUA ? matchUAVersion(randomUA()) : getHonestUA();
  }
  // SEC-AUDIT: per-request cookie jar isolation — prevents cross-user leakage in server mode.
  // Server mode: each request gets its own jar via opts._jar (set by serve-handlers).
  // CLI mode: opts._jar is undefined → falls back to process-global _cookieJar.
  // Copy options to avoid mutating caller's object.
  const opts = { ...options };
  if (!opts._jar && COOKIE_JAR_ENABLED) opts._jar = _cookieJar;
  const jar = opts._jar;
  await throttleRequest(hostname, opts?.skipThrottle);
  const baseHeaders = {
    'User-Agent': ua,
    Accept: 'text/markdown, text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br',
    ...deriveClientHints(ua),
  };
  const storedCookies = getCookies(hostname, jar);
  if (storedCookies) baseHeaders['Cookie'] = storedCookies;

  const timeout = Number(opts.timeout) || HTTP_LIGHT_TIMEOUT_MS;
  // Combine external signal (e.g., from MCP timeout) with internal timeout signal
  const externalSignal = opts.signal;
  const timeoutSignal = AbortSignal.timeout(timeout);
  const combinedSignal = externalSignal
    ? AbortSignal.any([externalSignal, timeoutSignal])
    : timeoutSignal;
  // why: use buildProxyFetchOpts as base for signal + proxy handling parity with fetchRaw.
  // Then add light-tier headers (UA rotation, client hints, cookies) on top.
  const fetchOpts = buildProxyFetchOpts(opts.proxy, timeout);
  // INC-37: validate customHeaders before forwarding — CRLF injection in a header
  // name/value would reach undici and could smuggle headers. Single chokepoint
  // covering CLI + HTTP + MCP (CLI pre-validates at scrape.mjs:353-356; this is
  // defense-in-depth and a no-op for already-validated headers).
  if (opts.customHeaders) {
    for (const [name, value] of Object.entries(opts.customHeaders)) {
      validateHeader(name, value);
    }
  }
  fetchOpts.headers = { ...fetchOpts.headers, ...baseHeaders, ...opts.customHeaders };
  fetchOpts.keepalive = true;
  // why: signal last — a later spread must never override the timeout (FL-12).
  // If externalSignal exists, use combinedSignal; otherwise keep buildProxyFetchOpts's timeoutSignal.
  if (externalSignal) fetchOpts.signal = combinedSignal;

  // SEC: DNS rebinding mitigation — resolveAndPin validates AND pins the IP,
  // closing the TOCTOU window where undici re-resolves independently.
  // Proxy path: ProxyAgent handles its own DNS — pinning applies to direct-connect only.
  // ponytail: impit path (tier 0) has no custom-resolver API — residual rebinding window
  // accepted (removing impit = perf regression; pinning everything = dropping tier 0).
  // Performance (Task 2): use shared undici Agent for connection reuse when no proxy.
  const _buildDispatcher = async (u) => {
    // why not `instanceof ProxyAgent`: naming the class here loads all of undici on
    // every unpinned direct fetch — the exact cost this defers. Constructor name is the
    // discriminator this file already uses to recognise a proxy dispatcher (see the
    // close() guards below), it is `undefined`-safe, and it cannot throw the TypeError
    // that `instanceof null` raised on an install without undici.
    if (fetchOpts.dispatcher?.constructor?.name === 'ProxyAgent') return fetchOpts.dispatcher;
    // Skip DNS pinning for IP address hostnames — no DNS lookup occurs, so no TOCTOU risk.
    // This also avoids SSRF bypass issues in test environments where NODE_ENV=test.
    // Return undefined to use undici's default global dispatcher (same as fetchRaw).
    const urlObj = new URL(u);
    // why: URL.hostname keeps brackets for IPv6 literals ("[::1]"), so strip
    // them before net.isIP — the bracket-free form is what net.isIP parses, and
    // IPv6 literals keep the no-DNS fast path. A single-label hex hostname
    // (dead, cafe, beef, deadbeef) is NOT an IP and must fall through to
    // resolveAndPin — the old hex regex misclassified it and skipped pinning,
    // leaving a DNS-rebinding TOCTOU window.
    const ipHost = urlObj.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(ipHost) !== 0) {
      return undefined;
    }
    const pin = await resolveAndPin(u);
    if (!pin.ok) throw new PagehaulError(SSRF_BLOCKED, `URL blocked by SSRF — ${redactUrl(u)}`);
    if (!pin.ip) {
      // No pinning needed — use shared agent for connection reuse
      return _getUndiciAgent();
    }
    const ip = pin.ip;
    const family = pin.family || 4; // default to IPv4 if family not provided
    const Agent = getUndiciAgent();
    return new Agent({
      connections: 50,
      keepAliveTimeout: 30_000,
      keepAliveMaxTimeout: 60_000,
      connect: {
        lookup: (hostname, opts, cb) => {
          cb(null, [{ address: ip, family }]);
        },
      },
    });
  };

  let response;
  try {
    response = await followRedirects(
      url,
      async (u, hopHeaders) => {
        // why: close previous dispatcher to release connection pool before reassigning.
        // ProxyAgent handles its own DNS — only close custom Agent instances.
        // Don't close the shared undici Agent — it's meant to be reused across requests.
        const prev = fetchOpts.dispatcher;
        const sharedAgent = _getUndiciAgent();
        if (
          prev &&
          typeof prev.close === 'function' &&
          !(prev.constructor?.name === 'ProxyAgent') &&
          prev !== sharedAgent
        ) {
          prev.close();
        }
        // why: a ProxyAgent must SURVIVE the hop reassignment — _buildDispatcher
        // recognises it by constructor name and returns it as-is, so a proxied
        // redirect keeps using the proxy. Wiping it here would silently reconnect
        // DIRECT and leak the real client IP (P0). Non-ProxyAgent dispatchers are
        // still reset so an IP-literal target can never leave a closed pinned Agent
        // behind (UND_ERR_CLOSED).
        if (prev?.constructor?.name !== 'ProxyAgent') {
          fetchOpts.dispatcher = undefined;
        }
        const dispatcher = await _buildDispatcher(u);
        fetchOpts.dispatcher = dispatcher;
        // hopHeaders carries per-hop sanitized credentials (see followRedirects) —
        // use it as the authoritative header set so cross-origin redirects drop
        // Authorization/Cookie/Proxy-Authorization and https→http drops Referer.
        fetchOpts.headers = { ...hopHeaders };
        return fetch(u, fetchOpts);
      },
      fetchOpts.headers,
    );
  } catch (err) {
    // why: the per-hop dispatcher assigned by the last _buildDispatcher would leak
    // keep-alive sockets when followRedirects throws (SSRF block, DNS failure,
    // redirect loop) — the body-read finally never runs on this path. Close only
    // non-shared, non-ProxyAgent dispatchers (the LRU-owned ones).
    const hopDispatcher = fetchOpts.dispatcher;
    const sharedAgent = _getUndiciAgent();
    if (
      hopDispatcher &&
      typeof hopDispatcher.close === 'function' &&
      hopDispatcher.constructor?.name !== 'ProxyAgent' &&
      hopDispatcher !== sharedAgent
    ) {
      hopDispatcher.close();
    }
    fetchOpts.dispatcher = undefined;
    // why: match fetchRaw's simpler timeout detection — direct properties only.
    // Undici surfaces AbortError/TimeoutError directly on the error, not nested in cause.
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      const timeout = Number(opts.timeout) || HTTP_LIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    // why DNS wrap: undici surfaces fetch-time DNS failure as bare TypeError
    // with cause.code=ENOTFOUND/EAI_AGAIN — validateUrl normally catches DNS first
    // (SSRF_BLOCKED) — this covers the bypass/TOCTOU window.
    if (err?.cause?.code === 'ENOTFOUND' || err?.cause?.code === 'EAI_AGAIN') {
      throw new PagehaulError(DNS_LOOKUP_FAILED, `DNS lookup failed — ${redactUrl(url)}`, {
        cause: err,
      });
    }
    // why F8: coded, never raw — _wrapTransportError returns null for non-transport
    // (our-code bugs rethrow unmasked). Same pattern as fetchRaw body-read catch.
    throw _wrapTransportError(err) ?? err;
  }
  // ponytail: key Set-Cookie under the final post-redirect host; fail closed when the
  // final URL is absent or unparseable (data:/file:/about:) — never fall back to the
  // pre-redirect hostname for a truthy but bad URL.
  let finalHost;
  if (!response.url) {
    finalHost = hostname;
  } else {
    try {
      finalHost = new URL(response.url).hostname || null;
    } catch {
      finalHost = null;
    }
  }
  if (finalHost) {
    setCookies(finalHost, response.headers.getSetCookie?.() || null, jar);
  }
  // SEC-AUDIT: body read inside try so AbortError from slow targets is also wrapped as TIMEOUT_ERROR.
  // Without this, a server that sends headers quickly then trickles body would leak a raw AbortError.
  let text;
  try {
    try {
      text = await _readBodyWithLimit(response, _maxBytes(opts));
    } catch (err) {
      // why: match fetchRaw's simpler timeout detection — direct properties only.
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
        const timeout = Number(opts.timeout) || HTTP_LIGHT_TIMEOUT_MS;
        throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
          cause: err,
        });
      }
      // why F8: the mid-read PagehaulError(oversize) above must pass through
      // UNWRAPPED — it classifies non-transport (PagehaulError codes), so the
      // helper rethrows it untouched instead of double-wrapping. Same as fetchRaw.
      throw _wrapTransportError(err) ?? err;
    }
  } finally {
    // SECURITY: close pinned Agent — undici Agent holds keep-alive sockets;
    // per-fetch Agents without close() leak fds across long crawl/server lifetime.
    // Close AFTER _readBodyWithLimit so the body stream isn't left reading off a
    // closed socket. Don't close the shared undici Agent or a ProxyAgent (LRU-managed).
    const d = fetchOpts.dispatcher;
    const sharedAgent = _getUndiciAgent();
    if (
      d &&
      typeof d.close === 'function' &&
      !(d.constructor?.name === 'ProxyAgent') &&
      d !== sharedAgent
    ) {
      d.close();
    }
  }
  // ponytail: \x00 prefixes — native content types skip Readability+Turndown pipeline.
  // text/plain (llms.txt) passes through untouched (turndown corrupts underscores in URLs).
  // application/json gets fenced as a code block, not parsed as HTML.
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('text/markdown') || ct.includes('text/x-markdown')) {
    return '\x00MD:' + text;
  }
  if (ct.includes('text/plain')) {
    return '\x00TX:' + text;
  }
  if (ct.includes('application/json')) {
    return '\x00JS:' + text;
  }
  return text;
}
