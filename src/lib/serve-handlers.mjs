// SPDX-License-Identifier: MIT
// Route handlers — scrape, crawl, extract, map, health endpoints.
// why: extracted from serve.mjs to keep entry point under 200 lines.

import { randomUUID } from 'node:crypto';
import {
  validateUrl,
  redactUrl,
  redactUrlsInText,
  ssrfBlockedError,
  stripBidiChars,
  stripBidiFromResult,
} from './ssrf.mjs';
import {
  VALID_TIERS,
  VALID_FORMATS,
  normalizeTimeout,
  IMPERSONATE_PROFILES,
} from './constants.mjs';
import {
  PagehaulError,
  INVALID_URL,
  INVALID_TIER,
  MISSING_FIELD,
  FORMAT_INVALID,
  DNS_LOOKUP_FAILED,
  URL_TOO_LONG,
} from './errors.mjs';
import { normalizeUrl } from './cache.mjs';
import { fetchAndExtract } from './extract.mjs';
import { fetchSitemap } from './robots.mjs';
import { DOMAIN_MAP_MAX } from './fetch.mjs';
import { recordScrape, recordScrapeMetrics, handleMetricsResponse } from './metrics.mjs';
import { scrapeUrl } from './scrape.mjs';
import { createLogger } from './logger.mjs';
import {
  jsonRes,
  jsonError,
  parseQuery,
  createSemaphore,
  resolveTenantId,
  checkAuth,
} from './serve-helpers.mjs';

// ─── SSRF GUARD ──────────────────────────────────────────────────────────

/**
 * Validate URL via SSRF check. Returns early with JSON error if blocked/DNS-failed.
 * Callers must return the result: `if (await requireValidUrl(url, res)) return;`
 * @param {string} url
 * @param {object} res - HTTP response object
 * @returns {Promise<boolean>} true if blocked (caller should return), false if OK
 */
async function requireValidUrl(url, res) {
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
const MAX_SCRAPE_URL_LENGTH = 8192;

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
  // Impersonation profile for TLS fingerprinting (Task 1)
  const impersonate = query.impersonate || undefined;
  if (impersonate && !IMPERSONATE_PROFILES[impersonate]) {
    throw new PagehaulError(
      INVALID_TIER,
      `invalid impersonate '${impersonate}' — use: ${Object.keys(IMPERSONATE_PROFILES).join(', ')}`,
    );
  }
  // why: normalizeTimeout applies the shared 100ms floor + 120s clamp — the old
  // Math.min bypassed the floor, so ?timeout=10 hit AbortSignal.timeout(10).
  const timeout = normalizeTimeout(query.timeout, 15_000);
  return { url, tier, format, selector, timeout, impersonate };
}

// ─── IN-FLIGHT DEDUP ──────────────────────────────────────────────────────
// why: prevents duplicate Chromium launches for identical concurrent requests.
const _inflight = new Map();

// ─── CONCURRENCY SEMAPHORE ─────────────────────────────────────────────────
// why: limits concurrent browser scrapes to 2. Each Chromium instance costs ~200-350MB RAM.
const MAX_CONCURRENT = 2;
const scrapeSemaphore = createSemaphore(
  MAX_CONCURRENT,
  30000,
  'semaphore timeout — too many concurrent scrapes',
);

let _active = 0;
// SEC-AUDIT: per-domain minimum-interval limiter for scrape endpoint
// prevents rapid-fire requests to a single domain (resource exhaustion + target bans)
const _domainLastScrape = new Map(); // Map<domain, timestamp>
const SCRAPE_DOMAIN_MIN_MS = 500; // 500ms between scrapes per domain
// why: allow disabling domain rate limiter for tests that need to exercise concurrency semaphore
const DISABLE_DOMAIN_RATE = process.env.PAGEHAUL_DISABLE_DOMAIN_RATE === '1';
function _checkDomainRate(url) {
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
const _acquire = async () => {
  const releaseSlot = await scrapeSemaphore.acquire();
  _active++;
  return () => {
    _active = Math.max(0, _active - 1);
    releaseSlot();
  };
};

export const acquire = _acquire;
export { MAX_CONCURRENT };

// ─── ROUTE HANDLERS ────────────────────────────────────────────────────────

export function handleRoot(_req, res) {
  jsonRes(res, 200, {
    name: 'pagehaul',
    // ponytail: no version — leaks implementation detail to unauthenticated callers
    endpoints: {
      'GET /': 'Server info (this page)',
      'GET /health': 'Health check',
      'GET /scrape?url=<url>&tier=<tier>&format=<format>&selector=<css>': 'Scrape a URL',
      'GET /crawl?url=<url>&depth=<n>&maxPages=<n>': 'Best-first deep crawl (streaming JSONL)',
      'GET /extract?url=<url>&extract=<spec>': 'Structured extraction (e.g. extract=title=h1|text)',
      'GET /map?url=<url>': 'Fetch sitemap.xml URLs',
      'GET /metrics': 'Prometheus metrics (text format)',
    },
    defaults: { tier: 'auto', format: 'markdown' },
  });
}

export function handleHealth(req, res) {
  // Rate limiting is enforced by the global guard in serve.mjs — single chokepoint (F27)
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.searchParams.get('deep') === 'true') {
    // why: /health is dispatched BEFORE checkAuth (serve.mjs:84 vs :86) so the shallow
    // probe stays public — load balancers depend on it. The deep probe must not inherit
    // that exemption: it reports live DNS state and memory headroom.
    // Body matches serve.mjs:87 so both auth gates answer identically.
    if (!checkAuth(req)) return jsonRes(res, 401, { ok: false, error: 'unauthorized' });
    return handleHealthDeep(req, res);
  }

  jsonRes(res, 200, { ok: true });
}

async function handleHealthDeep(_req, res) {
  const checks = {};

  try {
    const { lookup } = await import('node:dns');
    await new Promise((resolve, reject) =>
      lookup('example.com', (err, addr) => (err ? reject(err) : resolve(addr))),
    );
    checks.dns = 'ok';
  } catch {
    checks.dns = 'failed';
  }

  const rssMB = Math.round(process.memoryUsage().rss / 1024 / 1024);
  checks.memory = { ok: rssMB < 2048 };
  checks.tiers = { ultralight: true, light: true };

  const ok = checks.dns === 'ok' && checks.memory.ok;
  // why: handleHealthDeep needs addCors — import from serve-helpers inline to avoid circular
  const { addCors } = await import('./serve-helpers.mjs');
  addCors(_req, res);
  res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok, checks }));
}

/**
 * Handle GET /metrics?format=json|prometheus
 * Returns Prometheus metrics by default, JSON when ?format=json
 * Includes in-flight scrapes with trace IDs for observability
 */
export async function handleMetrics(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const format = url.searchParams.get('format') || 'prometheus';

  const inflight = getInflightScrapes();

  if (format === 'json') {
    const snapshot = handleMetricsResponse({}, {}, getActiveCount()); // gets JSON from metrics.mjs
    // Add in-flight scrape details with trace context
    snapshot.json.inflight = inflight;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(snapshot.json, null, 2));
    return;
  }

  // Prometheus format - delegate to existing handler
  handleMetricsResponse(req, res, getActiveCount());
}

export async function handleScrape(req, res) {
  // Extract trace context for structured logging
  const traceId = req.traceId;
  const spanId = req.spanId;
  const log = createLogger({ module: 'serve', traceId, spanId });

  let releaseScrape;
  try {
    releaseScrape = await acquire();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent scrapes — try again shortly.',
      code: 'CONCURRENCY_LIMIT',
    });
  }
  let params;
  let scrapeStartTime;
  try {
    const query = parseQuery(req.url);

    try {
      params = await parseScrapeQuery(query);
    } catch (err) {
      return jsonError(res, 400, 'Invalid request', err);
    }

    // SEC: SSRF validation BEFORE cache read — prevents serving cached content for internal URLs
    if (await requireValidUrl(params.url, res)) return;

    // SEC-AUDIT: per-domain rate check — BEFORE cache and dedup to fail fast
    if (!_checkDomainRate(params.url)) {
      return jsonRes(res, 429, {
        ok: false,
        error: `Rate limit: ${new URL(params.url).hostname} — wait ${SCRAPE_DOMAIN_MIN_MS}ms between scrapes`,
      });
    }

    // Resolve tenantId for domain intelligence
    const tenantId = resolveTenantId(req);
    scrapeStartTime = Date.now();

    // why: in-flight dedup — if an identical scrape is already running, wait for it
    const dedupKey = `${normalizeUrl(params.url)}|${params.tier}|${params.format}|${params.selector || ''}|${params.impersonate || ''}|${tenantId}`;
    let inflightPromise = _inflight.get(dedupKey);
    if (!inflightPromise) {
      // ponytail: 150s TTL — above server 120s requestTimeout, prevents stale entries
      // if response handler is killed before promise settles
      const INFLIGHT_TTL_MS = 150_000;
      const cleanupTimer = setTimeout(() => {
        if (_inflight.get(dedupKey) === inflightPromise) {
          _inflight.delete(dedupKey);
          untrackInflight(dedupKey);
        }
      }, INFLIGHT_TTL_MS);
      // SEC-AUDIT: per-request cookie jar isolation — each HTTP request gets its own jar
      // to prevent cross-user cookie leakage in multi-user server mode.
      // Compliance check: default on, opt-out via ?no-check-robots=true
      const checkRobots =
        params['no-check-robots'] !== 'true' && params['no-check-robots'] !== true;
      inflightPromise = scrapeUrl(params.url, params.tier, params.format, {
        selector: params.selector,
        timeout: params.timeout,
        _jar: new Map(),
        skipThrottle: true, // single-scrape: throttle only matters for crawl politeness
        tenantId,
        impersonate: params.impersonate,
        checkRobots,
        traceId,
        spanId,
      })
        .then(({ content, tier, waf, format, contentLength, elapsed }) => {
          return { content, tier, waf, format, contentLength, elapsed };
        })
        .catch((err) => {
          clearTimeout(cleanupTimer);
          if (_inflight.get(dedupKey) === inflightPromise) {
            _inflight.delete(dedupKey);
            untrackInflight(dedupKey);
          }
          throw err;
        })
        .finally(() => {
          clearTimeout(cleanupTimer);
          if (_inflight.get(dedupKey) === inflightPromise) {
            _inflight.delete(dedupKey);
            untrackInflight(dedupKey);
          }
        });
      _inflight.set(dedupKey, inflightPromise);
      // Track in-flight with trace context for observability
      trackInflight(dedupKey, {
        traceId,
        spanId,
        url: params.url,
        tier: params.tier,
        format: params.format,
        startedAt: Date.now(),
      });
    }
    // SEC: wall-clock deadline — scrapeUrl chains tier timeouts (worst case tens of minutes).
    // Without this, 2 concurrent attacker requests hold both semaphore slots indefinitely.
    const SCRAPE_DEADLINE_MS = 90_000;
    const {
      content,
      tier,
      waf,
      format: fmt,
      contentLength,
      elapsed,
    } = await Promise.race([
      inflightPromise,
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new PagehaulError('SCRAPE_TIMEOUT', 'Scrape timeout — target too slow')),
          SCRAPE_DEADLINE_MS,
        ),
      ),
    ]);
    recordScrape('ok');
    recordScrapeMetrics({
      tier,
      latencyMs: elapsed ?? Date.now() - scrapeStartTime,
      outcome: 'ok',
      url: params.url,
      traceId,
      spanId,
    });
    let responseContent = content;
    if (params.format === 'json' && typeof content === 'string') {
      try {
        responseContent = JSON.parse(content);
      } catch {
        /* keep as string */
      }
    }
    jsonRes(res, 200, {
      ok: true,
      tier,
      format: fmt || params.format,
      content: responseContent,
      waf,
      contentLength,
      elapsed,
    });
  } catch (err) {
    const redacted = params?.url ? redactUrl(params.url) : 'unknown';
    log.error(`scrape error: ${redactUrlsInText(err.message)} (url: ${redacted})`);
    recordScrape('error');
    recordScrapeMetrics({
      tier: params.tier,
      latencyMs: Date.now() - scrapeStartTime,
      outcome: 'error',
      url: params.url,
      traceId,
      spanId,
      errorTaxonomy: err.code || 'SCRAPE_ERROR',
    });
    jsonError(res, 500, 'Scrape failed (details logged server-side)', err);
  } finally {
    releaseScrape();
  }
}

export async function handleExtract(req, res) {
  // Extract trace context for structured logging
  const traceId = req.traceId;
  const spanId = req.spanId;
  const log = createLogger({ module: 'serve', traceId, spanId });

  const query = parseQuery(req.url);

  const url = query.url;
  if (!url) return jsonRes(res, 400, { ok: false, error: 'url parameter required' });
  const extractSpec = query.extract;
  if (!extractSpec) return jsonRes(res, 400, { ok: false, error: 'extract parameter required' });

  // Explicit error for removed LLM extraction feature
  if (query['llm-extract'] === 'true') {
    return jsonRes(res, 400, {
      ok: false,
      error: 'LLM extraction removed. Use CSS selectors with extract parameter.',
      code: 'LLM_REMOVED',
    });
  }

  if (await requireValidUrl(url, res)) return;

  const tenantId = resolveTenantId(req);

  let releaseExtract;
  try {
    releaseExtract = await acquire();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent requests — try again shortly.',
      code: 'CONCURRENCY_LIMIT',
    });
  }
  let extractStartTime;
  try {
    // SEC: wall-clock deadline — /extract has no natural timeout ceiling.
    const EXTRACT_DEADLINE_MS = 60_000;
    extractStartTime = Date.now();
    const result = await Promise.race([
      fetchAndExtract(url, extractSpec, {
        timeout: Math.min(Number(query.timeout) || 15000, 60000),
        _jar: new Map(),
        tenantId,
        traceId,
        spanId,
      }),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new PagehaulError('SCRAPE_TIMEOUT', 'Extraction timeout')),
          EXTRACT_DEADLINE_MS,
        ),
      ),
    ]);
    // SEC: strip bidi override chars from extract field values — shared via item 4.
    stripBidiFromResult(result);
    jsonRes(res, 200, { ok: true, content: result });
    recordScrape('ok');
    recordScrapeMetrics({
      tier: 'auto',
      latencyMs: Date.now() - extractStartTime,
      outcome: 'ok',
      url,
      traceId,
      spanId,
    });
  } catch (err) {
    recordScrape('error');
    recordScrapeMetrics({
      tier: 'auto',
      latencyMs: Date.now() - extractStartTime,
      outcome: 'error',
      url,
      traceId,
      spanId,
      errorTaxonomy: err.code || 'EXTRACT_ERROR',
    });
    log.error(`extract failed: ${redactUrl(url)} — ${redactUrlsInText(err.message)}`);
    return jsonError(res, 500, 'Extraction failed (details logged server-side)', err);
  } finally {
    releaseExtract();
  }
}

export async function handleMap(req, res) {
  // Extract trace context for structured logging
  const traceId = req.traceId;
  const spanId = req.spanId;
  const log = createLogger({ module: 'serve', traceId, spanId });

  const query = parseQuery(req.url);
  const url = query.url;
  if (!url) return jsonRes(res, 400, { ok: false, error: 'url parameter required' });

  if (await requireValidUrl(url, res)) return;

  let mapStartTime;
  try {
    mapStartTime = Date.now();
    let rawUrls = await fetchSitemap(url);
    // F8: if no URLs found, discover sitemap via robots.txt Sitemap: + /sitemap.xml probe
    if (rawUrls.length === 0) {
      const { discoverSitemapUrl } = await import('./robots.mjs');
      const discovered = await discoverSitemapUrl(url);
      if (discovered && discovered !== url) rawUrls = await fetchSitemap(discovered);
    }
    const urls = [];
    for (const u of rawUrls) {
      // SEC: skip URLs with DNS failures instead of crashing the entire sitemap
      try {
        if (await validateUrl(u)) urls.push(u);
      } catch {
        // DNS lookup failed for this URL — skip, don't abort the whole sitemap
      }
    }
    // M1: strip bidi override chars from map endpoint URLs
    const strippedUrls = urls.map(stripBidiChars);
    jsonRes(res, 200, { ok: true, urls: strippedUrls, count: strippedUrls.length });
    recordScrape('ok');
    recordScrapeMetrics({
      tier: 'auto',
      latencyMs: Date.now() - mapStartTime,
      outcome: 'ok',
      url,
      traceId,
      spanId,
    });
  } catch (err) {
    recordScrape('error');
    recordScrapeMetrics({
      tier: 'auto',
      latencyMs: Date.now() - mapStartTime,
      outcome: 'error',
      url,
      traceId,
      spanId,
      errorTaxonomy: err.code || 'SITEMAP_ERROR',
    });
    log.error('sitemap fetch failed', { url: redactUrl(url) });
    jsonError(res, 502, 'Sitemap fetch failed', err);
  }
}

// ─── CRAWL CONCURRENCY GUARD ──────────────────────────────────────────────
// SEC-045: limits concurrent crawls — each can consume 100+ pages of HTML in memory
const MAX_CONCURRENT_CRAWLS = 3;
const crawlSemaphore = createSemaphore(
  MAX_CONCURRENT_CRAWLS,
  60000,
  'crawl semaphore timeout — too many concurrent crawls',
);

export async function handleCrawl(req, res) {
  // Extract trace context for structured logging
  const traceId = req.traceId;
  const spanId = req.spanId;
  const log = createLogger({ module: 'serve', traceId, spanId });
  const crawlStartTime = Date.now();

  const query = parseQuery(req.url);
  const url = query.url;
  if (!url) return jsonRes(res, 400, { ok: false, error: 'url parameter required' });

  if (await requireValidUrl(url, res)) return;

  const tenantId = resolveTenantId(req);

  const { normalizeCrawlParams } = await import('./crawl.mjs');
  const { depth, maxPages, delay, throttle, maxConcurrent, checkRobots } =
    normalizeCrawlParams(query);
  // Entry-point symmetry: ?tier= now caps the crawl at every entry point
  // (CLI passed it since F11a; HTTP/MCP silently ignored it before).
  let tier;
  if (query.tier) {
    const t = query.tier.toLowerCase();
    if (!VALID_TIERS.includes(t)) {
      return jsonRes(res, 400, {
        ok: false,
        error: `invalid tier '${query.tier}' — use: ${VALID_TIERS.join(', ')}`,
        code: 'INVALID_TIER',
      });
    }
    tier = t;
  }

  let crawlRelease;
  try {
    crawlRelease = await crawlSemaphore.acquire();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent crawls — try again shortly.',
      code: 'CONCURRENCY_LIMIT',
    });
  }

  const checkpoint = !!query.checkpoint;
  let tierHintFile = null;
  if (query.tierHint) {
    try {
      const parsed = JSON.parse(query.tierHint);
      const { validateTierHint } = await import('./tier-decision.mjs');
      validateTierHint(parsed);
      const { writeFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      tierHintFile = join('/tmp', `pagehaul-tierhint-${randomUUID()}.json`);
      await writeFile(tierHintFile, JSON.stringify(parsed), { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if (err.message.includes('Invalid tier'))
        return jsonRes(res, 400, { ok: false, error: 'Invalid tier configuration' });
      return jsonRes(res, 400, { ok: false, error: 'Invalid tierHint JSON' });
    }
  }
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  let outcome = 'ok';
  // SEC: wall-time deadline — server.requestTimeout=120s silently kills the
  // response mid-stream. Enforce a 100s deadline to return a clean error.
  const deadline = Date.now() + 100_000;
  try {
    const { crawl } = await import('./crawl.mjs');
    // SEC-AUDIT: per-crawl cookie jar isolation — shared within crawl for session continuity,
    // isolated between concurrent crawls to prevent cross-user cookie leakage.
    for await (const result of crawl(url, {
      maxDepth: depth,
      maxPages,
      delay,
      checkpoint,
      tierHintFile,
      tier,
      timeout: query.timeout, // floor+clamp inside crawl() via normalizeTimeout
      throttle,
      maxConcurrent,
      checkRobots,
      _jar: new Map(),
      tenantId,
      traceId,
      spanId,
    })) {
      if (Date.now() > deadline) {
        res.write(
          JSON.stringify({ $error: `[SCRAPE_TIMEOUT] Crawl timeout — partial results returned` }) +
            '\n',
        );
        outcome = 'timeout';
        break;
      }
      const { html: _html, ...safeResult } = result; // eslint-disable-line no-unused-vars -- strip html for XSS safety
      // SEC: strip bidi override chars from discovered links AND the result url — shared via item 4.
      stripBidiFromResult(safeResult);
      res.write(JSON.stringify(safeResult) + '\n');
    }
  } catch (err) {
    outcome = 'error';
    log.error(`crawl error: ${redactUrlsInText(err.message)} (url: ${redactUrl(url)})`);
    const code = err.code || 'CRAWL_STREAM_ERROR';
    res.write(JSON.stringify({ $error: `[${code}] ${redactUrlsInText(err.message)}` }) + '\n');
  } finally {
    if (tierHintFile) {
      try {
        (await import('node:fs')).unlinkSync(tierHintFile);
      } catch {
        /* intentionally empty: cleanup error non-fatal */
      }
    }
    if (crawlRelease) crawlRelease();
    recordScrape(outcome);
    recordScrapeMetrics({
      tier: tier ?? 'auto',
      latencyMs: Date.now() - crawlStartTime,
      outcome,
      url,
      traceId,
      spanId,
      ...(outcome === 'error' ? { errorTaxonomy: 'CRAWL_ERROR' } : {}),
    });
    res.end();
  }
}

// expose _active for /metrics
export function getActiveCount() {
  return _active;
}

// ─── IN-FLIGHT TRACKING WITH TRACE IDs ──────────────────────────────────────
// why: expose in-flight scrape details (traceId, url, tier) for /metrics and debugging
// Each entry stores: { promise, traceId, spanId, url, tier, format, startedAt }
const _inflightMeta = new Map();

export function getInflightScrapes() {
  const now = Date.now();
  const result = [];
  for (const [key, meta] of _inflightMeta.entries()) {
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

// ─── WATCH HANDLER ───────────────────────────────────────────────────────
// Single-shot content change detection — call repeatedly at desired interval.

/**
 * Handle GET /watch?url=...&selector=...&format=...
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} reqUrl
 */
export async function handleWatch(req, res, reqUrl) {
  // Extract trace context for structured logging
  const traceId = req.traceId;
  const spanId = req.spanId;
  const log = createLogger({ module: 'serve', traceId, spanId });

  const query = parseQuery(reqUrl);
  const url = query.url;
  if (!url) {
    return jsonRes(res, 400, {
      ok: false,
      error: 'Missing ?url= parameter',
      code: 'MISSING_FIELD',
    });
  }
  if (await requireValidUrl(url, res)) return;
  // why: /watch read `query.format` and handed it straight to watchUrl with no check, so
  // `?format=bogus` surfaced as a 500 ("Watch failed") instead of the 400 every other
  // handler returns for the identical mistake. Same input, same message, same status as
  // parseScrapeQuery — one shape, so the two endpoints cannot drift apart again.
  const format = (query.format || 'markdown').toLowerCase();
  if (!VALID_FORMATS.includes(format)) {
    return jsonRes(res, 400, {
      ok: false,
      error: `invalid format '${query.format}' — use: ${VALID_FORMATS.join(', ')}`,
      code: FORMAT_INVALID,
    });
  }
  const tenantId = resolveTenantId(req);
  try {
    const { watchUrl } = await import('./watch.mjs');
    const result = await watchUrl(url, {
      format,
      selector: query.selector,
      tenantId,
      traceId,
      spanId,
    });
    return jsonRes(res, 200, { ok: true, ...result });
  } catch (err) {
    const code = err instanceof PagehaulError ? err.code : undefined;
    log.error(`watch failed: ${redactUrlsInText(err.message)} (url: ${redactUrl(url)})`);
    return jsonRes(res, 500, {
      ok: false,
      error: 'Watch failed',
      ...(code ? { code } : {}),
    });
  }
}
