// SPDX-License-Identifier: MIT
// ─── TIER 0: ULTRALIGHT ──────────────────────────────────────────────────────────
// impit anti-detection HTTP, ~30MB RAM.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { fetchLight } from './fetch-light.mjs';
import { followRedirects } from './fetch-redirects.mjs';
import { _readBodyWithLimit, _maxBytes, MAX_HTTP_BODY_SIZE } from './fetch-body.mjs';
import { _withProxyFallback } from './fetch-transport.mjs';
import { validateFinalUrl, validateUrl, redactUrl } from './ssrf.mjs';
import { getTlsProfile } from './tls-fingerprint.mjs';
import { PagehaulError, TIMEOUT_ERROR, SSRF_BLOCKED, INVALID_URL } from './errors.mjs';
import { IMPERSONATE_PROFILES, HTTP_ULTRALIGHT_TIMEOUT_MS } from './constants.mjs';
import { _getImpitClient, _nextImpitProfile, _resetImpitProfileIndex } from './fetch-agents.mjs';
import {
  setCookies,
  getCookies,
  throttleRequest,
  COOKIE_JAR_ENABLED,
  _cookieJar,
} from './fetch-cookies.mjs';

// why: warn once per process on the first tier-0 degrade, so a 100-page crawl
// prints the signal once instead of silently poisoning domain-intel on every hit.
let _warnedImpitMissing = false;

// why: impit v0.14.3 has no AbortSignal API — external signals (MCP timeout via
// mcp-protocol _withTimeout, watch-mode SIGINT) can't cancel tier 0 natively.
// Race the impit work against the signal so --timeout/SIGINT fire on tier 0 like
// they do on light. The loser (impit) keeps running until its internal timeout;
// that residual is accepted until upstream adds signal support. No signal →
// promise passes through unchanged. Rejection uses signal.reason (DOMException
// AbortError by default) so the existing AbortError/TimeoutError catches wrap it
// as PagehaulError(TIMEOUT_ERROR) — the family contract, no new error shape.
function _raceSignal(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

/** Tier 0: impit anti-detection HTTP, ~30MB RAM. @returns {Promise<string>} Raw HTML */
export async function fetchUltraLight(url, options = {}) {
  return _withProxyFallback(_fetchUltraLightImpl, url, options);
}

/** Internal implementation — called with or without proxy for fallback. */
async function _fetchUltraLightImpl(url, options = {}) {
  // Tier 1 puts the `new URL` parse before `validateUrl`; tier 0 matches so a
  // malformed URL throws INVALID_URL instead of SSRF_BLOCKED (pure parse, no network).
  let hostname;
  try {
    hostname = new URL(url).hostname;
  } catch {
    throw new PagehaulError(INVALID_URL, `Invalid URL: ${redactUrl(url)}`);
  }
  // SSRF: validate initial URL before any network activity — catches IP addresses
  // that resolveAndPin might skip (impit resolves DNS independently).
  if (!(await validateUrl(url))) {
    throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: ${redactUrl(url)}`);
  }
  // SEC-AUDIT: per-request cookie jar isolation — prevents cross-user leakage in server mode.
  // Server mode: each request gets its own jar via opts._jar (set by serve-handlers).
  // CLI mode: opts._jar is undefined → falls back to process-global _cookieJar.
  const fetchOpts = { ...options };
  if (!fetchOpts._jar && COOKIE_JAR_ENABLED) fetchOpts._jar = _cookieJar;
  const jar = fetchOpts._jar;
  await throttleRequest(hostname, fetchOpts?.skipThrottle);

  const storedCookies = getCookies(hostname, jar);
  const headers = {};
  if (storedCookies) headers['Cookie'] = storedCookies;

  // TLS Impersonation (Task 1): options.impersonate maps to impit profile.
  // Omit browser when unset to preserve impit's native default for backward compatibility.
  const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
  // impit handles its own internal timeout; external signals are raced in below
  // (impit has no AbortSignal API in v0.14.3 — see _raceSignal).
  let impersonateProfile;
  if (options.impersonate) {
    const mapped = IMPERSONATE_PROFILES[options.impersonate];
    if (mapped && mapped !== 'auto') {
      impersonateProfile = mapped;
    } else if (options.impersonate === 'auto') {
      impersonateProfile = 'chrome124';
    } else {
      // Invalid profile — fall back to default without echoing attacker-controlled input.
      console.error('[pagehaul] Unknown impersonate profile — using default');
      impersonateProfile = 'chrome124';
    }
  } else if (options.tlsProfile) {
    // why: tier-decision.mjs sets options.tlsProfile from the advisor's learned per-domain pick,
    // but nothing in tier 0 read it — the learned fingerprint was computed and discarded.
    // transport.mjs is deleted, so the cycle is broken — static import is safe now.
    const learned = getTlsProfile(options.tlsProfile);
    if (learned?.impitProfile) impersonateProfile = learned.impitProfile;
  } else if (options.randomizeProfile) {
    impersonateProfile = _nextImpitProfile();
  }
  const impitOpts = {
    timeout,
    followRedirects: false,
  };
  if (impersonateProfile) impitOpts.browser = impersonateProfile;
  // ponytail: pass full credentials to proxy client; redactUrl handles logging
  if (options.proxy) impitOpts.proxyUrl = options.proxy;
  // SEC-AUDIT: DNS rebinding TOCTOU — impit resolves DNS independently.
  // No custom resolver API available in impit (v0.14.3). Accept no fix until
  // upstream adds DNS pinning or custom lookup support. See SECURITY.md § DNS Rebinding.
  const impit = await _getImpitClient(impitOpts);
  // why: tier 0 is optional — impit has no Android prebuild, so on those installs
  // getImpit() returns null. Fall through to tier 1 (fetchLight) rather than
  // crashing at module load. The PUBLIC fetchLight is called, not _fetchLightImpl,
  // because fetchLight = _withProxyFallback(_fetchLightImpl, …) — calling the private
  // impl directly would drop the proxy retry this URL has already paid for.
  if (!impit) {
    if (!_warnedImpitMissing) {
      _warnedImpitMissing = true;
      console.error(
        '[pagehaul] impit native bindings unavailable — tier 0 (anti-detection ' +
          'TLS fingerprint) is degraded to tier 1 (plain fetch). Targets see your ' +
          'real TLS fingerprint.',
      );
    }
    return fetchLight(url, options);
  }

  // why V1: wrap impit's abort/timeout in TIMEOUT_ERROR — the light tier wraps
  // its fetches; without this, tier 0 leaks impit's raw "Request timeout (N ms)
  // exceeded" past the [CODE] message. Suggestion: contract AI agents parse.
  let response;
  try {
    response = await _raceSignal(
      followRedirects(url, (u) => impit.fetch(u, { headers })),
      options.signal,
    );
  } catch (err) {
    // why: impit may throw TimeoutError for connection resets (not just timeouts).
    // Check transport classifier FIRST — if it's a transport error (ECONNRESET, etc.),
    // wrap as FETCH_FAILED, not TIMEOUT_ERROR.
    const { _normalizeTransportError } = await import('./fetch-transport.mjs');
    const transportInfo = _normalizeTransportError(err);
    if (transportInfo.code !== null) {
      const { _wrapTransportError } = await import('./fetch-transport.mjs');
      throw _wrapTransportError(err);
    }
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    // why F8: non-timeout transport failures previously leaked RAW (bestbuy's
    // ~400-char uncoded hyper_util dump — no [CODE] prefix), breaking the
    // [CODE] message. Suggestion: contract AI agents parse.
    const { _wrapTransportError } = await import('./fetch-transport.mjs');
    throw _wrapTransportError(err) ?? err;
  }
  // SEC: post-fetch DNS rebinding check — defense-in-depth. impit resolves DNS
  // independently (no custom resolver API), so a TOCTOU gap remains between
  // initial validateUrl and impit.connect(). This catches the final URL.
  try {
    if (response.url && !(await validateFinalUrl(response.url))) {
      throw new PagehaulError(SSRF_BLOCKED, `SSRF blocked: final URL ${redactUrl(response.url)}`);
    }
  } catch (err) {
    if (err?.code === 'DNS_LOOKUP_FAILED') {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `SSRF blocked: final URL DNS failed — ${redactUrl(response.url)}`,
        { cause: err },
      );
    }
    throw err;
  }
  // why V1 (cont): body read inside try — same trickle-body rationale as the
  // light tier's wrap; impit timeouts can fire mid-body too.
  try {
    const body = await _raceSignal(
      _readBodyWithLimit(response, _maxBytes(options)),
      options.signal,
    );
    // ponytail: persist Set-Cookie for jar continuity across requests (mirrors tier 1).
    setCookies(hostname, response.headers.getSetCookie?.() || null, jar);
    return body;
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    // why impit TimedOut: impit's Rust body decode surfaces timeout as a plain
    // Error embedding "reqwest::Error { kind: Body, source: TimedOut }" —
    // none of the standard names above match, so it leaked raw past V1's wrap
    // (found by the taxonomy family pin with a FLUSHED partial body, which the
    // old unflushed /hang-body route never reached).
    if (/source: TimedOut/.test(err?.message || '')) {
      const timeout = Number(options.timeout) || HTTP_ULTRALIGHT_TIMEOUT_MS;
      throw new PagehaulError(TIMEOUT_ERROR, `Request timed out after ${timeout}ms`, {
        cause: err,
      });
    }
    const { _wrapTransportError } = await import('./fetch-transport.mjs');
    throw _wrapTransportError(err) ?? err; // why F8: coded, never raw (same as connect)
  }
}

export { _resetImpitProfileIndex };
