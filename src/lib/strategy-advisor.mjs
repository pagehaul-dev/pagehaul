// SPDX-License-Identifier: MIT
// ─── ADAPTIVE STRATEGY ADVISOR ──────────────────────────────────────────────
// Reads domain-intel, returns {startTierIdx, delayMs, profile, reasoning}.
// Never fetches, never stores — pure reads from domain-intel + failure-classifier.

import { TIER_ORDER } from './constants.mjs';
import { getDomainIntel, recordOutcome } from './domain-intel.mjs';
import { classifyError } from './failure-classifier.mjs';

const BACKOFF_DELAYS = [0, 500, 1000, 2000, 3000, 3000];
const SINGLE_SCRAPE_DELAY_CAP_MS = 3_000;

function _extractDomain(url) {
  try {
    const { hostname } = new URL(url);
    const normalized = hostname
      .replace(/\.$/, '')
      .replace(/^www\./, '')
      .toLowerCase();
    return normalized.length > 0 && normalized.length <= 253 ? normalized : null;
  } catch {
    return null;
  }
}

function _computeStartTier(state) {
  if (!state) return 0;
  if (state.workingTier) {
    const idx = TIER_ORDER.indexOf(state.workingTier);
    if (idx >= 0) return idx;
  }
  return 0;
}

/**
 * @param {string} url
 * @param {{ maxTierIdx?: number, canAdmitBrowser?: () => boolean }} [opts]
 * @returns {{ startTierIdx: number, delayMs: number, profile: string|null, reasoning: string }}
 */
export function getStrategy(url, opts = {}) {
  const domain = _extractDomain(url);
  if (!domain) {
    return { startTierIdx: 0, delayMs: 0, profile: null, reasoning: 'malformed URL — cold start' };
  }
  const state = getDomainIntel(domain);
  const rawIdx = _computeStartTier(state);
  const maxTierIdx = opts.maxTierIdx ?? TIER_ORDER.length - 1;
  let startTierIdx = Math.min(rawIdx, maxTierIdx);

  if (state?.workingTier && (state.workingTier === 'balanced' || state.workingTier === 'heavy')) {
    const canAdmit = opts.canAdmitBrowser?.() ?? true;
    if (!canAdmit) {
      startTierIdx = Math.min(1, maxTierIdx);
      return {
        startTierIdx,
        delayMs: 0,
        profile: state?.workingProfile ?? null,
        reasoning: `working tier ${state.workingTier} blocked by memory pressure — degrading to HTTP`,
      };
    }
  }

  const delayMs = state
    ? Math.min(BACKOFF_DELAYS[state.backoffExponent] ?? 0, SINGLE_SCRAPE_DELAY_CAP_MS)
    : 0;

  const reasoning = state?.workingTier
    ? `working tier ${state.workingTier} (${state.tierWins.get(state.workingTier) ?? 0} wins)`
    : 'cold start — no domain intelligence';

  return { startTierIdx, delayMs, profile: state?.workingProfile ?? null, reasoning };
}

/**
 * Record outcome after every tier attempt.
 * @param {string} url
 * @param {{ tier: string, success: boolean, latencyMs: number, failureType?: string, httpStatus?: number, penalize?: boolean }} result
 */
export function recordScrapeResult(url, result) {
  const domain = _extractDomain(url);
  if (!domain) return;
  const signal = {
    type: result.failureType ?? (result.success ? 'unknown' : 'unknown'),
    httpStatus: result.httpStatus,
  };
  recordOutcome(domain, signal, {
    tier: result.tier,
    success: result.success,
    latencyMs: result.latencyMs,
    penalize: result.penalize ?? true,
  });
}

/**
 * Classify + record in one call.
 * @param {Error} err
 * @param {{ url?: string, tier?: string }} context
 * @param {{ [key: string]: unknown }} meta
 * @returns {{ type: string, retryable: boolean, raw: string, status?: number }}
 */
export function recordFetchOutcome(err, context, meta) {
  const signal = classifyError(err, { httpStatus: meta?.httpStatus });
  const domain = _extractDomain(context?.url ?? '');
  if (domain && context?.tier) {
    recordOutcome(domain, signal, {
      tier: context.tier,
      success: false,
      latencyMs: meta?.latencyMs ?? 0,
      penalize: meta?.penalize ?? true,
    });
  }
  return signal;
}
