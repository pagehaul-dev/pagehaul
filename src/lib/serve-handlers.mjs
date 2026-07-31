// SPDX-License-Identifier: MIT
// Route handlers — scrape, crawl, extract, map, health endpoints.
// why: extracted from serve.mjs to keep entry point under 200 lines.

import { randomUUID } from 'node:crypto';
import { validateUrl, redactUrl, ssrfBlockedError } from './ssrf.mjs';
import { VALID_TIERS, VALID_FORMATS } from './engine.mjs';
import {
  PagehaulError,
  INVALID_URL,
  INVALID_TIER,
  MISSING_FIELD,
  FORMAT_INVALID,
} from './errors.mjs';
import { cacheRead, cacheWrite, normalizeUrl } from './cache.mjs';
import { fetchAndExtract } from './extract.mjs';
import { fetchSitemap } from './robots.mjs';
import { recordScrape } from './metrics.mjs';
import { scrapeUrl } from './scrape.mjs';
import {
  jsonRes,
  jsonError,
  parseQuery,
  checkRateLimit,
  normalizeIp,
  createSemaphore,
} from './serve-helpers.mjs';

// ─── QUERY PARSER ─────────────────────────────────────────────────────────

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

  const selector = query.selector || undefined;
  return { url, tier, format, selector };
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
const _acquire = async () => {
  await scrapeSemaphore.acquire();
  _active++;
};
const _release = () => {
  _active = Math.max(0, _active - 1);
  scrapeSemaphore.release();
};

export const acquire = _acquire;
export const release = _release;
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
      'GET /crawl?url=<url>&depth=<n>&maxPages=<n>': 'BFS deep crawl (streaming JSONL)',
      'GET /extract?url=<url>&extract=<spec>': 'Structured extraction (e.g. extract=title=h1|text)',
      'GET /map?url=<url>': 'Fetch sitemap.xml URLs',
      'GET /metrics': 'Prometheus metrics (text format)',
    },
    defaults: { tier: 'auto', format: 'markdown' },
  });
}

export function handleHealth(req, res) {
  // SEC-065: rate limit health endpoint — prevents abuse as a DDoS reflector
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    return jsonRes(res, 429, { ok: false, error: 'Rate limit exceeded' });
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.searchParams.get('deep') === 'true') return handleHealthDeep(req, res);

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

export async function handleScrape(req, res) {
  const ip = normalizeIp(req.socket?.remoteAddress || 'unknown');
  if (!checkRateLimit(ip)) {
    return jsonRes(res, 429, { ok: false, error: 'Rate limit exceeded. Try again shortly.' });
  }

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
    if (!(await validateUrl(params.url))) {
      return jsonRes(res, 400, {
        ok: false,
        error: ssrfBlockedError(params.url),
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
    let responseContent = content;
    if (params.format === 'json' && typeof content === 'string') {
      try {
        responseContent = JSON.parse(content);
      } catch {
        /* keep as string */
      }
    }
    jsonRes(res, 200, { ok: true, tier, format: params.format, content: responseContent, waf });
  } catch (err) {
    const { createLogger } = await import('./logger.mjs');
    const log = createLogger({ module: 'serve' });
    const redacted = params?.url ? redactUrl(params.url) : 'unknown';
    log.error(`scrape error: ${err.message} (url: ${redacted})`);
    recordScrape('error');
    jsonError(res, 500, 'Scrape failed (details logged server-side)', err);
  } finally {
    release();
  }
}

export async function handleExtract(req, res) {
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
      error: ssrfBlockedError(url),
      code: 'SSRF_BLOCKED',
    });
  }

  try {
    await acquire();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent requests — try again shortly.',
    });
  }
  try {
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

export async function handleMap(req, res) {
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
      error: ssrfBlockedError(url),
      code: 'SSRF_BLOCKED',
    });
  }

  try {
    const rawUrls = await fetchSitemap(url);
    const urls = [];
    for (const u of rawUrls) {
      if (await validateUrl(u)) urls.push(u);
    }
    jsonRes(res, 200, { ok: true, urls, count: urls.length });
  } catch (err) {
    const { createLogger } = await import('./logger.mjs');
    const log = createLogger({ module: 'serve' });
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
      error: ssrfBlockedError(url),
      code: 'SSRF_BLOCKED',
    });
  }

  const { normalizeCrawlParams } = await import('./crawl.mjs');
  const { depth, maxPages, delay } = normalizeCrawlParams(query);

  try {
    await crawlSemaphore.acquire();
  } catch {
    return jsonRes(res, 429, {
      ok: false,
      error: 'Too many concurrent crawls — try again shortly.',
    });
  }

  const checkpoint = !!query.checkpoint;
  let tierHintFile = null;
  if (query.tierHint) {
    try {
      const parsed = JSON.parse(query.tierHint);
      const { validateTierHint } = await import('./engine.mjs');
      validateTierHint(parsed);
      const { writeFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      tierHintFile = join('/tmp', `pagehaul-tierhint-${randomUUID()}.json`);
      writeFileSync(tierHintFile, JSON.stringify(parsed), { mode: 0o600 });
    } catch (err) {
      if (err.message.includes('Invalid tier'))
        return jsonRes(res, 400, { ok: false, error: err.message });
      return jsonRes(res, 400, { ok: false, error: 'Invalid tierHint JSON' });
    }
  }
  let throttle = parseInt(query.throttle || '0', 10);
  if (isNaN(throttle) || throttle < 0) throttle = 0;
  throttle = Math.min(throttle, 600000); // 10 min max — ponytail: slot held for 24h is a DoS vector
  let maxConcurrent = parseInt(query.maxConcurrent || '3', 10);
  if (isNaN(maxConcurrent) || maxConcurrent < 1) maxConcurrent = 3;
  maxConcurrent = Math.min(maxConcurrent, 10);
  const checkRobots = !!query.checkRobots;

  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  let outcome = 'ok';
  try {
    const { crawl } = await import('./crawl.mjs');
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
      const { html: _html, ...safeResult } = result; // eslint-disable-line no-unused-vars -- strip html for XSS safety
      res.write(JSON.stringify(safeResult) + '\n');
    }
  } catch (err) {
    outcome = 'error';
    const { createLogger } = await import('./logger.mjs');
    const log = createLogger({ module: 'serve' });
    log.error(`crawl error: ${err.message} (url: ${redactUrl(url)})`);
    res.write(JSON.stringify({ $error: 'Crawl failed (details logged server-side)' }) + '\n');
  } finally {
    if (tierHintFile) {
      try {
        (await import('node:fs')).unlinkSync(tierHintFile);
      } catch {}
    }
    crawlSemaphore.release();
    recordScrape(outcome);
    res.end();
  }
}

// expose _active for /metrics
export function getActiveCount() {
  return _active;
}
