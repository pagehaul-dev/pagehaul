// SPDX-License-Identifier: MIT
// ─── RETRY + RATE LIMITING ───────────────────────────────────────────────────
// Classifies errors (SSL=non-retryable, 429=exponential backoff, OOM=bail)
// and applies delay-based rate limiting between scrapes.

const DEFAULT_RATE_LIMIT_MS = 1500;
const DOMAIN_MAP_MAX = 1000;

import { PagehaulError } from './errors.mjs';
import { redactUrlsInText } from './ssrf.mjs';

// ponytail: BROWSER_UNAVAILABLE/MEMORY_LIMIT — permanent failures, won't self-heal on retry.
const NON_RETRYABLE_RE =
  /SSL|CERT|ENOTFOUND|ECONNREFUSED|self[- ]signed|certificate|BROWSER_UNAVAILABLE|MEMORY_LIMIT/i;
const RATE_LIMIT_RE = /429|rate.?limit|too many requests/i;
const CLIENT_ERROR_RE = /^HTTP\s+4[0-9]{2}/;
const OOM_RE =
  /out of memory|(?<![a-z0-9])OOM(?![a-z0-9])|(?<![a-z0-9])OOMKilled(?![a-z0-9])|heap\s+(size|limit|exceed|out|overflow)|(?<![a-z0-9])SIGKILL(?![a-z0-9])|(?<![a-z0-9])killed(?![a-z0-9])|(?<![a-z0-9])ENOMEM(?![a-z0-9])/i;

/**
 * Create an isolated rate limiter with its own state.
 *
 * @internal — not part of the public API (absent from `lib/index.d.ts` and the
 * package `exports` map). The exported singleton `rateLimit` is what callers use;
 * this factory exists so tests can build a private limiter instead of mutating
 * singleton state, and so a second pipeline could get its own window. Do not treat
 * it as the rate-limit entry point.
 *
 * @param {Object} [opts] - Options
 * @param {number} [opts.intervalMs=1500] - Minimum ms between requests
 * @param {Function} [opts.now=performance.now] - Clock source (injectable for tests)
 * @returns {Function} Async rate-limit function
 */
export function createRateLimiter({
  intervalMs = DEFAULT_RATE_LIMIT_MS,
  // why: a wrapper, not `performance.now` itself — the method is receiver-bound and a detached
  // reference throws ERR_INVALID_THIS when called.
  now = () => performance.now(),
} = {}) {
  let nextAllowedTime = 0;
  return async function rateLimit() {
    // why: a monotonic clock — a wall-clock step forward makes `wait` too small and the
    // window fires early, which on a politeness limiter means extra requests to a third party.
    const t = now();
    if (t < nextAllowedTime) {
      const wait = nextAllowedTime - t;
      console.error(`[rate-limit] waiting ${wait}ms...`);
      await new Promise((r) => setTimeout(r, wait));
    }
    nextAllowedTime = now() + intervalMs;
  };
}

// why: module-level singleton for CLI/server use — single pipeline, shared state is fine
const _defaultLimiter = createRateLimiter();
export const rateLimit = _defaultLimiter;

// ─── Per-Domain Rate Limiting ──────────────────────────────────────────────

/**
 * Create a per-domain rate limiter for crawl mode.
 * Latency-adaptive: delay tracks observed request latency, smoothed exponentially.
 * Honors Retry-After headers. Abandons domains after sustained rate-limit pressure.
 * @param {Object} [options]
 * @param {number} [options.sameDomainDelay=2000] - Base delay between requests to same domain (ms)
 * @param {number} [options.diffDomainDelay=500] - Delay for first request to new domain (ms)
 * @param {number} [options.maxConcurrent=3] - Max parallel requests across all domains
 * @param {Function} [options.now=performance.now] - Clock source (injectable for tests)
 * @returns {{ throttle: (url: string) => Promise<void>, release: (url: string) => void, recordResult: (url: string, latencyMs: number, err?: Error) => void }}
 */
export function createDomainRateLimiter(options = {}) {
  const { sameDomainDelay = 2000, maxConcurrent = 3, now = () => performance.now() } = options;
  const MAX_DELAY_MS = 60_000;
  const BLOCK_BACKOFF = 2; // on 429/503, delay × backoff
  const SUCCESS_DECAY = 0.75; // on success, delay × decay
  const MAX_CONSECUTIVE_BLOCKS = 3; // abandon domain after this many

  // ponytail: per-domain state — delay, timestamps, block counters
  const domainState = new Map(); // domain → { delay, lastTime, consecutiveBlocks }
  let activeCount = 0;
  const _waitQueue = [];

  function _getDomain(url) {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  }

  /**
   * Parse Retry-After header value into ms, or null if unparseable.
   * Handles both delay-seconds (integer) and HTTP-date forms.
   * Treats Retry-After: 0 as null (0ms would let caller re-send immediately).
   */
  function _parseRetryAfter(value) {
    if (!value) return null;
    const asInt = parseInt(value, 10);
    if (!isNaN(asInt) && asInt > 0) return asInt * 1000;
    // HTTP-date form
    const date = new Date(value);
    const ms = date.getTime() - Date.now();
    return ms > 0 ? ms : null;
  }

  async function throttle(url) {
    while (activeCount >= maxConcurrent) {
      await new Promise((r) => _waitQueue.push(r));
    }

    const domain = _getDomain(url);
    // why: monotonic — a wall-clock step forward inflates `elapsed` so the delay is not
    // honoured and the crawl hits a third-party site harder than configured.
    const t = now();
    const state = domainState.get(domain) || {
      delay: sameDomainDelay,
      lastTime: null,
      consecutiveBlocks: 0,
    };

    // abandon domain if persistently blocked
    if (state.consecutiveBlocks >= MAX_CONSECUTIVE_BLOCKS) {
      activeCount++;
      return; // skip wait, let caller handle the result
    }

    // why: null is the "never requested" sentinel. It cannot be 0 — performance.now() is
    // process-relative, so 0 is a real reading and the first request would compare against it.
    const elapsed = state.lastTime === null ? Infinity : t - state.lastTime;
    if (elapsed < state.delay) {
      await new Promise((r) => setTimeout(r, state.delay - elapsed));
    }

    activeCount++;
    domainState.set(domain, { ...state, lastTime: now() });

    // evict oldest when map exceeds cap (2.7GB RAM budget)
    if (domainState.size > DOMAIN_MAP_MAX) {
      let oldestDomain = null;
      let oldestTime = Infinity;
      for (const [d, s] of domainState) {
        if (s.lastTime < oldestTime) {
          oldestTime = s.lastTime;
          oldestDomain = d;
        }
      }
      if (oldestDomain !== null) domainState.delete(oldestDomain);
    }
  }

  function release() {
    activeCount = Math.max(0, activeCount - 1);
    if (_waitQueue.length > 0) _waitQueue.shift()();
  }

  /**
   * Record request outcome to adapt the per-domain delay.
   * @param {string} url - Request URL
   * @param {number} latencyMs - Request latency in ms
   * @param {Error} [err] - Error if request failed (triggers backoff)
   * @param {string} [retryAfterHeader] - Retry-After header value, if any
   */
  function recordResult(url, latencyMs, err, retryAfterHeader) {
    const domain = _getDomain(url);
    const state = domainState.get(domain);
    if (!state) return;

    if (err) {
      // why: an explicit Retry-After is itself a rate-limit signal. The crawl path calls
      // this with TIER_EXCEEDED ("All tiers failed for …"), which no message regex matches —
      // without the header widening the gate below never opens and the delay never adapts.
      const isRateLimited =
        RATE_LIMIT_RE.test(err?.message || '') ||
        /503|service.?unavailable/i.test(err?.message || '') ||
        retryAfterHeader != null;
      if (isRateLimited) {
        // ponytail: honor Retry-After before doubling — cleanest signal the server gives
        const retryMs = _parseRetryAfter(retryAfterHeader);
        if (retryMs && retryMs > state.delay) {
          state.delay = Math.min(retryMs, MAX_DELAY_MS);
        } else {
          state.delay = Math.min(state.delay * BLOCK_BACKOFF, MAX_DELAY_MS);
        }
        state.consecutiveBlocks++;
        return;
      }
      // other errors don't adapt delay
      return;
    }

    // success: smooth delay toward observed latency, decay toward base
    state.consecutiveBlocks = 0;
    const target = Math.max(latencyMs, sameDomainDelay);
    state.delay = Math.max(
      sameDomainDelay,
      Math.min((state.delay + target) / 2, MAX_DELAY_MS) * SUCCESS_DECAY,
    );
  }

  /**
   * Check if a domain has been abandoned (too many consecutive blocks).
   * @param {string} url
   * @returns {boolean}
   */
  function isAbandoned(url) {
    const domain = _getDomain(url);
    const state = domainState.get(domain);
    return state?.consecutiveBlocks >= MAX_CONSECUTIVE_BLOCKS;
  }

  // why: _parseRetryAfter has four real branches (delay-seconds, Retry-After: 0, future
  // HTTP-date, past/garbage date) whose only observable is `state.delay`, which no getter
  // exposes — exporting the pure function turns a wall-clock pin into a deterministic one.
  return { throttle, release, recordResult, isAbandoned, _parseRetryAfter };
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
      // AbortError — cancelled branch, don't retry (err may be null/undefined)
      if (err?.name === 'AbortError') {
        console.error(`[retry] ${label} aborted, not retrying`);
        throw err;
      }
      // hoisted above the classification below so the rate-limit branch can test the
      // message text before FETCH_FAILED claims it
      const msg = err?.message ?? String(err);
      const code = err instanceof PagehaulError ? err.code : undefined;
      // Code-first classification for PagehaulError — avoids false positives from message regex.
      // Stays FIRST so a browser timeout/OOM/block/SSRF/captcha-refusal can never be
      // diverted into a rate-limit retry by an incidental "429" in its message.
      if (
        code === 'BROWSER_TIMEOUT' ||
        code === 'BROWSER_CRASH' ||
        code === 'WAF_BLOCKED' ||
        code === 'SSRF_BLOCKED' ||
        code === 'CONTENT_BLOCKED' ||
        // Permanent error codes — never retryable, regardless of message text.
        code === 'NOT_FOUND' ||
        code === 'ABORTED' ||
        code === 'DNS_LOOKUP_FAILED' ||
        code === 'MEMORY_LIMIT' ||
        code === 'BROWSER_UNAVAILABLE' ||
        code === 'INVALID_URL' ||
        code === 'INVALID_PROXY_URL' ||
        code === 'ROBOTS_BLOCKED' ||
        code === 'MAX_BODY_EXCEEDED' ||
        code === 'MAX_HOPS_EXCEEDED' ||
        code === 'SESSION_INVALID_NAME' ||
        code === 'CRAWL_ABORTED' ||
        code === 'PROXY_UNKNOWN_STRATEGY' ||
        code === 'BROWSER_NOT_FOUND'
      ) {
        console.error(`[retry] ${label} non-retryable (${code}): ${redactUrlsInText(err.message)}`);
        throw err;
      }
      // Rate limit — exponential backoff. Throw on last attempt to avoid silent undefined return.
      // why: ordered BEFORE the FETCH_FAILED branch. Every HTTP-tier 429 is wrapped
      // FETCH_FAILED by followRedirects, so with FETCH_FAILED first this branch was dead
      // code for exactly the errors it targets — 429s backed off 1s/2s instead of 2s/4s.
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
      if (code === 'FETCH_FAILED') {
        if (attempt < maxRetries) {
          const delay = (attempt + 1) * 1000;
          console.error(`[retry] ${label} ${code}, retrying in ${delay}ms...`);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        throw err;
      }
      // SSL/DNS errors — don't retry, they won't self-heal
      if (NON_RETRYABLE_RE.test(msg)) {
        console.error(`[retry] ${label} non-retryable: ${redactUrlsInText(msg)}`);
        throw err;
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
          `[retry] ${label} attempt ${attempt + 1} failed: ${redactUrlsInText(msg)}. retrying in ${delay}ms...`,
        );
        await new Promise((r) => setTimeout(r, delay));
      } else {
        throw err;
      }
    }
  }
}
