// SPDX-License-Identifier: MIT
// ─── TRANSPORT ERROR CLASSIFIER & WRAPPER ────────────────────────────────────────
// Shared transport error handling for all fetch tiers.
// Extracted from fetch.mjs per Ponytail decomposition (Task 9).

import { redactUrlsInText } from './ssrf.mjs';
import { PagehaulError, FETCH_FAILED } from './errors.mjs';

// why: dead proxies arrive uncoded (impit Rust Error) or cause-coded (undici
// TypeError) — the old err.code-only gate matched neither shape, so the documented
// fallback never fired on either HTTP tier (F22, v4 campaign). One shared classifier
// is the chokepoint every catch site consumes (family rule — Task 4 extends it).
// Recorded shapes (tests/live-results/phase2-v4-batteries.jsonl):
//   impit:  Error with no .code — "Failed to connect to the server. Reason: hyper_util::
//           client::legacy::Error( Connect, ConnectError( "tcp connect error", 127.0.0.1:9,
//           Os { code: 111, kind: ConnectionRefused, message: \"Connection refused\", } ), )"
//   undici: bare TypeError "fetch failed" with the real errno at err.cause.code
// PagehaulError codes (FETCH_FAILED on non-2xx, TIMEOUT_ERROR, DNS_LOOKUP_FAILED) are
// deliberately NOT transport — a non-2xx through a proxy must never trigger a
// proxy-less retry (SEC-047: double-fetch + real-IP exposure on HTTP errors).
const _TRANSPORT_ERRNO_RE = /\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND)\b/;
const _TRANSPORT_TEXT_RE =
  /source: TimedOut|error sending request|connect timeout|Failed to connect to the server|tcp connect error|hyper_util|bad port|ConnectionReset|ConnectionRefused|ConnectionAborted|ConnectionTimedOut|RemoteProtocolError|os error 10061|actively refused/i;
// Rust Os kinds embedded in impit dumps → Node errno names
const _RUST_KIND_ERRNOS = {
  ConnectionRefused: 'ECONNREFUSED',
  TimedOut: 'ETIMEDOUT',
  ConnectionReset: 'ECONNRESET',
  ConnectionAborted: 'ECONNABORTED',
  HostUnreachable: 'EHOSTUNREACH',
  NetworkUnreachable: 'ENETUNREACH',
};

/**
 * Classify an error as transport-level or not.
 * Returns { code, message } — code is null for non-transport errors (caller rethrows as-is, never masks).
 */
export function _normalizeTransportError(err) {
  if (!err || typeof err !== 'object') return { code: null, message: String(err) };
  const rawMessage = err.message ?? String(err);
  const message = redactUrlsInText(rawMessage);
  const direct = err.code ?? err.cause?.code;
  if (typeof direct === 'string') {
    if (_TRANSPORT_ERRNO_RE.test(direct)) return { code: direct, message };
    // undici's own family (UND_ERR_CONNECT_TIMEOUT, UND_ERR_SOCKET, …) is transport by definition
    if (direct.startsWith('UND_ERR_')) return { code: direct, message };
  }
  // SEC-047: coded PagehaulErrors (WAF_BLOCKED, NOT_FOUND, SSRF_BLOCKED, …) are
  // non-transport HTTP-status errors and must NOT be reclassified by the message
  // scan — a hostile 'HTTP 403: ECONNREFUSED' statusText must not trigger a
  // proxy-less retry that shows the target the real IP. FETCH_FAILED is the single
  // exception: it wraps a real transport error whose errno lives in .message, so
  // the scan below still applies to it.
  if (err instanceof PagehaulError && direct !== FETCH_FAILED) return { code: null, message };
  // why cause scan: undici's envelope message is the info-free "fetch failed" —
  // the transport signature ("bad port", "connect ECONNREFUSED …") can live one
  // cause deep with no .code anywhere (v4 probe: port-9 "bad port"). Also lets the
  // proxy gate classify T4-wrapped FETCH_FAILEDs (message carries the errno) so
  // the F22 fallback fires; HTTP-status messages carry no transport signature,
  // so 403/404 PagehaulErrors stay non-transport (SEC-047 holds).
  const msgText = `${rawMessage} ${err.cause?.message ?? ''}`;
  const errnoMatch = msgText.match(_TRANSPORT_ERRNO_RE);
  if (errnoMatch) return { code: errnoMatch[0], message };
  // impit reqwest body-decode timeout embeds no standard name (V1 precedent)
  if (/source: TimedOut/.test(msgText)) return { code: 'ETIMEDOUT', message };
  const kindMatch = msgText.match(/kind: (\w+)/);
  if (kindMatch && _RUST_KIND_ERRNOS[kindMatch[1]]) {
    return { code: _RUST_KIND_ERRNOS[kindMatch[1]], message };
  }
  // Recorded impit transport dumps match none of the errno/kind shapes — stable label
  if (_TRANSPORT_TEXT_RE.test(msgText)) return { code: 'TRANSPORT', message };
  // RemoteProtocolError: undici/impit connection-level error when peer closes mid-protocol
  // (e.g., server accepts then destroys socket). Classify as transport so proxy fallback fires.
  if (err.name === 'RemoteProtocolError') return { code: 'TRANSPORT', message };
  return { code: null, message };
}

/**
 * why F8: wrap a transport-classified error as coded FETCH_FAILED — or null when
 * the error is non-transport (our-code bugs rethrow unmasked, §10 ruling: a
 * TypeError from OUR code must never surface as FETCH_FAILED). Callers do
 * `throw _wrapTransportError(err) ?? err;`. Specific wraps (TIMEOUT_ERROR,
 * DNS_LOOKUP_FAILED, SSRF_BLOCKED) run FIRST at each site — this is the last branch.
 */
export function _wrapTransportError(err) {
  const { code } = _normalizeTransportError(err);
  if (code === null) return null;
  // why cause message: undici's envelope message is the info-free "fetch failed" —
  // the real diagnostic ("connect ECONNREFUSED …", "bad port", "other side closed")
  // lives one cause deep. impit errors carry the full Rust dump in .message and
  // have no cause, so they are unaffected by the ?? fallback.
  const rawMessage = `${code}: ${err.cause?.message ?? err.message}`;
  return new PagehaulError(FETCH_FAILED, redactUrlsInText(rawMessage), {
    cause: err,
  });
}

/**
 * SEC-047: retry without the proxy only when the caller opts in with
 * `proxyFallback: true` AND the error is connection-level (not HTTP 4xx/5xx) —
 * the classifier enforces the second half: PagehaulError status codes classify as
 * non-transport. A proxy-less retry shows the target the real IP, so it is never
 * the default error path.
 */
export async function _withProxyFallback(impl, url, options) {
  try {
    return await impl(url, options);
  } catch (err) {
    if (
      options?.proxy &&
      options.proxyFallback === true &&
      _normalizeTransportError(err).code !== null
    ) {
      // PRIVACY: an opted-in fallback retries without proxy — target sees real IP.
      // Only reachable when the caller passes `proxyFallback: true`; without that
      // opt-in a proxy failure is thrown exactly as it arrived.
      try {
        return await impl(url, { ...options, proxy: undefined });
      } catch {
        throw err;
      }
    }
    throw err;
  }
}
