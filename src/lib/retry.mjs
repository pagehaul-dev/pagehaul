// SPDX-License-Identifier: MIT
// ─── RETRY + RATE LIMITING ───────────────────────────────────────────────────
// Classifies errors (SSL=non-retryable, 429=exponential backoff, OOM=bail)
// and applies delay-based rate limiting between scrapes.

const DEFAULT_RATE_LIMIT_MS = 1500;
const DOMAIN_MAP_MAX = 1000;

import { PagehaulError } from './errors.mjs';

const NON_RETRYABLE_RE = /SSL|CERT|ENOTFOUND|ECONNREFUSED|self[- ]signed|certificate/i;
const RATE_LIMIT_RE = /429|rate.?limit|too many requests/i;
const CLIENT_ERROR_RE = /^HTTP\s+4[0-9]{2}/;
const OOM_RE = /out of memory|OOM|heap\s+(size|limit|exceed|out|overflow)|killed|ENOMEM/i;

/**
 * Create an isolated rate limiter with its own state.
 * Use this for library consumers running multiple independent pipelines.
 * @param {Object} [opts] - Options
 * @param {number} [opts.intervalMs=1500] - Minimum ms between requests
 * @returns {Function} Async rate-limit function
 */
function createRateLimiter({ intervalMs = DEFAULT_RATE_LIMIT_MS } = {}) {
  let nextAllowedTime = 0;
  return async function rateLimit() {
    const now = Date.now();
    if (now < nextAllowedTime) {
      const wait = nextAllowedTime - now;
      console.error(`[rate-limit] waiting ${wait}ms...`);
      await new Promise((r) => setTimeout(r, wait));
    }
    nextAllowedTime = Date.now() + intervalMs;
  };
}

// why: module-level singleton for CLI/server use — single pipeline, shared state is fine
const _defaultLimiter = createRateLimiter();
export const rateLimit = _defaultLimiter;

// ─── Per-Domain Rate Limiting ──────────────────────────────────────────────

/**
 * Create a per-domain rate limiter for crawl mode.
 * Tracks per-domain timestamps and enforces delay between requests to the same domain.
 * @param {Object} [options]
 * @param {number} [options.sameDomainDelay=2000] - Minimum ms between requests to same domain
 * @param {number} [options.diffDomainDelay=500] - Minimum ms between requests to different domains
 * @param {number} [options.maxConcurrent=3] - Max parallel requests across all domains
 * @returns {{ throttle: (url: string) => Promise<void> }}
 */
export function createDomainRateLimiter(options = {}) {
  const { sameDomainDelay = 2000, diffDomainDelay = 500, maxConcurrent = 3 } = options;

  const domainTimestamps = new Map(); // domain → last request time
  let activeCount = 0;
  const _waitQueue = []; // ponytail: per-instance Promise queue replaces 50ms poll

  function _getDomain(url) {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  }

  async function throttle(url) {
    // Wait for a slot if at max concurrent
    while (activeCount >= maxConcurrent) {
      await new Promise((r) => _waitQueue.push(r));
    }

    const domain = _getDomain(url);
    const now = Date.now();
    const lastTime = domainTimestamps.get(domain) ?? 0;

    // why: pick the tighter constraint — sameDomainDelay if we've seen this domain,
    // diffDomainDelay if it's a new domain
    const delay = lastTime > 0 ? sameDomainDelay : diffDomainDelay;
    const elapsed = now - lastTime;
    if (elapsed < delay) {
      await new Promise((r) => setTimeout(r, delay - elapsed));
    }

    activeCount++;
    domainTimestamps.set(domain, Date.now());

    // Evict oldest entry when map exceeds cap (2.7GB RAM budget)
    if (domainTimestamps.size > DOMAIN_MAP_MAX) {
      let oldestDomain = null;
      let oldestTime = Infinity;
      for (const [d, t] of domainTimestamps) {
        if (t < oldestTime) {
          oldestTime = t;
          oldestDomain = d;
        }
      }
      if (oldestDomain !== null) domainTimestamps.delete(oldestDomain);
    }
  }

  function release() {
    activeCount = Math.max(0, activeCount - 1);
    // ponytail: wake next waiter — it re-checks activeCount in the while loop
    if (_waitQueue.length > 0) _waitQueue.shift()();
  }

  return { throttle, release };
}

// why: max 2 retries default — on a 2.7GB RAM device, 3+ retries risk OOM
// from accumulated Chromium/process state. The auto-tier system handles
// escalation as the real "retry across strategies".
/**
 * Retry a function with error classification and backoff.
 * - SSL/DNS errors: immediate throw (non-retryable)
 * - 429/rate-limit: exponential backoff (2s, 4s, 8s... capped at 15s)
 * - OOM: immediate abort (Chromium state is unrecoverable)
 * - Other errors: linear backoff (1s, 2s...)
 * @param {Function} fn - Async function to retry
 * @param {string} label - Label for log messages (e.g. 'ultralight', 'balanced')
 * @param {number} maxRetries - Maximum retry attempts (default: 2)
 * @returns {Promise<*>} Result of fn, or throws after all retries exhausted
 */
export async function withRetry(fn, label, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      // Code-first classification for PagehaulError — avoids false positives from message regex
      if (err instanceof PagehaulError) {
        const { code } = err;
        if (
          code === 'BROWSER_TIMEOUT' ||
          code === 'BROWSER_CRASH' ||
          code === 'WAF_BLOCKED' ||
          code === 'SSRF_BLOCKED'
        ) {
          console.error(`[retry] ${label} non-retryable (${code}): ${err.message}`);
          throw err;
        }
        if (code === 'FETCH_FAILED') {
          if (attempt < maxRetries) {
            const delay = (attempt + 1) * 1000;
            console.error(`[retry] ${label} ${code}, retrying in ${delay}ms...`);
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }
          throw err;
        }
      }
      const msg = err?.message ?? String(err);
      // SSL/DNS errors — don't retry, they won't self-heal
      if (NON_RETRYABLE_RE.test(msg)) {
        console.error(`[retry] ${label} non-retryable: ${msg}`);
        throw err;
      }
      // Rate limit — exponential backoff. Throw on last attempt to avoid silent undefined return.
      if (RATE_LIMIT_RE.test(msg)) {
        if (attempt >= maxRetries) {
          console.error(`[retry] ${label} rate limited after ${attempt + 1} attempts, giving up`);
          throw err;
        }
        const delay = Math.min(2000 * Math.pow(2, attempt), 15000);
        console.error(`[retry] ${label} rate limited, backing off ${delay}ms...`);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      // 4xx client errors (except 429) — deterministic, won't succeed on retry
      if (CLIENT_ERROR_RE.test(msg) && !RATE_LIMIT_RE.test(msg)) {
        throw err;
      }
      // OOM — bail immediately, Chromium is toast
      if (OOM_RE.test(msg)) {
        console.error(`[retry] ${label} OOM detected, aborting`);
        throw err;
      }
      if (attempt < maxRetries) {
        const delay = (attempt + 1) * 1000;
        console.error(
          `[retry] ${label} attempt ${attempt + 1} failed: ${err.message}. retrying in ${delay}ms...`,
        );
        await new Promise((r) => setTimeout(r, delay));
      } else {
        throw err;
      }
    }
  }
}
