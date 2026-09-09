// SPDX-License-Identifier: MIT
// why: shared constants — single source of truth to prevent drift
export const MAX_HOPS = 10;
export const MAX_BODY_SIZE = 50 * 1024 * 1024; // 50 MB — OOM prevention
export const TIER_ORDER = ['ultralight', 'light', 'balanced', 'heavy'];
export const VALID_TIERS = [...TIER_ORDER, 'auto'];
export const VALID_FORMATS = ['markdown', 'html', 'json', 'citation', 'jsonl'];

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
