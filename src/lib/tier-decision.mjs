// SPDX-License-Identifier: MIT
// ─── Tier Decision Engine (barrel) ──────────────────────────────────────────────
// Public API: autoEscalate, validateTierHint, getRetryCount, resolveTier,
// TIER_FETCH, assessFinalOutput.
//
// Implementation split across two leaf modules (both under 800 lines):
//   tier-walk.mjs    — tier walk/escalation loop + tier-hint validation
//   outcome-gate.mjs — assessFinalOutput + Rules 1–5 outcome gate
//
// Acyclic import graph:
//   tier-decision(barrel) ← tier-walk ← quality/captcha/waf/retry/ssrf/errors/strategy-advisor/robots/constants
//   tier-decision(barrel) ← outcome-gate ← tier-walk (_visibleText) ← quality/waf/constants
// Neither leaf imports this barrel.

// Tier walk / escalation
export {
  autoEscalate,
  validateTierHint,
  getRetryCount,
  resolveTier,
  TIER_FETCH,
} from './tier-walk.mjs';

// Outcome gate
export { assessFinalOutput } from './outcome-gate.mjs';
