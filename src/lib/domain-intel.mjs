// SPDX-License-Identifier: MIT
// ─── PER-DOMAIN INTELLIGENCE STORE ──────────────────────────────────────────
// LRU-capped Map of tenantId → Map<domain → DomainState>. In-process only by default.
// Optional file-backed persistence for server mode. Multi-tenant isolation via tenantId.

import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

const MAX_DOMAINS = 5_000;
const RING_BUFFER_SIZE = 10;
const TTL_NEGATIVE_MS = 20 * 60 * 1_000;
const TTL_POSITIVE_MS = 4 * 60 * 60 * 1_000;
const WORKING_TIER_MAX_AGE_MS = 2 * 60 * 60 * 1_000;
const SWEEP_INTERVAL_MS = 300 * 1_000;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const CONSECUTIVE_WINS_THRESHOLD = 3;
const EMA_ALPHA = 0.3;
const DEFAULT_TENANT = 'default';

// why: only the HTTP tiers present a TLS fingerprint. A balanced/heavy failure carries the
// advisor's pick in `profile` but never sent it, so it must not decay the HTTP profile.
// The filter lives here rather than at the tier-decision.mjs caller: this function never reads
// `tier` for any other purpose, so a caller-side gate would guard nothing observable.
const HTTP_TIERS = new Set(['ultralight', 'light']);

/**
 * @typedef {{
 *   domain: string,
 *   outcomes: Array<{ ts: number, tier: string, success: boolean, latencyMs: number, failureType?: string, httpStatus?: number }>,
 *   latencyEma: number | null,
 *   tierWins: Map<string, number>,
 *   workingTier: string | null,
 *   workingTierSetAt: number | null,
 *   workingProfile: string | null,
 *   profileWins: Map<string, number>,
 *   backoffExponent: number,
 *   lastSeen: number,
 * }} DomainState
 */

const _store = new Map(); // Map<tenantId, Map<domain, DomainState>>

function _getTenantStore(tenantId) {
  let tenantStore = _store.get(tenantId);
  if (!tenantStore) {
    tenantStore = new Map(); // capped by MAX_DOMAINS via _evictIfNeeded
    _store.set(tenantId, tenantStore);
  }
  return tenantStore;
}

function _getLru(tenantId) {
  const tenantStore = _getTenantStore(tenantId);
  let lru = tenantStore._lru;
  if (!lru) {
    lru = [];
    tenantStore._lru = lru;
  }
  return lru;
}

function _getLastSweep(tenantId) {
  const tenantStore = _getTenantStore(tenantId);
  if (!tenantStore._lastSweep) tenantStore._lastSweep = Date.now();
  return tenantStore._lastSweep;
}

function _setLastSweep(tenantId, value) {
  const tenantStore = _getTenantStore(tenantId);
  tenantStore._lastSweep = value;
}

function _touchLru(tenantId, domain) {
  const lru = _getLru(tenantId);
  const idx = lru.indexOf(domain);
  if (idx !== -1) lru.splice(idx, 1);
  lru.push(domain);
}

function _evictIfNeeded(tenantId) {
  const tenantStore = _getTenantStore(tenantId);
  const lru = _getLru(tenantId);
  while (tenantStore.size > MAX_DOMAINS) {
    const oldest = lru.shift();
    if (oldest === undefined) break;
    tenantStore.delete(oldest);
  }
}

function _sweepExpired(tenantId, now) {
  const tenantStore = _getTenantStore(tenantId);
  const lru = _getLru(tenantId);
  const lastSweep = _getLastSweep(tenantId);
  if (now - lastSweep < SWEEP_INTERVAL_MS) return;
  _setLastSweep(tenantId, now);
  for (const [domain, state] of tenantStore) {
    // skip internal keys (_lru, _lastSweep)
    if (domain === '_lru' || domain === '_lastSweep') continue;
    const hasWorking = state.workingTier !== null;
    const ttl = hasWorking ? TTL_POSITIVE_MS : TTL_NEGATIVE_MS;
    if (now - state.lastSeen > ttl) {
      tenantStore.delete(domain);
      const idx = lru.indexOf(domain);
      if (idx !== -1) lru.splice(idx, 1);
    }
  }
}

function _createDomainState(domain) {
  return {
    domain,
    outcomes: [],
    latencyEma: null,
    tierWins: new Map(),
    workingTier: null,
    workingTierSetAt: null,
    workingProfile: null,
    profileWins: new Map(),
    backoffExponent: 0,
    lastSeen: Date.now(),
  };
}

export function getDomainIntel(domain, tenantId = DEFAULT_TENANT) {
  const tenantStore = _getTenantStore(tenantId);
  return tenantStore.get(domain);
}

export function clearDomainIntel(tenantId = DEFAULT_TENANT) {
  const tenantStore = _getTenantStore(tenantId);
  tenantStore.clear();
  _getLru(tenantId).length = 0;
  _setLastSweep(tenantId, Date.now());
}

export function domainIntelSize(tenantId = DEFAULT_TENANT) {
  const tenantStore = _getTenantStore(tenantId);
  // exclude internal keys
  let count = 0;
  for (const key of tenantStore.keys()) {
    if (key !== '_lru' && key !== '_lastSweep') count++;
  }
  return count;
}

export function recordOutcome(
  domain,
  signal,
  { tier, success, latencyMs, penalize = true, profile },
  tenantId = DEFAULT_TENANT,
) {
  if (!domain) return;
  _sweepExpired(tenantId, Date.now());

  const tenantStore = _getTenantStore(tenantId);

  let state = tenantStore.get(domain);
  if (!state) {
    state = _createDomainState(domain);
    tenantStore.set(domain, state);
    _evictIfNeeded(tenantId);
  }
  _touchLru(tenantId, domain);

  state.outcomes.push({
    ts: Date.now(),
    tier,
    success,
    latencyMs,
    failureType: signal?.type,
    // why: failure-classifier.mjs emits `status`, not `httpStatus` — accept
    // both so classifier signals wire through without losing the code.
    httpStatus: signal?.httpStatus ?? signal?.status,
    // why: the profile actually tried. Without it a reloaded workingProfile can't decay —
    // history has no record of which fingerprint each attempt presented.
    profile,
  });
  if (state.outcomes.length > RING_BUFFER_SIZE) state.outcomes.shift();

  state.latencyEma =
    state.latencyEma === null
      ? latencyMs
      : EMA_ALPHA * latencyMs + (1 - EMA_ALPHA) * state.latencyEma;

  if (success) {
    state.tierWins.set(tier, (state.tierWins.get(tier) ?? 0) + 1);
    if (profile) {
      state.profileWins.set(profile, (state.profileWins.get(profile) ?? 0) + 1);
      state.workingProfile = profile;
    }
  }

  if (!success && penalize) {
    state.backoffExponent = Math.min(state.backoffExponent + 1, 5);
  } else if (success && penalize) {
    state.backoffExponent = 0;
  }

  state.lastSeen = Date.now();
  _recalcWorkingTier(state);
  _recalcWorkingProfile(state);
}

// why: workingProfile was only ever SET on success and never cleared, so a profile that
// once worked and is now rejected was selected forever — getStrategy prefers it
// unconditionally. Decay only fires on a FULL window of HTTP-tier failures at that exact
// profile: the ring buffer is checked first (mirroring _recalcWorkingTier), then filtered,
// so decay never fires on mixed-profile or thin traffic.
function _recalcWorkingProfile(state) {
  if (!state.workingProfile) return;
  const recent = state.outcomes.slice(-RING_BUFFER_SIZE);
  if (recent.length < CONSECUTIVE_WINS_THRESHOLD) return;
  const atProfile = recent.filter(
    (o) => o.profile === state.workingProfile && HTTP_TIERS.has(o.tier),
  );
  const lastN = atProfile.slice(-CONSECUTIVE_WINS_THRESHOLD);
  if (lastN.length === CONSECUTIVE_WINS_THRESHOLD && lastN.every((o) => !o.success)) {
    state.workingProfile = null; // poisoned → forget, let the selector re-learn
  }
}

function _recalcWorkingTier(state) {
  const now = Date.now();
  if (
    state.workingTier &&
    state.workingTierSetAt &&
    now - state.workingTierSetAt > WORKING_TIER_MAX_AGE_MS
  ) {
    state.workingTier = null;
    state.workingTierSetAt = null;
  }
  const recent = state.outcomes.slice(-RING_BUFFER_SIZE);

  // H5: if working tier has zero wins in the recent window, clear it immediately
  // — avoids forcing unnecessary browser launches when the domain has shifted.
  // The `recent.length >= CONSECUTIVE_WINS_THRESHOLD` check ensures we have enough
  // samples (at least 3 outcomes) to make a confident decision. Without this,
  // a single failed attempt at a newly-learned working tier would clear it
  // prematurely, defeating the learning purpose.
  if (state.workingTier) {
    const winsAtWorking = recent.filter((o) => o.tier === state.workingTier && o.success).length;
    if (winsAtWorking === 0 && recent.length >= CONSECUTIVE_WINS_THRESHOLD) {
      state.workingTier = null;
      state.workingTierSetAt = null;
    }
  }

  // cheapest qualifying tier wins — avoids unnecessary escalation
  const tiers = ['ultralight', 'light', 'balanced', 'heavy'];
  for (const tier of tiers) {
    const tierRecent = recent.filter((o) => o.tier === tier);
    if (tierRecent.length < CONSECUTIVE_WINS_THRESHOLD) continue;
    const lastN = tierRecent.slice(-CONSECUTIVE_WINS_THRESHOLD);
    if (lastN.every((o) => o.success)) {
      if (state.workingTier !== tier) {
        state.workingTier = tier;
        state.workingTierSetAt = now;
      }
      return;
    }
  }
}

const DEFAULT_PERSIST_PATH = join(homedir(), '.pagehaul', 'domain-intel.json');

export function saveDomainIntel(customPath) {
  const path = customPath || DEFAULT_PERSIST_PATH;
  // Multi-tenant format: { v: 1, tenants: { tenantId: { domains: [...] } } }
  const data = { v: 1, tenants: {} };
  for (const [tenantId, tenantStore] of _store) {
    const tenantData = { domains: [] };
    for (const [domain, state] of tenantStore) {
      // skip internal keys
      if (domain === '_lru' || domain === '_lastSweep') continue;
      if (state.outcomes.length <= 1 && !state.workingTier) continue;
      tenantData.domains.push({
        ...state,
        tierWins: Object.fromEntries(state.tierWins),
        profileWins: Object.fromEntries(state.profileWins),
      });
    }
    data.tenants[tenantId] = tenantData;
  }
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json, 'utf8') > MAX_FILE_SIZE) return;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmpPath = path + '.' + randomUUID() + '.tmp';
    writeFileSync(tmpPath, json, { mode: 0o600 });
    renameSync(tmpPath, path);
  } catch {
    /* Non-fatal: persistence is best-effort */
  }
}

export function loadDomainIntel(customPath) {
  const path = customPath || DEFAULT_PERSIST_PATH;
  try {
    const raw = readFileSync(path, 'utf8');
    if (Buffer.byteLength(raw, 'utf8') > MAX_FILE_SIZE) return;
    const data = JSON.parse(raw);
    if (data.v !== 1) return;

    clearDomainIntel(); // clears all tenants

    // New multi-tenant format: { v: 1, tenants: { tenantId: { domains: [...] } } }
    if (data.tenants && typeof data.tenants === 'object') {
      for (const [tenantId, tenantData] of Object.entries(data.tenants)) {
        if (!tenantData.domains || !Array.isArray(tenantData.domains)) continue;
        const tenantStore = _getTenantStore(tenantId);
        const lru = _getLru(tenantId);
        for (const entry of tenantData.domains) {
          const state = {
            ...entry,
            tierWins: new Map(Object.entries(entry.tierWins ?? {})),
            profileWins: new Map(Object.entries(entry.profileWins ?? {})),
            outcomes: Array.isArray(entry.outcomes) ? entry.outcomes.slice(-RING_BUFFER_SIZE) : [],
          };
          if (!state.domain || typeof state.domain !== 'string') continue;
          tenantStore.set(state.domain, state);
          lru.push(state.domain);
        }
        _evictIfNeeded(tenantId);
      }
      return;
    }

    // Legacy single-tenant format: { v: 1, domains: [...] } — migrate to default tenant
    if (Array.isArray(data.domains)) {
      const tenantStore = _getTenantStore(DEFAULT_TENANT);
      const lru = _getLru(DEFAULT_TENANT);
      for (const entry of data.domains) {
        const state = {
          ...entry,
          tierWins: new Map(Object.entries(entry.tierWins ?? {})),
          profileWins: new Map(Object.entries(entry.profileWins ?? {})),
          outcomes: Array.isArray(entry.outcomes) ? entry.outcomes.slice(-RING_BUFFER_SIZE) : [],
        };
        if (!state.domain || typeof state.domain !== 'string') continue;
        tenantStore.set(state.domain, state);
        lru.push(state.domain);
      }
      _evictIfNeeded(DEFAULT_TENANT);
    }
  } catch {
    /* Non-fatal: persistence is best-effort */
  }
}
