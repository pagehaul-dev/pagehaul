// SPDX-License-Identifier: MIT
// ─── FETCH TIERS ─────────────────────────────────────────────────────────────
// Tier 0: impit (anti-detection HTTP, ~30MB RAM)
// Tier 1: native fetch() (instant, ~0 RAM, for static HTML)
// Tier 2/3: see browser.mjs
//
// This module re-exports all fetch functionality from decomposed modules
// for backward compatibility. Per Ponytail decomposition (Task 9).

// Transport error handling
export {
  _normalizeTransportError,
  _wrapTransportError,
  _withProxyFallback,
} from './fetch-transport.mjs';

// Body reading utilities
export {
  BINARY_CT_RE,
  BINARY_APP_CT_RE,
  _readBodyWithLimit,
  _maxBytes,
  MAX_HTTP_BODY_SIZE,
  assertNotBinary,
} from './fetch-body.mjs';

// Agent/pool management
export {
  _impitClients,
  _getImpitClient,
  _getProxyAgent,
  _getUndiciAgent,
  _nextImpitProfile,
  _resetImpitProfileIndex,
  buildProxyFetchOpts,
  DEFAULT_USER_AGENT,
  IMPIT_PROFILES,
} from './fetch-agents.mjs';

// Cookie jar + throttling
export {
  DOMAIN_MAP_MAX,
  setCookies,
  getCookies,
  throttleRequest,
  clearCookieJar,
  COOKIE_JAR_ENABLED,
} from './fetch-cookies.mjs';

// Client hints
export { deriveClientHints } from './fetch-hints.mjs';

// Redirect following
export { followRedirects } from './fetch-redirects.mjs';

// Tier implementations
export { fetchUltraLight } from './fetch-ultralight.mjs';
export { fetchLight } from './fetch-light.mjs';

// Raw fetch (non-HTML resources)
export { fetchRaw } from './fetch-raw.mjs';

// Re-export constants used by fetch modules
export {
  MAX_HOPS,
  MAX_BODY_SIZE,
  HTTP_ULTRALIGHT_TIMEOUT_MS,
  HTTP_LIGHT_TIMEOUT_MS,
  IMPERSONATE_PROFILES,
} from './constants.mjs';

// Re-export error codes
export {
  PagehaulError,
  SSRF_BLOCKED,
  DNS_LOOKUP_FAILED,
  FETCH_FAILED,
  UPSTREAM_ERROR,
  WAF_BLOCKED,
  TIMEOUT_ERROR,
  UNSUPPORTED_CONTENT_TYPE,
  NOT_FOUND,
  INVALID_URL,
} from './errors.mjs';
