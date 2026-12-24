// SPDX-License-Identifier: MIT
// why: shared constants — single source of truth to prevent drift
export const MAX_HOPS = 10;
export const MAX_BODY_SIZE = 50 * 1024 * 1024; // 50 MB — OOM prevention (browser tiers)
export const MAX_HTTP_BODY_SIZE = 10 * 1024 * 1024; // 10 MB — HTTP tiers (ultralight/light)
export const TIER_ORDER = ['ultralight', 'light', 'balanced', 'heavy'];
export const VALID_TIERS = [...TIER_ORDER, 'auto'];
export const VALID_FORMATS = ['markdown', 'html', 'json', 'citation', 'jsonl'];

export const BROWSER_TIER_START_IDX = TIER_ORDER.indexOf('balanced'); // 2 — index-domain boundary (crawl counts in indices)

/**
 * Check if a tier is a browser tier (balanced or heavy).
 * @param {string|number} tier - Tier name or index (0=ultralight, 1=light, 2=balanced, 3=heavy)
 * @returns {boolean} True if browser tier
 */
export function isBrowserTier(tier) {
  if (typeof tier === 'number') return tier >= 2;
  return tier === 'balanced' || tier === 'heavy';
}

// why: browser launch timeout — bounds engine.launch() so a hung/broken binary
// (e.g. wrong executable passed to Firefox) can't stall a scrape for minutes.
// Matches patchright's default 30s; explicit so fallback engine iteration is bounded.
export const BROWSER_LAUNCH_TIMEOUT_MS = 30_000;

// ponytail: normalize timeout at entry points — prevents user-supplied string/NaN/Infinity
// from reaching fetch or browser timeouts. Floor 100ms (avoids F3 FATAL on --timeout=10);
// clamps to 120s max (browser tiers worst case).
const MAX_TIMEOUT_MS = 120_000;
export const MIN_TIMEOUT_MS = 100;
export function normalizeTimeout(v, fallback = 15_000) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(MIN_TIMEOUT_MS, Math.min(n, MAX_TIMEOUT_MS));
}

// HTTP tier timeout defaults — reduced for speed (Task 2)
// Browser tiers keep 15s/30s.
export const HTTP_ULTRALIGHT_TIMEOUT_MS = 10_000; // was 20s
export const HTTP_LIGHT_TIMEOUT_MS = 8_000; // was 15s

// why: Node clamps setTimeout over 2^31-1ms to 1ms — a huge delay becomes a hot loop (FL-19)
export const MAX_CRAWL_DELAY_MS = 600_000; // 10 min max

// TLS Impersonation profiles for impit (Task 1)
// impit Browser type: chrome, chrome100-142, firefox, firefox128/133/135/144, okhttp, okhttp3-5, ios18
// We use Chrome profiles for header/fingerprint coherence (sec-ch-ua matches)
// safari18 is NOT in impit's Browser type — use ios18 for iOS Safari emulation
export const TLS_PROFILES = {
  chrome: 'chrome124',
  chrome116: 'chrome116',
  chrome124: 'chrome124',
  chrome131: 'chrome131',
  chrome136: 'chrome136',
  chrome142: 'chrome142',
  firefox: 'firefox128',
  firefox128: 'firefox128',
  firefox133: 'firefox133',
  firefox135: 'firefox135',
  firefox144: 'firefox144',
  safari: 'ios18', // impit uses ios18 for Safari emulation
  ios: 'ios18',
  auto: 'auto', // detect from UA
};

// why F26: selector length capped (200 chars) but values weren't — a youtube
// 2-field extract returned 1.5MB when the selector matched a container.
// Default 1MB aligned with format.mjs's 1MB content gate (legit article fields).
// why M5: clamp env override to [1KB, 10MB] — prevents negative (corruption),
// zero/NaN (silent fallback), or gigabyte values (OOM via 37 fields × 1GB).
const _raw = Number(process.env.PAGEHAUL_EXTRACT_VALUE_MAX);
export const MAX_EXTRACT_VALUE_BYTES =
  Number.isInteger(_raw) && _raw >= 1024 && _raw <= 10_485_760 ? _raw : 1_048_576;

// Content quality thresholds (Task 10: Replace magic numbers with named constants)
export const VISIBLE_CONTENT_THRESHOLD = 500; // visible HTML length gate for HTTP tier acceptance
export const TOO_SHORT_THRESHOLD = 50; // visible text too short — reject at all tiers
export const SMALL_VALID_MIN_CHARS = 300; // minimum visible chars for small-valid gate (HTTP tier)
export const SMALL_VALID_MAX_CHARS = 5000; // maximum visible chars for small-valid gate (HTTP tier)
export const SMALL_VALID_MIN_SCORE = 35; // minimum contentScore for small-valid gate (HTTP tier)
export const STRUCTURAL_POOR_LENGTH = 1000; // visible text >= this without structure = poor
export const STRUCTURAL_LONG_LINE = 80; // line length threshold for structural paragraph detection
export const PARAGRAPH_MIN_CHARS = 30; // minimum chars in a paragraph for structural detection
// regex uses {n,} which is n+1 chars
export const PARAGRAPH_MIN_CHARS_REGEX = PARAGRAPH_MIN_CHARS - 1;
export const COOKIE_RETRY_TIMEOUT_MS = 3000; // bounded retry timeout for cookie-gate challenges (browser tier)
export const CF_RETRY_DELAY_MS = 5000; // CF Turnstile challenge retry delay (ms)

// DNS cache TTL for failed lookups (moved from ssrf.mjs for consistency)
export const DNS_FAIL_TTL_MS = 500; // 500ms — failed DNS lookups resolve fast

// Memory pressure threshold — skip browser tiers when RSS ≥ this ratio of limit
export const MEMORY_PRESSURE_RSS_THRESHOLD = 0.95; // 95% RSS → critical

// Tier hint validation — cap key count to prevent O(n) memory growth per request
export const MAX_TIER_HINT_ENTRIES = 1000;

// DOM caps — graceful degradation for adversarial HTML (deep nesting, node floods,
// oversized pre-clean HTML). Never throw; cap and continue.
// The gate checks O(1) UTF-16 .length (matching the prior 1_000_000 extractReadable
// literal), not Buffer.byteLength, to keep the $5 VPS budget — hence _CHARS, not _BYTES.
export const MAX_DOM_DEPTH = 128;
export const MAX_DOM_NODES = 25_000;
export const MAX_CLEAN_HTML_CHARS = 1_000_000;
