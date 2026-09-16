// SPDX-License-Identifier: MIT
// ─── PER-DOMAIN INTELLIGENCE STORE ──────────────────────────────────────────
// LRU-capped Map of domain → DomainState. In-process only by default.
// Optional file-backed persistence for server mode.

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

/**
 * @typedef {{
 *   domain: string,
 *   outcomes: Array<{ ts: number, tier: string, success: boolean, latencyMs: number, failureType?: string, httpStatus?: number }>,
 *   latencyEma: number | null,
 *   tierWins: Map<string, number>,
 *   workingTier: string | null,
 *   workingTierSetAt: number | null,
 *   workingProfile: string | null,
 *   backoffExponent: number,
 *   lastSeen: number,
 *   failureTypes: Map<string, number>,
 * }} DomainState
 */

const _store = new Map();
const _lru = [];
let _lastSweep = Date.now();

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

function _touchLru(domain) {
  const idx = _lru.indexOf(domain);
  if (idx !== -1) _lru.splice(idx, 1);
  _lru.push(domain);
}

function _evictIfNeeded() {
  while (_store.size > MAX_DOMAINS) {
    const oldest = _lru.shift();
    if (oldest === undefined) break;
    _store.delete(oldest);
  }
}

function _sweepExpired(now) {
  if (now - _lastSweep < SWEEP_INTERVAL_MS) return;
  _lastSweep = now;
  for (const [domain, state] of _store) {
    const hasWorking = state.workingTier !== null;
    const ttl = hasWorking ? TTL_POSITIVE_MS : TTL_NEGATIVE_MS;
    if (now - state.lastSeen > ttl) {
      _store.delete(domain);
      const idx = _lru.indexOf(domain);
      if (idx !== -1) _lru.splice(idx, 1);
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
    backoffExponent: 0,
    lastSeen: Date.now(),
    failureTypes: new Map(),
  };
}

export function getDomainIntel(domain) {
  return _store.get(domain);
}

export function clearDomainIntel() {
  _store.clear();
  _lru.length = 0;
  _lastSweep = Date.now();
}

export function domainIntelSize() {
  return _store.size;
}

export function recordOutcome(domain, signal, { tier, success, latencyMs, penalize = true }) {
  if (!domain) return;
  _sweepExpired(Date.now());

  let state = _store.get(domain);
  if (!state) {
    state = _createDomainState(domain);
    _store.set(domain, state);
    _evictIfNeeded();
  }
  _touchLru(domain);

  state.outcomes.push({
    ts: Date.now(),
    tier,
    success,
    latencyMs,
    failureType: signal?.type,
    // why: failure-classifier.mjs emits `status`, not `httpStatus` — accept
    // both so classifier signals wire through without losing the code.
    httpStatus: signal?.httpStatus ?? signal?.status,
  });
  if (state.outcomes.length > RING_BUFFER_SIZE) state.outcomes.shift();

  state.latencyEma =
    state.latencyEma === null
      ? latencyMs
      : EMA_ALPHA * latencyMs + (1 - EMA_ALPHA) * state.latencyEma;

  if (success) state.tierWins.set(tier, (state.tierWins.get(tier) ?? 0) + 1);

  if (!success && penalize && signal?.type) {
    state.failureTypes.set(signal.type, (state.failureTypes.get(signal.type) ?? 0) + 1);
  }

  if (!success && penalize) {
    state.backoffExponent = Math.min(state.backoffExponent + 1, 5);
  } else if (success && penalize) {
    state.backoffExponent = 0;
  }

  state.lastSeen = Date.now();
  _recalcWorkingTier(state);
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
  if (state.workingTier) {
    const successesAtOther = recent.filter((o) => o.success && o.tier !== state.workingTier);
    if (successesAtOther.length >= 5) {
      state.workingTier = null;
      state.workingTierSetAt = null;
    }
  }
}

const DEFAULT_PERSIST_PATH = join(homedir(), '.pagehaul', 'domain-intel.json');

export function saveDomainIntel(customPath) {
  const path = customPath || DEFAULT_PERSIST_PATH;
  const data = { v: 1, domains: [] };
  for (const [, state] of _store) {
    if (state.outcomes.length <= 1 && !state.workingTier) continue;
    data.domains.push({
      ...state,
      tierWins: Object.fromEntries(state.tierWins),
      failureTypes: Object.fromEntries(state.failureTypes),
    });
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
    if (data.v !== 1 || !Array.isArray(data.domains)) return;
    clearDomainIntel();
    for (const entry of data.domains) {
      const state = {
        ...entry,
        tierWins: new Map(Object.entries(entry.tierWins ?? {})),
        failureTypes: new Map(Object.entries(entry.failureTypes ?? {})),
        outcomes: Array.isArray(entry.outcomes) ? entry.outcomes.slice(-RING_BUFFER_SIZE) : [],
      };
      if (!state.domain || typeof state.domain !== 'string') continue;
      _store.set(state.domain, state);
      _lru.push(state.domain);
    }
    _evictIfNeeded();
  } catch {
    /* Non-fatal: persistence is best-effort */
  }
}
