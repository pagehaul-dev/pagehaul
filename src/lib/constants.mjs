// SPDX-License-Identifier: MIT
// why: shared constants — single source of truth to prevent drift
export const MAX_HOPS = 10;
export const MAX_BODY_SIZE = 50 * 1024 * 1024; // 50 MB — OOM prevention
export const TIER_ORDER = ['ultralight', 'light', 'balanced', 'heavy'];
export const VALID_TIERS = [...TIER_ORDER, 'auto'];
export const VALID_FORMATS = ['markdown', 'html', 'json', 'citation', 'jsonl'];

// ponytail: normalize timeout at entry points — prevents user-supplied string/NaN/Infinity
// from reaching fetch or browser timeouts. Clamps to 120s max (browser tiers worst case).
const MAX_TIMEOUT_MS = 120_000;
// why: watch mode defaults — 5 minute interval, hash storage in ~/.pagehaul/watch/
export const WATCH_INTERVAL_DEFAULT = 300_000;

export function normalizeTimeout(v, fallback = 15_000) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, MAX_TIMEOUT_MS);
}
