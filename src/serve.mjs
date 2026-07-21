// SPDX-License-Identifier: MIT
// ─── HTTP SERVER MODE ────────────────────────────────────────────────────────
// Lightweight HTTP API wrapping the scraper library. No new dependencies.
// why: agents (Hermes, Claude Code, OpenAI) prefer HTTP over shell-out.
// Usage: node src/serve.mjs [--port=7717] or scrape serve [--port=7717]

import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { validateUrl, redactUrl } from './lib/ssrf.mjs';
import {
  TIER_FETCH,
  autoEscalate,
  getRetryCount,
  VALID_TIERS,
  VALID_FORMATS,
} from './lib/engine.mjs';
import { formatOutput } from './lib/format.mjs';
import { cacheRead, cacheWrite, normalizeUrl } from './lib/cache.mjs';
import { withRetry } from './lib/retry.mjs';
import { fetchAndExtract } from './lib/extract.mjs';
import { VERSION } from './lib/version.mjs';
import { fetchSitemap } from './lib/robots.mjs';
import { recordScrape, handleMetricsResponse } from './lib/metrics.mjs';
import { detectWaf } from './lib/waf.mjs';
import { createLogger } from './lib/logger.mjs';
import { PagehaulError } from './lib/errors.mjs';
const log = createLogger({ module: 'serve' });

// ─── AUTH (non-loopback) ───────────────────────────────────────────────────
// SEC-042: When host !== 127.0.0.1, require PAGEHAUL_API_KEY env var.
// /health remains unauthenticated (for load balancers and probes).
// why: mutable — set by startServer() after resolving actual bind address.
// Module-load check only saw PAGEHAUL_HOST env var; --host CLI flag was missed.
let _authRequired = false;
function _isNonLoopback(host) {
  return host && host !== '127.0.0.1' && host !== '::1' && host !== 'localhost' && host !== '';
}

function checkAuth(req) {
  // why: skip auth on loopback — no network exposure. _authRequired set by startServer().
  if (!_authRequired) return true;
  const key = process.env.PAGEHAUL_API_KEY;
  if (!key) return false; // no key configured = reject everything
  const auth = req.headers.authorization || '';
  return auth === `Bearer ${key}`;
}

// ─── QUERY PARSER ────────────────────────────────────────────────────────────

/**
 * Parse and validate scrape query parameters.
 * @param {Object} query - Parsed URL search params
 * @returns {Object} Validated { url, tier, format, selector }
 * @throws {Error} On missing url, invalid tier/format, or SSRF block
 */
export async function parseScrapeQuery(query) {
  const url = query.url;
  if (!url) throw new Error('url parameter required');

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error('url must be a valid URL (http:// or https://)');
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol))
    throw new Error('url must use http:// or https://');
  // ponytail: SSRF check lives in scrapeUrl() — the shared path for all entry points.
  // This function only validates tier/format params, not URLs.

  const tier = (query.tier || 'auto').toLowerCase();
  if (!VALID_TIERS.includes(tier))
    throw new Error(`invalid tier '${query.tier}' — use: ${VALID_TIERS.join(', ')}`);

  const format = (query.format || 'markdown').toLowerCase();
  if (!VALID_FORMATS.includes(format))
    throw new Error(`invalid format '${query.format}' — use: ${VALID_FORMATS.join(', ')}`);

  const selector = query.selector || undefined;
  return { url, tier, format, selector };
}

// ─── SCRAPE ORCHESTRATION ────────────────────────────────────────────────────
// why: delegates to shared engine.mjs — autoEscalate handles quality checks.
// Server does its own caching via cacheRead/Write in handler, no rate limit
// (concurrent requests from agents would race on module-level limiter).

async function scrapeUrl(url, tier, format, { selector } = {}) {
  // why: SSRF validation at the orchestration layer — both HTTP handler and MCP server
  // route through scrapeUrl, so one check covers all entry points.
  if (!(await validateUrl(url)))
    throw new Error(`URL blocked by SSRF protection — ${redactUrl(url)}`);
  let html;
  if (tier === 'auto') {
    html = await autoEscalate(url, {});
  } else {
    const fetchFn = TIER_FETCH[tier];
    if (!fetchFn) throw new Error(`Unknown tier: ${tier}`);
    const retries = getRetryCount(tier);
    html = await withRetry(() => fetchFn(url), tier, retries);
  }
  // WAF detection: body-only (fetch functions return HTML, not headers)
  const waf = detectWaf(null, html);
  return { content: formatOutput(html, url, format, { selector }), tier, waf };
}

// ─── RESPONSE HELPERS ────────────────────────────────────────────────────────

function jsonRes(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

// ponytail: thin wrapper — adds machine-readable `code` when err is PagehaulError
function jsonError(res, status, message, err) {
  const code = err instanceof PagehaulError ? err.code : undefined;
  jsonRes(res, status, { ok: false, error: message, ...(code && { code }) });
}

function addCors(req, res) {
  const origin = req.headers.origin;
  // why: allow localhost/loopback origins — agents run on the same device (IPv4 + IPv6)
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  // Security headers (defense-in-depth)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // why: CSP blocks script execution in any HTML response — defense-in-depth against XSS
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
}

function parseQuery(urlStr) {
  try {
    return Object.fromEntries(new URL(urlStr, 'http://x').searchParams);
  } catch {
    return {};
  }
}

// ─── ROUTE HANDLERS ──────────────────────────────────────────────────────────

// ─── RATE LIMITING (sliding window, per-IP) ──────────────────────────────────
// why: prevents a single client from OOMing the device with rapid scrape requests.
const RATE_WINDOW = 60_000; // 1 minute window
const RATE_MAX = 30; // max requests per window
const _ipHits = new Map(); // ip -> [timestamps]

const RATE_MAP_MAX = 1000;
let _sweepCounter = 0;

// why: deterministic pruning (every 100 calls) instead of Math.random() — same effective rate, testable
function _pruneRateLimits(now) {
  for (const [key, ts] of _ipHits) {
    if (ts.every((t) => now - t >= RATE_WINDOW)) _ipHits.delete(key);
  }
  // why: cap map size — prevents unbounded growth from spoofed/rotating IPs
  if (_ipHits.size > RATE_MAP_MAX) {
    const sorted = [..._ipHits.entries()].sort((a, b) => Math.min(...a[1]) - Math.min(...b[1]));
    for (let i = 0; i < sorted.length - RATE_MAP_MAX; i++) _ipHits.delete(sorted[i][0]);
  }
}

function checkRateLimit(ip) {
  const now = Date.now();
  const hits = (_ipHits.get(ip) || []).filter((t) => now - t < RATE_WINDOW);
  hits.push(now);
  _ipHits.set(ip, hits);

  if (++_sweepCounter % 100 === 0) _pruneRateLimits(now);

  return hits.length <= RATE_MAX;
}

// why: exports for testing — not part of public API
export { checkRateLimit, RATE_MAX, normalizeIp };

// ─── IN-FLIGHT DEDUP ────────────────────────────────────────────────────────
// why: prevents duplicate Chromium launches for identical concurrent requests.
// Keyed by "url|tier|format|selector" — second request waits for the first.
const _inflight = new Map();

// ─── CONCURRENCY SEMAPHORE ───────────────────────────────────────────────────
// why: factory deduplicates two structurally identical semaphores (scrape + crawl)
function createSemaphore(max, timeout, label) {
  let active = 0;
  const queue = [];
  return {
    acquire() {
      if (active < max) {
        active++;
        return Promise.resolve();
      }
      let resolve;
      const wait = new Promise((r) => {
        resolve = r;
        queue.push(resolve);
      });
      const timer = new Promise((_, reject) =>
        setTimeout(() => {
          const idx = queue.indexOf(resolve);
          if (idx !== -1) queue.splice(idx, 1);
          reject(new Error(`${label} — too many concurrent operations`));
        }, timeout),
      );
      return Promise.race([wait, timer]);
    },
    release() {
      active--;
      if (queue.length) {
        active++;
        queue.shift()();
      }
    },
  };
}

// why: limits concurrent browser scrapes to 2. Each Chromium instance costs ~200-350MB RAM.
// On a 2.7GB device, 3+ concurrent scrapes trigger OOM kills.
const MAX_CONCURRENT = 2;
const scrapeSemaphore = createSemaphore(
  MAX_CONCURRENT,
  30000,
  'semaphore timeout — too many concurrent scrapes',
);

// ponytail: simple counter for /metrics active scrape count
let _active = 0;
const _acquire = async () => {
  await scrapeSemaphore.acquire();
  _active++;
};
const _release = () => {
  _active = Math.max(0, _active - 1);
  scrapeSemaphore.release();
};

// why: exports for testing — not part of public API
const acquire = _acquire;
const release = _release;
export { acquire, release, MAX_CONCURRENT };

function handleRoot(_req, res) {
  jsonRes(res, 200, {
    name: 'pagehaul',
    // ponytail: no version — leaks implementation detail to unauthenticated callers
    endpoints: {
      'GET /': 'Server info (this page)',
      'GET /health': 'Health check',
      'GET /scrape?url=<url>&tier=<tier>&format=<format>&selector=<css>': 'Scrape a URL',
      'GET /crawl?url=<url>&depth=<n>&maxPages=<n>': 'BFS deep crawl (streaming JSONL)',
      'GET /extract?url=<url>&extract=<spec>': 'Structured extraction (e.g. extract=title=h1|text)',
      'GET /map?url=<url>': 'Fetch sitemap.xml URLs',
      'GET /metrics': 'Prometheus metrics (text format)',
    },
    defaults: { tier: 'auto', format: 'markdown' },
  });
}

function handleHealth(req, res) {
  // SEC-065: rate limit health endpoint — prevents abuse as a DDoS reflector
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    return jsonRes(res, 429, { ok: false, error: 'Rate limit exceeded' });
  }

  // why: opt-in deep check — backward compatible; shallow remains {ok:true}
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.searchParams.get('deep') === 'true') return handleHealthDeep(req, res);

  jsonRes(res, 200, { ok: true });
}

// why: deep health check — DNS resolution, memory, tier availability.
// 5s DNS timeout matches ssrf.mjs SEC-067.
async function handleHealthDeep(_req, res) {
  const checks = {};

  // DNS check
  try {
    const { lookup } = await import('node:dns');
    await new Promise((resolve, reject) =>
      lookup('example.com', (err, addr) => (err ? reject(err) : resolve(addr))),
    );
    checks.dns = 'ok';
  } catch {
    checks.dns = 'failed';
  }

  // Memory check
  const rssMB = Math.round(process.memoryUsage().rss / 1024 / 1024);
  checks.memory = { rssMB, ok: rssMB < 2048 };

  // Tier availability — HTTP tiers always available
  checks.tiers = { ultralight: true, light: true };

  const ok = checks.dns === 'ok' && checks.memory.ok;
  res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok, checks }));
}

// why: normalize IPv6-mapped IPv4 — ::ffff:127.0.0.1 and 127.0.0.1 must share rate limit
function normalizeIp(addr) {
  if (!addr || addr === 'unknown') return 'unknown';
  if (addr.startsWith('::ffff:')) return addr.slice(7);
  return addr;
}

async function handleScrape(req, res) {
  // why: per-IP rate limit prevents OOM from rapid-fire scrape requests
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    return jsonRes(res, 429, { ok: false, error: 'Rate limit exceeded. Try again shortly.' });
  }

  // why: semaphore limits concurrent browser scrapes to prevent OOM on 2.7GB devices
  try {
    await acquire();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent scrapes — try again shortly.',
    });
  }
  let params;
  try {
    const query = parseQuery(req.url);

    try {
      params = await parseScrapeQuery(query);
    } catch (err) {
      return jsonError(res, 400, err.message, err);
    }

    // why: SSRF validation BEFORE cache read — prevents serving cached content for internal URLs
    // that may have been cached by a prior version without SSRF checks.
    if (!(await validateUrl(params.url))) {
      return jsonRes(res, 400, {
        ok: false,
        error: `URL blocked by SSRF protection — ${redactUrl(params.url)}`,
        code: 'SSRF_BLOCKED',
      });
    }

    const cached = cacheRead(params.url, params.tier, params.format, params.selector);
    if (cached) {
      return jsonRes(res, 200, {
        ok: true,
        tier: params.tier,
        format: params.format,
        content: cached,
        cached: true,
      });
    }

    // why: in-flight dedup — if an identical scrape is already running, wait for it
    // instead of launching a second Chromium instance for the same URL+tier+format.
    const dedupKey = `${normalizeUrl(params.url)}|${params.tier}|${params.format}|${params.selector || ''}`;
    let inflightPromise = _inflight.get(dedupKey);
    if (!inflightPromise) {
      inflightPromise = scrapeUrl(params.url, params.tier, params.format, {
        selector: params.selector,
      })
        .then(({ content, tier, waf }) => {
          cacheWrite(params.url, tier, params.format, content, params.selector);
          return { content, tier, waf };
        })
        .catch((err) => {
          // SEC-AUDIT: delete key on failure so waiters retry independently (GAP-3)
          _inflight.delete(dedupKey);
          throw err;
        })
        .finally(() => {
          _inflight.delete(dedupKey);
        });
      _inflight.set(dedupKey, inflightPromise);
    }
    const { content, tier, waf } = await inflightPromise;
    recordScrape('ok');
    jsonRes(res, 200, { ok: true, tier, format: params.format, content, waf });
  } catch (err) {
    // ponytail: log with redacted URL — never echo credentials in error output
    const redacted = params?.url ? redactUrl(params.url) : 'unknown';
    log.error(`scrape error: ${err.message} (url: ${redacted})`);
    recordScrape('error');
    // why: generic error to client — prevents leaking internal hostnames from SSRF redirect blocks,
    // implementation details, or upstream response status codes.
    jsonError(res, 500, 'Scrape failed (details logged server-side)', err);
  } finally {
    release();
  }
}

async function handleExtract(req, res) {
  // why: rate limit prevents abuse as a free proxy to DDoS upstream targets.
  // No semaphore needed — extraction uses HTTP-only tiers (no browser, no OOM risk).
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    return jsonRes(res, 429, { ok: false, error: 'Rate limit exceeded — 30 requests/minute' });
  }

  const query = parseQuery(req.url);

  const url = query.url;
  if (!url) return jsonRes(res, 400, { ok: false, error: 'url parameter required' });
  const extractSpec = query.extract;
  if (!extractSpec) return jsonRes(res, 400, { ok: false, error: 'extract parameter required' });

  if (!(await validateUrl(url))) {
    return jsonRes(res, 400, {
      ok: false,
      error: `URL blocked by SSRF protection — ${redactUrl(url)}`,
      code: 'SSRF_BLOCKED',
    });
  }

  // SEC-062: concurrency guard for /extract — prevents SSRF amplification via parallel requests
  try {
    await acquire();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent requests — try again shortly.',
    });
  }
  try {
    // SEC-AUDIT: include extractSpec in cache key (MED-4) — different specs must not share cache
    const cacheKey = `extract:${extractSpec}`;
    const cached = cacheRead(url, 'light', cacheKey);
    if (cached) return jsonRes(res, 200, { ok: true, content: JSON.parse(cached), cached: true });

    const result = await fetchAndExtract(url, extractSpec, {
      timeout: Number(query.timeout) || 15000,
    });
    cacheWrite(url, 'light', cacheKey, JSON.stringify(result));
    jsonRes(res, 200, { ok: true, content: result });
    recordScrape('ok');
  } catch (err) {
    recordScrape('error');
    return jsonError(res, 500, 'Extraction failed (details logged server-side)', err);
  } finally {
    release();
  }
}

async function handleMap(req, res) {
  // ponytail: same pattern as handleExtract — rate limit, SSRF, then fetch
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    return jsonRes(res, 429, { ok: false, error: 'Rate limit exceeded — 30 requests/minute' });
  }

  const query = parseQuery(req.url);
  const url = query.url;
  if (!url) return jsonRes(res, 400, { ok: false, error: 'url parameter required' });

  if (!(await validateUrl(url))) {
    return jsonRes(res, 400, {
      ok: false,
      error: `URL blocked by SSRF protection — ${redactUrl(url)}`,
      code: 'SSRF_BLOCKED',
    });
  }

  try {
    const rawUrls = await fetchSitemap(url);
    // SEC-AUDIT: validate returned sitemap URLs against SSRF rules (HIGH-2)
    // MCP handler does this; HTTP handler did not — asymmetric vulnerability.
    const urls = [];
    for (const u of rawUrls) {
      if (await validateUrl(u)) urls.push(u);
    }
    jsonRes(res, 200, { ok: true, urls, count: urls.length });
  } catch (err) {
    log.error('sitemap fetch failed', { url: redactUrl(url) });
    jsonError(res, 502, 'Sitemap fetch failed', err);
  }
}

// ─── CRAWL CONCURRENCY GUARD ────────────────────────────────────────────────
// SEC-045: limits concurrent crawls — each can consume 100+ pages of HTML in memory
const MAX_CONCURRENT_CRAWLS = 3;
let _crawlActive = 0;
const _crawlQueue = [];

async function acquireCrawl(timeout = 60000) {
  if (_crawlActive < MAX_CONCURRENT_CRAWLS) {
    _crawlActive++;
    return;
  }
  let resolve;
  const wait = new Promise((r) => {
    resolve = r;
    _crawlQueue.push(resolve);
  });
  const timer = new Promise((_, reject) =>
    setTimeout(() => {
      const idx = _crawlQueue.indexOf(resolve);
      if (idx !== -1) _crawlQueue.splice(idx, 1);
      reject(new Error('crawl semaphore timeout — too many concurrent crawls'));
    }, timeout),
  );
  await Promise.race([wait, timer]);
}

function releaseCrawl() {
  _crawlActive--;
  if (_crawlQueue.length) {
    _crawlActive++;
    _crawlQueue.shift()();
  }
}

async function handleCrawl(req, res) {
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    return jsonRes(res, 429, { ok: false, error: 'Rate limit exceeded. Try again shortly.' });
  }

  const query = parseQuery(req.url);
  const url = query.url;
  if (!url) return jsonRes(res, 400, { ok: false, error: 'url parameter required' });

  if (!(await validateUrl(url))) {
    return jsonRes(res, 400, {
      ok: false,
      error: `URL blocked by SSRF protection — ${redactUrl(url)}`,
      code: 'SSRF_BLOCKED',
    });
  }

  // why: isNaN guards prevent NaN propagation (parseInt on non-numeric strings returns NaN)
  // Math.min(NaN, 200) = NaN, and setTimeout(fn, NaN) = setTimeout(fn, 0) = no delay
  let depth = parseInt(query.depth || '2', 10);
  let maxPages = Math.min(parseInt(query.maxPages || '50', 10), 50);
  let delay = parseInt(query.delay || '1000', 10);
  if (isNaN(depth) || depth < 0) depth = 2;
  // why: cap at 10 — matches MCP crawl handler. Each depth level multiplies pages exponentially.
  if (depth > 10) depth = 10;
  if (isNaN(maxPages) || maxPages < 1) maxPages = 50;
  // why: minimum 1000ms delay — prevents SSRF amplification (200 requests with delay=0)
  if (isNaN(delay) || delay < 1000) delay = 1000;

  // SEC-045: acquire crawl semaphore before starting
  try {
    await acquireCrawl();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent crawls — try again shortly.',
    });
  }
  // why: extended crawl options — checkpoint, tier hints, throttling
  const checkpoint = !!query.checkpoint;
  let tierHintFile = null;
  if (query.tierHint) {
    try {
      const parsed = JSON.parse(query.tierHint);
      // Validate tier values at parse time — fail-fast before crawl starts
      const { TIER_ORDER } = await import('./lib/engine.mjs');
      for (const [, tier] of Object.entries(parsed)) {
        if (!TIER_ORDER.includes(tier)) {
          return jsonRes(res, 400, {
            ok: false,
            error: `Invalid tier "${tier}" in tierHint — valid: ${TIER_ORDER.join(', ')}`,
          });
        }
      }
      // Write parsed tierHint to a temp file for crawl.mjs to consume
      const { writeFileSync } = await import('fs');
      const { join } = await import('path');
      tierHintFile = join('/tmp', `pagehaul-tierhint-${randomUUID()}.json`);
      // SEC-064: restrict temp file to owner-only on shared systems
      writeFileSync(tierHintFile, JSON.stringify(parsed), { mode: 0o600 });
    } catch (err) {
      if (err.message.includes('Invalid tier')) throw err;
      return jsonRes(res, 400, { ok: false, error: 'Invalid tierHint JSON' });
    }
  }
  let throttle = parseInt(query.throttle || '0', 10);
  if (isNaN(throttle) || throttle < 0) throttle = 0;
  let maxConcurrent = parseInt(query.maxConcurrent || '3', 10);
  if (isNaN(maxConcurrent) || maxConcurrent < 1) maxConcurrent = 3;
  maxConcurrent = Math.min(maxConcurrent, 10);
  const checkRobots = !!query.checkRobots;

  // why: streaming JSONL via chunked transfer encoding — each result written as it yields
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  try {
    const { crawl } = await import('./lib/crawl.mjs');
    for await (const result of crawl(url, {
      maxDepth: depth,
      maxPages,
      delay,
      checkpoint,
      tierHintFile,
      throttle,
      maxConcurrent,
      checkRobots,
    })) {
      // SEC-AUDIT: strip html field to match MCP behavior (HIGH-4)
      // Raw HTML is unsanitized and can contain XSS payloads if rendered.
      const { html: _html, ...safeResult } = result; // eslint-disable-line no-unused-vars -- SEC-AUDIT: explicit destructure to strip html (HIGH-4)
      res.write(JSON.stringify(safeResult) + '\n');
    }
  } catch (err) {
    // ponytail: generic error — err.message may leak internal paths/details
    log.error(`crawl error: ${err.message} (url: ${redactUrl(url)})`);
    res.write(JSON.stringify({ $error: 'Crawl failed (details logged server-side)' }) + '\n');
    recordScrape('error');
  } finally {
    // Clean up temp tierHint file if created
    if (tierHintFile) {
      try {
        (await import('fs')).unlinkSync(tierHintFile);
      } catch {}
    }
    releaseCrawl();
    recordScrape('ok');
    res.end();
  }
}

// ─── REQUEST ROUTER ──────────────────────────────────────────────────────────

async function handleRequest(req, res) {
  addCors(req, res);

  // why: CORS preflight — agents on localhost may send OPTIONS
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method !== 'GET') return jsonRes(res, 405, { ok: false, error: 'Method not allowed' });

  const path = req.url.split('?')[0];

  if (path === '/' || path === '') return handleRoot(req, res);
  if (path === '/health') return handleHealth(req, res);
  if (path === '/metrics') return handleMetricsResponse(req, res, _active);

  // SEC-042: require Bearer token on non-loopback binds
  if (!checkAuth(req)) {
    return jsonRes(res, 401, { ok: false, error: 'Missing or invalid Authorization header' });
  }

  if (path === '/scrape') return handleScrape(req, res);
  if (path === '/crawl') return handleCrawl(req, res);
  if (path === '/extract') return handleExtract(req, res);
  if (path === '/map') return handleMap(req, res);

  jsonRes(res, 404, { ok: false, error: `Unknown endpoint: ${path}` });
}

// ─── SERVER LIFECYCLE ────────────────────────────────────────────────────────

/**
 * Start the HTTP server.
 * @param {Object} [opts] - Server options
 * @param {number} [opts.port=7717] - Port to listen on
 * @param {string} [opts.host='127.0.0.1'] - Bind address (default: localhost-only)
 */
export async function startServer({ port = 7717, host } = {}) {
  // why: read env vars — allows persistent config without flags
  port = Number(process.env.PAGEHAUL_PORT) || port;
  host = host || process.env.PAGEHAUL_HOST || '127.0.0.1';
  // SEC-042: require API key when binding to non-loopback — protects remote access
  _authRequired = _isNonLoopback(host);

  const server = createServer(async (req, res) => {
    try {
      await handleRequest(req, res);
    } catch (err) {
      // why: catch-all — never let an unhandled error kill the server process
      log.error(`unhandled: ${err.message}`);
      if (!res.headersSent) jsonRes(res, 500, { ok: false, error: 'Internal server error' });
    }
  });

  // ponytail: maxConnections=20 cap prevents OOM from connection flood
  server.maxConnections = 20;

  // why: async shutdown — close browser pool BEFORE server so pending scrapes drain cleanly
  // SEC-065: aligned with scrape.mjs — 10s force-exit, SIGHUP, pkill safety net
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('shutting down...');
    try {
      const { closeBrowserPool } = await import('./lib/browser-pool.mjs');
      const { triggerShutdown } = await import('./lib/browser.mjs');
      await closeBrowserPool();
      triggerShutdown();
    } catch {
      /* ponytail: pool may not be initialized */
    }
    server.close(() => process.exit(0));
    const forceExit = setTimeout(() => {
      try {
        execFileSync('pkill', ['-f', 'chromium.*--headless'], { stdio: 'ignore' });
      } catch {}
      process.exit(1);
    }, 10_000);
    forceExit.unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGHUP', shutdown);

  return new Promise((resolve) => {
    // SEC-048: timeouts — prevents Slowloris and hung connections
    server.headersTimeout = 15_000; // 15s to receive full headers (Slowloris defense)
    server.requestTimeout = 120_000; // 120s per request (longest is heavy tier scrape)
    server.listen(port, host, () => {
      log.info(`server v${VERSION} listening on http://${host}:${port}`);
      // why: warn on non-loopback — traffic is unencrypted HTTP with no TLS
      if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') {
        console.error(
          `  ⚠ WARNING: Binding to ${host} — traffic is unencrypted. Use a reverse proxy for TLS.`,
        );
      }
      console.error(`  GET http://localhost:${port}/scrape?url=<url>`);
      console.error(`  GET http://localhost:${port}/crawl?url=<url>&depth=2&maxPages=50`);
      console.error(`  GET http://localhost:${port}/extract?url=<url>&extract=<spec>`);
      console.error(`  GET http://localhost:${port}/health`);
      console.error(`  Ctrl+C to stop`);
      resolve(server);
    });
  });
}

export { parseQuery, addCors, handleRequest, scrapeUrl, VERSION };

// why: guard prevents startServer from running when imported by scrape.mjs or tests
if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().catch((err) => {
    console.error(`Fatal: ${err.message}`);
    process.exit(1);
  });
}
