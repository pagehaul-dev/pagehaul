// SPDX-License-Identifier: MIT
// why: shared constants — single source of truth to prevent drift
export const MAX_HOPS = 10;
export const MAX_BODY_SIZE = 50 * 1024 * 1024; // 50 MB — OOM prevention
export const TIER_ORDER = ['ultralight', 'light', 'balanced', 'heavy'];
export const VALID_TIERS = [...TIER_ORDER, 'auto'];
export const VALID_FORMATS = ['markdown', 'html', 'json', 'citation'];
