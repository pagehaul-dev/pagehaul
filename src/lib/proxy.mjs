// SPDX-License-Identifier: MIT
// ─── PROXY ROTATION ──────────────────────────────────────────────────────────
// Proxy selection strategies: round-robin (default), random, weighted.
// Weighted uses optional #weight=N fragment in proxy URLs.
// ponytail: no deps needed — just an array + counter/math.random.

import * as fs from 'node:fs';
import { validatePath } from './ssrf.mjs';
import { PagehaulError, PROXY_UNKNOWN_STRATEGY, PATH_TRAVERSAL } from './errors.mjs';

/**
 * Load proxy URLs from a file (one per line) or a comma-separated string.
 * Format: http://host:port or http://user:pass@host:port
 * Optional weight: http://host:port#weight=3 (parsed, stripped from URL)
 * Lines starting with # are treated as comments.
 * @param {string} source - File path or comma-separated proxy list
 * @returns {{ urls: string[], weights: Map<string, number> }}
 */
export function loadProxyList(source) {
  if (!source || typeof source !== 'string') return { urls: [], weights: new Map() };

  let lines;
  // SEC-AUDIT: validate path before file read to prevent traversal (A-5).
  // Comma-containing strings are proxy lists (URLs contain /), not file paths.
  // URL schemes (http://, https://) are proxy URLs, not file paths.
  // Only validate file paths (no comma, no URL scheme, but contains / or \).
  const isCommaList = source.includes(',');
  const looksLikeUrl = /^(https?:|socks[45]?:)/i.test(source);
  const looksLikePath =
    !isCommaList && !looksLikeUrl && (source.includes('/') || source.includes('\\'));
  let validatedPath = null;
  if (looksLikePath) {
    try {
      validatedPath = validatePath(source);
    } catch {
      // Path outside CWD/homedir — reject, do not fall back to raw read
    }
  }

  if (validatedPath !== null) {
    // Path validated — read file contents
    lines = fs
      .readFileSync(validatedPath, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
  } else if (looksLikePath) {
    // SEC: path failed validation — reject, do not fall back to raw read
    throw new PagehaulError(PATH_TRAVERSAL, `Proxy list path rejected by security validation`);
  } else {
    // Not a path — treat as comma-separated proxy list
    lines = source
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const urls = [];
  const weights = new Map();
  for (const line of lines) {
    // Parse optional #weight=N fragment
    const hashIdx = line.lastIndexOf('#');
    if (hashIdx !== -1) {
      const fragment = line.slice(hashIdx + 1);
      const weightMatch = fragment.match(/^weight=(\d+)$/);
      if (weightMatch) {
        const url = line.slice(0, hashIdx);
        const weight = Math.min(parseInt(weightMatch[1], 10) || 1, 100);
        urls.push(url);
        if (weight > 0) weights.set(url, weight);
        continue;
      }
    }
    urls.push(line);
  }

  return { urls, weights };
}

/**
 * Create a proxy rotator with a selection strategy.
 * @param {string[]} proxies - Array of proxy URLs
 * @param {object} [opts]
 * @param {string} [opts.strategy='round-robin'] - 'round-robin' | 'random' | 'weighted'
 * @param {Map<string,number>} [opts.weights] - Per-URL weights (used by weighted strategy)
 * @returns {{ next: function(): string|null, count: number, strategy: string }}
 */
export function createRotator(proxies, opts = {}) {
  if (!proxies || proxies.length === 0)
    return {
      next: () => null,
      count: 0,
      strategy: 'round-robin',
      recordTiming() {},
      getStats() {
        return {};
      },
    };
  const { strategy = 'round-robin', weights } = opts;

  if (strategy === 'random') {
    return {
      next: () => proxies[Math.floor(Math.random() * proxies.length)],
      count: proxies.length,
      strategy: 'random',
      recordTiming() {},
      getStats() {
        return {};
      },
    };
  }

  if (strategy === 'weighted') {
    if (weights && weights.size > 0) {
      // Build weighted pool: each proxy repeated by its weight (default weight=1)
      const pool = [];
      for (const p of proxies) {
        const w = Math.min(weights.get(p) || 1, 100);
        for (let i = 0; i < w; i++) pool.push(p);
      }
      let idx = 0;
      return {
        next: () => pool[idx++ % pool.length],
        count: proxies.length,
        strategy: 'weighted',
        recordTiming() {},
        getStats() {
          return {};
        },
      };
    }
    // ponytail: weighted without weights — falls back to round-robin (existing behavior)
  }

  // ponytail: adaptive strategy — tracks response times, prefers faster proxies
  // EMA (exponential moving average) with α=0.3; falls back to round-robin
  // until all proxies have at least one timing sample.
  if (strategy === 'adaptive') {
    const ema = new Map(); // proxy → EMA latency
    let roundIdx = 0;
    return {
      next() {
        // round-robin until every proxy has a sample
        if (ema.size < proxies.length) {
          return proxies[roundIdx++ % proxies.length];
        }
        // pick proxy with lowest EMA latency
        let best = proxies[0];
        let bestEma = ema.get(best);
        for (let i = 1; i < proxies.length; i++) {
          const e = ema.get(proxies[i]);
          if (e < bestEma) {
            best = proxies[i];
            bestEma = e;
          }
        }
        return best;
      },
      count: proxies.length,
      strategy: 'adaptive',
      /**
       * Record response time for a proxy. Updates EMA.
       * @param {string} proxy - Proxy URL
       * @param {number} ms - Response time in milliseconds
       */
      recordTiming(proxy, ms) {
        const prev = ema.get(proxy);
        // ponytail: α=0.3 — recent samples weighted 30%, history 70%
        ema.set(proxy, prev === undefined ? ms : 0.3 * ms + 0.7 * prev);
      },
      /** @returns {Object<string, number>} Per-proxy average latency (redacted keys) */
      getStats() {
        const stats = {};
        for (const [p, e] of ema) stats[redactProxy(p)] = Math.round(e);
        return stats;
      },
    };
  }

  // ponytail: fail-fast on unknown strategy — silent fallback hides config bugs
  // weighted without weights falls through here as round-robin (handled above)
  if (strategy !== 'round-robin' && strategy !== 'weighted') {
    throw new PagehaulError(
      PROXY_UNKNOWN_STRATEGY,
      `Unknown proxy strategy: '${strategy}' — use round-robin, random, weighted, or adaptive`,
    );
  }

  // Default: round-robin
  let idx = 0;
  return {
    next: () => proxies[idx++ % proxies.length],
    count: proxies.length,
    strategy: 'round-robin',
    recordTiming() {},
    getStats() {
      return {};
    },
  };
}

/**
 * Redact credentials and query secrets from a proxy URL for safe logging.
 * "http://user:pass@host:port?token=X" → "http://***:***@host:port/?"
 * SEC-063: ALWAYS use this function when logging proxy URLs. Never log raw proxy URLs.
 *
 * Query and fragment are stripped even when there are no userinfo credentials. A
 * proxy URL is still a URL, and `redactUrl` (ssrf.mjs) has always cleared both —
 * this helper did not, which left two live leaks: every credentialed proxy leaked
 * its query string, and a credential-free proxy skipped redaction entirely and was
 * returned verbatim. Verified 2026-10-03 before the fix:
 *   http://user:pass@host:8080?token=SECRET -> http://***:***@host:8080/?token=SECRET
 *   http://host:8080?token=SECRET           -> http://host:8080?token=SECRET
 * @param {string} proxyUrl - Proxy URL that may contain credentials or query secrets
 * @returns {string} Redacted URL safe for log output
 */
export function redactProxy(proxyUrl) {
  if (!proxyUrl) return 'none';
  try {
    const u = new URL(proxyUrl);
    u.search = '';
    u.hash = '';
    if (u.username || u.password) {
      u.username = '***';
      u.password = '***';
    }
    return u.href;
  } catch {
    return '[invalid proxy URL]';
  }
}

/**
 * Get proxy URL from standard environment variables.
 * Checks: HTTP_PROXY → HTTPS_PROXY → ALL_PROXY (first non-empty wins).
 * Respects NO_PROXY for host bypass (returns null for NO_PROXY-matched hosts).
 * Known limitations: does not handle CIDR, port-suffixed, or wildcard-prefix NO_PROXY entries.
 * @param {string} [targetHost] - Target hostname to check against NO_PROXY
 * @returns {string|null} Proxy URL from env, or null
 */
export function getEnvProxy(targetHost) {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  if (targetHost && noProxy) {
    const hosts = noProxy.split(',').map((h) => h.trim().toLowerCase());
    if (hosts.includes('*')) return null;
    const h = targetHost.toLowerCase();
    // Handle both bare entry (example.com) and leading-dot entry (.example.com)
    if (
      hosts.some((entry) => {
        if (entry.startsWith('.')) {
          return h === entry.slice(1) || h.endsWith(entry);
        }
        return h === entry || h.endsWith('.' + entry);
      })
    )
      return null;
  }
  return (
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    null
  );
}
