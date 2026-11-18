// SPDX-License-Identifier: MIT
// ─── ADAPTIVE STRATEGY ADVISOR ──────────────────────────────────────────────
// Reads domain-intel, returns {startTierIdx, delayMs, profile, reasoning}.
// Never fetches, never stores — pure reads from domain-intel + failure-classifier.

import { TIER_ORDER } from './constants.mjs';
import { getDomainIntel, recordOutcome } from './domain-intel.mjs';
import { classifyError } from './failure-classifier.mjs';
import { extractDomain } from './url-utils.mjs';
import { TLS_PROFILE_KEYS } from './tls-fingerprint.mjs';

const BACKOFF_DELAYS = [0, 500, 1000, 2000, 3000, 3000];
const SINGLE_SCRAPE_DELAY_CAP_MS = 3_000;

function _computeStartTier(state) {
  // Cold start (and no learned working tier) begins at tier 1 (light, native fetch),
  // not tier 0 (ultralight/impit). impit is the least reliable tier (SOCKS5 leak,
  // no Android prebuild, no cookie jar/throttle) — auto should start at light and
  // only reach ultralight when explicitly requested (--tier=ultralight) or learned
  // as a domain's working tier. Explicit tier selection and learned working tiers
  // are unaffected.
  if (!state) return 0;
  if (state.workingTier) {
    const idx = TIER_ORDER.indexOf(state.workingTier);
    if (idx >= 0) return idx;
  }
  return 0;
}

/**
 * @param {string} url
 * @param {{ maxTierIdx?: number, canAdmitBrowser?: () => boolean, tenantId?: string }} [opts]
 * @returns {{ startTierIdx: number, delayMs: number, profile: string|null, reasoning: string }}
 */
export function getStrategy(url, opts = {}) {
  const domain = extractDomain(url);
  const tenantId = opts.tenantId || 'default';
  if (!domain) {
    return { startTierIdx: 0, delayMs: 0, profile: null, reasoning: 'malformed URL — cold start' };
  }
  const state = getDomainIntel(domain, tenantId);
  const rawIdx = _computeStartTier(state);
  const maxTierIdx = opts.maxTierIdx ?? TIER_ORDER.length - 1;
  let startTierIdx = Math.min(rawIdx, maxTierIdx);

  // M8: compute delay before the memory-pressure gate so backoff still applies
  // even when browser tiers are blocked by memory pressure and we degrade to HTTP.
  // Without this, a domain with accumulated backoff would skip its penalty delay
  // during memory-pressure degradation, potentially hammering the server.
  const delayMs = state
    ? Math.min(BACKOFF_DELAYS[state.backoffExponent] ?? 0, SINGLE_SCRAPE_DELAY_CAP_MS)
    : 0;

  // Select TLS profile: reuse workingProfile, else weight by profileWins, else random
  let selectedProfile = state?.workingProfile ?? null;
  if (!selectedProfile && state?.profileWins?.size > 0) {
    // Weighted random selection based on profileWins
    const entries = [...state.profileWins.entries()];
    const total = entries.reduce((sum, [, wins]) => sum + wins, 0);
    let r = Math.random() * total;
    for (const [profile, wins] of entries) {
      r -= wins;
      if (r <= 0) {
        selectedProfile = profile;
        break;
      }
    }
  }
  if (!selectedProfile) {
    // Cold start: random from all TLS_PROFILE_KEYS
    const randomKey = TLS_PROFILE_KEYS[Math.floor(Math.random() * TLS_PROFILE_KEYS.length)];
    selectedProfile = randomKey;
  }

  if (state?.workingTier && (state.workingTier === 'balanced' || state.workingTier === 'heavy')) {
    const canAdmit = opts.canAdmitBrowser?.() ?? true;
    if (!canAdmit) {
      startTierIdx = Math.min(1, maxTierIdx);
      return {
        startTierIdx,
        delayMs,
        profile: selectedProfile,
        reasoning: `working tier ${state.workingTier} blocked by memory pressure — degrading to HTTP`,
      };
    }
  }

  const reasoning = state?.workingTier
    ? `working tier ${state.workingTier} (${state.tierWins.get(state.workingTier) ?? 0} wins)`
    : 'cold start — no domain intelligence';

  return { startTierIdx, delayMs, profile: selectedProfile, reasoning };
}

/**
 * Record outcome after every tier attempt.
 * @param {string} url
 * @param {{ tier: string, success: boolean, latencyMs: number, failureType?: string, httpStatus?: number, penalize?: boolean, tenantId?: string, profile?: string }} result
 */
export function recordScrapeResult(url, result) {
  const domain = extractDomain(url);
  const tenantId = result.tenantId || 'default';
  if (!domain) return;
  const signal = {
    type: result.failureType,
    httpStatus: result.httpStatus,
  };
  recordOutcome(
    domain,
    signal,
    {
      tier: result.tier,
      success: result.success,
      latencyMs: result.latencyMs,
      penalize: result.penalize ?? true,
      profile: result.profile,
    },
    tenantId,
  );
}

/**
 * Classify + record in one call.
 * @param {Error} err
 * @param {{ url?: string, tier?: string, tenantId?: string }} context
 * @param {{ [key: string]: unknown }} meta
 * @returns {{ type: string, retryable: boolean, raw: string, status?: number }}
 */
export function recordFetchOutcome(err, context, meta) {
  const signal = classifyError(err, { httpStatus: meta?.httpStatus });
  const domain = extractDomain(context?.url ?? '');
  const tenantId = context?.tenantId || 'default';
  if (domain && context?.tier) {
    recordOutcome(
      domain,
      signal,
      {
        tier: context.tier,
        success: false,
        latencyMs: meta?.latencyMs ?? 0,
        penalize: meta?.penalize ?? true,
        // why: which fingerprint the advisor picked for this attempt. Without it a failed
        // outcome can't be attributed to a profile, so a poisoned workingProfile never
        // decays — exactly the field the decay policy reads back.
        profile: meta?.profile,
      },
      tenantId,
    );
  }
  return signal;
}
