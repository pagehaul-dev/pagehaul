// SPDX-License-Identifier: MIT
// Serve handler helpers: query parsing, SSRF guard, domain rate limiting,
// concurrency semaphore, in-flight tracking, and /metrics. Imported by
// serve-route-handlers.mjs; re-exported intact via serve-handlers.mjs so no
// consumer surface changes.
import { jsonRes, resolveTenantId, scrapeSemaphore } from './serve-helpers.mjs';
import { validateUrl, redactUrl, ssrfBlockedError } from './ssrf.mjs';
import { VALID_TIERS, VALID_FORMATS, normalizeTimeout, TLS_PROFILES } from './constants.mjs';
import {
  PagehaulError,
  INVALID_URL,
  INVALID_TIER,
  MISSING_FIELD,
  FORMAT_INVALID,
  DNS_LOOKUP_FAILED,
  URL_TOO_LONG,
} from './errors.mjs';
import { handleMetricsResponse, getCombinedMetricsSnapshot } from './metrics.mjs';
import { DOMAIN_MAP_MAX } from './fetch-cookies.mjs';

// ─── SSRF GUARD ──────────────────────────────────────────────────────────

/**
 * Validate URL via SSRF check. Returns early with JSON error if blocked/DNS-failed.
 * Callers must return the result: `if (await requireValidUrl(url, res)) return;`
 * @param {string} url
 * @param {object} res - HTTP response object
 * @returns {Promise<boolean>} true if blocked (caller should return), false if OK
 */
export async function requireValidUrl(url, res) {
  try {
    if (!(await validateUrl(url))) {
      jsonRes(res, 400, { ok: false, error: ssrfBlockedError(url), code: 'SSRF_BLOCKED' });
      return true;
    }
  } catch (err) {
    if (err?.code === DNS_LOOKUP_FAILED) {
      jsonRes(res, 400, { ok: false, error: ssrfBlockedError(url), code: 'DNS_LOOKUP_FAILED' });
      return true;
    }
    throw err;
  }
  return false;
}

// ─── QUERY PARSER ─────────────────────────────────────────────────────────

// FUZZ-051: cap URL length at the HTTP entry point — prevents URL-length DoS
// and potential buffer/proxy issues. Declared here (above parseScrapeQuery)
// so the length check in parseScrapeQuery reads in source order.
export const MAX_SCRAPE_URL_LENGTH = 8192;

/**
 * Parse and validate scrape query parameters.
 * @param {Object} query - Parsed URL search params
 * @returns {Object} Validated { url, tier, format, selector }
 * @throws {Error} On missing url, invalid tier/format, or SSRF block
 */
export async function parseScrapeQuery(query) {
  const url = query.url;
  if (!url) throw new PagehaulError(MISSING_FIELD, 'url parameter required');

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new PagehaulError(INVALID_URL, 'url must be a valid URL (http:// or https://)');
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol))
    throw new PagehaulError(INVALID_URL, 'url must use http:// or https://');

  const tier = (query.tier || 'auto').toLowerCase();
  if (!VALID_TIERS.includes(tier))
    throw new PagehaulError(
      INVALID_TIER,
      `invalid tier '${query.tier}' — use: ${VALID_TIERS.join(', ')}`,
    );

  const format = (query.format || 'markdown').toLowerCase();
  if (!VALID_FORMATS.includes(format))
    throw new PagehaulError(
      FORMAT_INVALID,
      `invalid format '${query.format}' — use: ${VALID_FORMATS.join(', ')}`,
    );

  // FUZZ-051: cap URL length at the HTTP entry point before the URL reaches
  // scrapeUrl — prevents URL-length DoS and potential buffer/proxy issues.
  if (url.length > MAX_SCRAPE_URL_LENGTH)
    throw new PagehaulError(
      URL_TOO_LONG,
      `URL too long — max ${MAX_SCRAPE_URL_LENGTH} chars: ${redactUrl(url)}`,
    );

  const selector = query.selector || undefined;
  // TLS client profile for connection coherence (Task 1)
  const tlsProfile = query.tlsProfile || undefined;
  if (tlsProfile && !TLS_PROFILES[tlsProfile]) {
    throw new PagehaulError(
      INVALID_TIER,
      `invalid tlsProfile '${tlsProfile}' — use: ${Object.keys(TLS_PROFILES).join(', ')}`,
    );
  }
  // no-check-robots: when present, skips robots.txt check for this scrape
  const checkRobots = query['no-check-robots'] !== 'true' && query['no-check-robots'] !== true;
  // why: normalizeTimeout applies the shared 100ms floor + 120s clamp — the old
  // Math.min bypassed the floor, so ?timeout=10 hit AbortSignal.timeout(10).
  const timeout = normalizeTimeout(query.timeout, 15_000);
  return { url, tier, format, selector, timeout, tlsProfile, checkRobots };
}

// ─── IN-FLIGHT DEDUP ──────────────────────────────────────────────────────
// why: prevents duplicate Chromium launches for identical concurrent requests.
export const _inflight = new Map();

// ─── CONCURRENCY SEMAPHORE ─────────────────────────────────────────────────
// why: limits concurrent browser scrapes to 2. Each Chromium instance costs ~200-350MB RAM.
export const MAX_CONCURRENT = 2;

// scrapeSemaphore is imported from serve-helpers.mjs — one shared instance (cap 2)
// across the HTTP scrape/extract endpoints and the MCP scrape tool.

let _active = 0;
// SEC-AUDIT: per-domain minimum-interval limiter for scrape endpoint
// prevents rapid-fire requests to a single domain (resource exhaustion + target bans)
const _domainLastScrape = new Map(); // Map<domain, timestamp>
export const SCRAPE_DOMAIN_MIN_MS = 500; // 500ms between scrapes per domain
// why: allow disabling domain rate limiter for tests that need to exercise concurrency semaphore
const DISABLE_DOMAIN_RATE = process.env.PAGEHAUL_DISABLE_DOMAIN_RATE === '1';
export function _checkDomainRate(url) {
  if (DISABLE_DOMAIN_RATE) return true;
  const domain = new URL(url).hostname;
  const now = Date.now();
  const last = _domainLastScrape.get(domain) || 0;
  if (now - last < SCRAPE_DOMAIN_MIN_MS) {
    return false; // rate limited
  }
  // LRU eviction — delete before set moves entry to end of iteration order.
  // This prevents the hottest domain from being evicted first (FIFO bug).
  if (_domainLastScrape.size >= DOMAIN_MAP_MAX) {
    _domainLastScrape.delete(_domainLastScrape.keys().next().value);
  }
  _domainLastScrape.delete(domain); // LRU: move to end of iteration order
  _domainLastScrape.set(domain, now);
  return true; // allowed
}
// test reset — prevents cross-test contamination from module-level Map
export function _resetDomainRate() {
  _domainLastScrape.clear();
}

// ponytail: acquire() returns the release fn — no shared slot, no leak on overlapping requests
export const acquire = async () => {
  const releaseSlot = await scrapeSemaphore.acquire();
  _active++;
  return () => {
    _active = Math.max(0, _active - 1);
    releaseSlot();
  };
};

// ─── /METRICS ─────────────────────────────────────────────────────────────

/**
 * Handle GET /metrics?format=json|prometheus
 * Returns Prometheus metrics by default, JSON when ?format=json
 * Includes in-flight scrapes with trace IDs for observability
 */
export async function handleMetrics(req, res) {
  const url = new URL(req.url, req.baseUrl);
  const format = url.searchParams.get('format') || 'prometheus';

  const tenantId = resolveTenantId(req);
  const inflight = getInflightScrapes(tenantId);

  if (format === 'json') {
    const snapshot = getCombinedMetricsSnapshot(getActiveCount());
    // Add in-flight scrape details with trace context.
    // why: omit the raw dedupKey (it embeds the unredacted URL) and redact the
    // URL so /metrics JSON never leaks a credential-bearing query string.
    snapshot.json.inflight = inflight.map((entry) => {
      const out = { ...entry, url: redactUrl(entry.url) };
      delete out.dedupKey;
      return out;
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(snapshot.json, null, 2));
    return;
  }

  // Prometheus format - delegate to existing handler
  handleMetricsResponse(req, res, getActiveCount());
}

// ─── IN-FLIGHT TRACKING WITH TRACE IDs ──────────────────────────────────────
// why: expose in-flight scrape details (traceId, url, tier) for /metrics and debugging
// Each entry stores: { promise, traceId, spanId, url, tier, format, tenantId, startedAt }
const _inflightMeta = new Map();

// why: optional tenantId filter so /metrics only shows the caller's own
// in-flight scrapes — multi-tenant isolation for the diagnostics view. The
// no-arg call stays backward-compatible (returns everything with the full
// dedupKey) for the coverage pin and existing callers; handleMetrics JSON is
// where the url is redacted and dedupKey omitted, not here.
export function getInflightScrapes(tenantId) {
  const now = Date.now();
  const result = [];
  for (const [key, meta] of _inflightMeta.entries()) {
    if (tenantId !== undefined && meta.tenantId !== tenantId) continue;
    result.push({
      dedupKey: key,
      traceId: meta.traceId,
      spanId: meta.spanId,
      url: meta.url,
      tier: meta.tier,
      format: meta.format,
      startedAt: meta.startedAt,
      elapsedMs: now - meta.startedAt,
    });
  }
  return result;
}

// Helper to track in-flight with trace context
export function trackInflight(key, meta) {
  _inflightMeta.set(key, meta);
  return meta;
}

export function untrackInflight(key) {
  _inflightMeta.delete(key);
}

// expose _active for /metrics
export function getActiveCount() {
  return _active;
}
