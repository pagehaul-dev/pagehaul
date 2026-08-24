// SPDX-License-Identifier: MIT
// ─── BEST-FIRST CRAWL ENGINE ───────────────────────────────────────────────────
// Sequential same-domain crawl with SSRF validation on every link.
// HTTP tiers only — no browser overhead. Returns raw HTML per page.
// Defaults: maxDepth=2, maxPages=50, delay=1000ms

import { validateUrl, redactUrl } from './ssrf.mjs';
import { autoEscalate, resolveTier, validateTierHint } from './engine.mjs';
import { canAdmitBrowser } from './browser.mjs';
import { fetchRobotsTxt, isAllowed } from './robots.mjs';
import { saveCheckpoint, loadCheckpoint } from './checkpoint.mjs';
import { createDomainRateLimiter } from './retry.mjs';
import { createLogger } from './logger.mjs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// ponytail: lazy cheerio — ~5MB saved on import, loaded on first use
let _cheerio = null;
function _getCheerio() {
  return _cheerio || (_cheerio = require('cheerio'));
}
import { PagehaulError, SSRF_BLOCKED } from './errors.mjs';

// ─── FNV-1a Hashed Visited-Set ──────────────────────────────────────────────
// Source: Crawlee RequestDeduplicationCache.
// Fixed-size (1M slots) direct-mapped cache. O(1) lookup, memory capped.
// Collision overwrites (harmless cache miss, never false positive on seen URLs).
const _FNV_SIZE = 1 << 20; // 1M slots
const _FNV_BASIS = 0x811c9dc5;
const _FNV_PRIME = 0x01000193;

function _fnv1a(str) {
  let h = _FNV_BASIS;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h * _FNV_PRIME) >>> 0;
  }
  return h;
}

class FnvVisitedSet {
  constructor(size = _FNV_SIZE) {
    this._keys = new Array(size);
    this._size = size;
    this._count = 0;
  }

  has(url) {
    const idx = _fnv1a(url) % this._size;
    return this._keys[idx] === url;
  }

  add(url) {
    const idx = _fnv1a(url) % this._size;
    if (this._keys[idx] === url) return false; // already present
    const isNew = this._keys[idx] == null;
    this._keys[idx] = url;
    if (isNew) this._count++;
    return true;
  }

  get size() {
    return this._count;
  }
}

// ponytail: memory guard — 2.7GB device; warn at 200MB RSS, hard-stop at 400MB RSS
const MEMORY_WARN_MB = 200;
const MEMORY_STOP_MB = 400;

// SEC: track active browser-tier crawls across concurrent requests for memory estimation
// Each Chromium instance uses ~200-350MB; this counter enables cross-crawl OOM prevention
let activeBrowserCrawls = 0;

const _defaultLog = createLogger({ module: 'crawl' });

/**
 * Normalize and clamp crawl parameters with NaN/negative guards.
 * @param {Object} raw - raw params { depth, maxPages, delay }
 * @param {Object} [caps] - { maxDepthCap, maxPagesCap, minDelay }
 * @returns {{ depth: number, maxPages: number, delay: number }}
 */
export function normalizeCrawlParams(raw = {}, caps = {}) {
  const { maxDepthCap = 10, maxPagesCap = 50, minDelay = 1000 } = caps;
  let depth = parseInt(raw?.depth || '2', 10);
  if (isNaN(depth) || depth < 0) depth = 2;
  if (depth > maxDepthCap) depth = maxDepthCap;
  let maxPages = parseInt(raw?.maxPages || '50', 10);
  if (isNaN(maxPages) || maxPages < 1) maxPages = 50;
  maxPages = Math.min(maxPages, maxPagesCap);
  let delay = Number(raw?.delay) || 1000;
  if (isNaN(delay) || delay < minDelay) delay = minDelay;

  // ponytail: unified crawl param normalization — CLI uses kebab keys, HTTP/MCP use camelCase.
  const rawThrottle = raw?.throttle ?? raw?.['throttle-delay'];
  let throttle = parseInt(rawThrottle || '0', 10) || 0;
  if (isNaN(throttle) || throttle < 0) throttle = 0;
  throttle = Math.min(throttle, 600000); // 10 min max — DoS vector

  const rawConcurrent = raw?.maxConcurrent ?? raw?.['max-concurrent'];
  let maxConcurrent = parseInt(rawConcurrent || '3', 10) || 3;
  if (isNaN(maxConcurrent) || maxConcurrent < 1) maxConcurrent = 3;
  maxConcurrent = Math.min(maxConcurrent, 10);

  const rawRobots = raw?.checkRobots ?? raw?.['check-robots'];
  const checkRobots = rawRobots === undefined ? undefined : !!rawRobots;

  return { depth, maxPages, delay, throttle, maxConcurrent, checkRobots };
}

// ponytail: simple URL normalizer for dedup — strips fragment, trailing slash,
// lowercases hostname to prevent duplicate crawls for case-variant URLs.
function norm(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    return u.href.replace(/\/$/, '');
  } catch {
    return url.replace(/#.*$/, '').replace(/\/$/, '');
  }
}

// ─── Best-First Frontier Scoring ────────────────────────────────────────────
// Source: Colly's OrderedCache, Crawlee's RequestQueue scoring.
// Three cheap signals rank URLs by relevance. No network calls, no parsing —
// pure string math. Keeps crawl focused on high-value pages first.

/**
 * Score a URL for crawl priority (0–1). Higher = crawl sooner.
 * Signals: keyword relevance (40%), path depth (30%), domain authority (30%).
 * @param {string} url - Candidate URL
 * @param {string} seedHost - Seed URL hostname
 * @param {string} seedPath - Seed URL pathname for keyword extraction
 * @returns {number} Score 0–1
 */
function scoreUrl(url, seedHost, seedPath) {
  try {
    const u = new URL(url);

    // Signal 1: keyword overlap (0–1) — shared path segments with seed
    const seedTerms = seedPath
      .replace(/\/+$/, '')
      .split('/')
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    const urlTerms = u.pathname
      .replace(/\/+$/, '')
      .split('/')
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    let keywordScore = 0;
    if (seedTerms.length > 0) {
      let matches = 0;
      for (const t of urlTerms) if (seedTerms.includes(t)) matches++;
      keywordScore = matches / seedTerms.length;
    }

    // Signal 2: path depth (0–1) — shorter = higher priority
    const depth = urlTerms.length;
    const depthScore = depth === 0 ? 1 : Math.max(0, 1 - depth / 8);

    // Signal 3: domain authority (0–1) — seed domain > subdomain > other
    const host = u.hostname.toLowerCase();
    let domainScore;
    if (host === seedHost) {
      domainScore = 1;
    } else if (host.endsWith('.' + seedHost)) {
      domainScore = 0.7;
    } else {
      domainScore = 0.2;
    }

    return keywordScore * 0.4 + depthScore * 0.3 + domainScore * 0.3;
  } catch {
    return 0;
  }
}

/**
 * Parse HTML and extract unique same-domain links.
 * @param {string} html - Raw HTML to parse
 * @param {string} url - Base URL for resolving relative links
 * @param {boolean} sameDomain - Filter to same hostname as seed
 * @param {string} seedHost - Seed hostname for same-domain check
 * @returns {string[]} Unique resolved URLs
 */
function _extractLinks(html, url, sameDomain, seedHost) {
  const $ = _getCheerio().load(html);
  const links = [];
  const linkSet = new Set();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    let resolved;
    try {
      resolved = new URL(href, url).href;
    } catch {
      return; // Invalid URL, skip
    }
    // Protocol filter
    if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) return;
    // Same domain
    if (sameDomain && new URL(resolved).hostname !== seedHost) return;
    // Dedup within this page
    const n = norm(resolved);
    if (linkSet.has(n)) return;
    linkSet.add(n);
    links.push(resolved);
  });

  return links;
}

/**
 * Validate links against SSRF and enqueue scored entries into the frontier.
 * @param {string[]} links - Discovered links to validate
 * @param {Set<string>} visited - Normalized URLs already seen (mutated)
 * @param {Array<{url: string, depth: number, score: number}>} queue - Priority frontier (mutated)
 * @param {number} depth - Current page depth
 * @param {number} maxDepth - Maximum crawl depth
 * @param {string} seedHost - Seed hostname for scoring
 * @param {string} seedPath - Seed pathname for scoring
 * @param {Function} log - Logger function
 * @returns {Promise<Set<string>>} Set of SSRF-blocked normalized URLs
 */
async function _validateAndEnqueue(
  links,
  visited,
  queue,
  depth,
  maxDepth,
  seedHost,
  seedPath,
  log,
) {
  const ssrfBlocked = new Set();
  for (const link of links) {
    const n = norm(link);
    if (visited.has(n)) continue;
    visited.add(n);
    // SSRF check on every discovered link (defense-in-depth)
    if (!(await validateUrl(link))) {
      log(`[crawl] SSRF blocked: ${redactUrl(link)}`);
      ssrfBlocked.add(n);
      continue;
    }
    if (depth + 1 <= maxDepth && queue.length < 60_000) {
      const score = scoreUrl(link, seedHost, seedPath);
      queue.push({ url: link, depth: depth + 1, score });
    }
  }
  return ssrfBlocked;
}

/**
 * Save crawl state to checkpoint file.
 * @param {string} cpPath - Checkpoint file path
 * @param {Array<{url: string, depth: number, score: number}>} frontier - Priority frontier
 * @param {Set<string>} visited - Visited URLs
 * @param {object[]} results - Crawled page results
 * @param {string} seedUrl - Seed URL for metadata
 * @param {number} maxDepth - Max depth for metadata
 * @param {number} maxPages - Max pages for metadata
 */
function _saveCheckpointState(cpPath, frontier, visited, results, seedUrl, maxDepth, maxPages) {
  saveCheckpoint(cpPath, {
    queue: frontier.map((q) => ({
      url: q.url,
      depth: q.depth,
      retries: q.retries || 0,
      score: q.score ?? 0,
    })),
    visited: [...visited],
    results,
    meta: { seedUrl, maxDepth, maxPages },
  });
}

/**
 * Crawl starting from seed URL. Yields {url, html, depth, links}.
 * @param {string} seedUrl - Starting URL
 * @param {Object} [opts] - Crawl options
 * @param {number} [opts.maxDepth=2] - Maximum link-follow depth
 * @param {number} [opts.maxPages=50] - Maximum pages to fetch
 * @param {number} [opts.delay=1000] - Delay between requests in ms
 * @param {boolean} [opts.sameDomain=true] - Stay on same hostname as seed
 * @param {boolean} [opts.checkRobots=false] - Respect robots.txt
 * @param {Function} [opts.log] - Logger function
 * @param {boolean} [opts.checkpoint=false] - Enable checkpoint saves during crawl
 * @param {string} [opts.checkpointPath] - Explicit checkpoint file path
 * @param {number} [opts.checkpointInterval=10] - Save checkpoint every N pages
 * @returns {AsyncGenerator<{url: string, html: string, depth: number, links: string[]}>}
 */
export async function* crawl(seedUrl, opts = {}) {
  const {
    maxDepth = 2,
    maxPages = 50,
    delay = 1000,
    sameDomain = true,
    checkRobots = false,
    log = _defaultLog,
    checkpoint = false,
    checkpointPath: explicitPath,
    checkpointInterval = 10,
    tierHint: tierHintRaw,
    tierHintFile,
    throttle: throttleDelay,
    maxConcurrent = 3,
    maxMemoryMB,
    // ponytail: test injection override — callers don't set this
    _autoEscalate = autoEscalate,
  } = opts;

  // SEC-066: informational warning when robots.txt checking is disabled
  if (!checkRobots) log('[crawl] robots.txt checking disabled — respect target site policies');

  // Create per-domain rate limiter if throttle is enabled
  const limiter = throttleDelay
    ? createDomainRateLimiter({
        sameDomainDelay: throttleDelay,
        maxConcurrent,
      })
    : null;

  // Load tier hint from file if provided
  let tierHint = tierHintRaw || {};
  if (tierHintFile) {
    try {
      const raw = JSON.parse(readFileSync(tierHintFile, 'utf8'));
      validateTierHint(raw);
      tierHint = raw;
    } catch (err) {
      if (err.message.includes('Invalid tier')) throw err;
      throw new Error(`Failed to load tier hint — ${err.message.split('\n')[0]}`, {
        cause: err,
      });
    }
  } else if (tierHintRaw) {
    validateTierHint(tierHintRaw);
    tierHint = tierHintRaw;
  }

  // Validate seed URL before starting
  if (!(await validateUrl(seedUrl))) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `Seed URL blocked by SSRF protection — ${redactUrl(seedUrl)}`,
    );
  }

  // SEC-064: crawl progress reporting — log start and completion
  log(`[crawl] starting: ${redactUrl(seedUrl)} (depth=${maxDepth}, maxPages=${maxPages})`);

  // why: detect any browser once at crawl start — avoids per-page browser failures on constrained systems.
  // Caps to HTTP-only tiers (0-1) when no browser binary is available.
  let effectiveMaxTierIdx = 3;
  try {
    const { selectBrowser } = await import('./detect.mjs');
    const detected = selectBrowser();
    if (!detected) throw new Error('No browser found');
  } catch {
    effectiveMaxTierIdx = 1;
    log('[crawl] No browser found — limiting to HTTP tiers (ultralight/light)');
  }

  const seedHost = new URL(seedUrl).hostname;
  const seedPath = new URL(seedUrl).pathname;

  // Priority frontier — memory-bounded by design:
  //   visited:  capped at 50K unique URLs (~5MB) — ceiling enforced at line ~186
  //   frontier: grows to visited.size in worst case (~18MB at 60K scored entries)
  //   results:  capped at 200 entries on checkpoint save (~100MB worst case)
  //   Combined worst case: ~123MB — well within 2.7GB RAM budget
  const visited = new FnvVisitedSet();
  const frontier = [{ url: seedUrl, depth: 0, retries: 0, score: 1 }];
  let pagesFetched = 0;
  /** @type {object[]} */
  const results = [];
  const MAX_URL_RETRIES = 2; // ponytail: per-URL reclaim cap — prevents infinite retry loops

  // Checkpoint restore: if a valid checkpoint exists, resume from saved state
  let cpPath = null;
  if (checkpoint && explicitPath) {
    cpPath = explicitPath;
  } else if (checkpoint) {
    // Deterministic path generated by caller (scrape.mjs) — pass via opts
    cpPath = opts.checkpointPath;
  }

  if (cpPath) {
    const restored = loadCheckpoint(cpPath);
    if (restored) {
      frontier.length = 0;
      // SEC-066: restore depth from checkpoint — v1 lost depth, v2 stores {url, depth}
      frontier.push(
        ...restored.queue.map((entry) => {
          if (typeof entry === 'string') return { url: entry, depth: 0, score: 0 };
          return { ...entry, score: entry.score ?? scoreUrl(entry.url, seedHost, seedPath) };
        }),
      );
      for (const normalized of restored.visited) visited.add(normalized);
      pagesFetched = restored.results.length;
      results.push(...restored.results);
      log(
        `[checkpoint] restored from ${cpPath} — frontier=${frontier.length}, visited=${visited.size}, pages=${pagesFetched}`,
      );
    }
  }

  visited.add(norm(seedUrl));

  while (frontier.length > 0 && pagesFetched < maxPages) {
    // why: safety ceiling — prevents unbounded memory growth from dedup set on link-heavy sites
    if (visited.size > 50000) {
      log('[crawl] dedup ceiling reached (50K unique URLs), stopping discovery');
      break;
    }
    // ponytail: O(n log n) sort on dequeue — frontier grows ~20-50 entries per page on typical
    // sites, so sort cost is negligible vs network latency. Replace with a heap if profiling shows it matters.
    frontier.sort((a, b) => b.score - a.score);
    const { url, depth, retries = 0, score } = frontier.shift();

    // SSRF: defense-in-depth — validate before every fetch
    if (!(await validateUrl(url))) {
      log(`[crawl] SSRF blocked: ${redactUrl(url)}`);
      continue;
    }

    // Robots.txt check (opt-in)
    if (checkRobots) {
      try {
        const rules = await fetchRobotsTxt(url);
        if (!isAllowed(url, rules)) {
          log(`[crawl] robots.txt blocked: ${redactUrl(url)}`);
          continue;
        }
      } catch {
        // ponytail: robots.txt failure is non-fatal — continue crawling
        log(`[crawl] robots.txt fetch failed for ${redactUrl(url)}, continuing`);
      }
    }

    // Fetch the page via autoEscalate (routes through all tiers up to maxTierIdx)
    const requestedTierIdx = resolveTier(url, tierHint);
    const maxTierIdx = Math.min(requestedTierIdx, effectiveMaxTierIdx);
    // ponytail: skip abandoned domains — too many consecutive 429/503s
    if (limiter?.isAbandoned?.(url)) {
      log(`[crawl] skipping abandoned domain: ${redactUrl(url)}`);
      continue;
    }
    if (limiter) await limiter.throttle(url);
    let html;
    const _fetchStart = Date.now();
    // SEC: track browser-tier fetches for cross-crawl memory estimation
    const isBrowserTier = maxTierIdx >= 2;
    // ponytail: memory gate — cap to HTTP tiers when RSS is critical
    const effectiveMaxTier = canAdmitBrowser() ? maxTierIdx : Math.min(maxTierIdx, 1);
    if (isBrowserTier && effectiveMaxTier < maxTierIdx) {
      log(`[crawl] memory pressure — capping to HTTP tiers for ${redactUrl(url)}`);
    }
    if (isBrowserTier && effectiveMaxTier >= 2) activeBrowserCrawls++;
    try {
      html = await _autoEscalate(
        url,
        { skipThrottle: true },
        { log, maxTierIdx: effectiveMaxTier },
      );
      if (limiter?.recordResult) {
        limiter.recordResult(url, Date.now() - _fetchStart);
      }
    } catch (err) {
      if (limiter?.recordResult) {
        limiter.recordResult(url, Date.now() - _fetchStart, err);
      }
      // ponytail: reclaim — push back into queue with incremented retry count
      // Source: Crawlee ThrottlingRequestManager. 429-held retries don't count against maxRetries.
      if (retries < MAX_URL_RETRIES) {
        frontier.push({ url, depth, retries: retries + 1, score });
        log(
          `[crawl] fetch failed: ${redactUrl(url)} — reclaiming (retry ${retries + 1}/${MAX_URL_RETRIES})`,
        );
      } else {
        log(`[crawl] fetch failed: ${redactUrl(url)} — ${err.message} (retries exhausted)`);
      }
      continue;
    } finally {
      // ponytail: finally catches server-abandoned crawls (deadline kills generator mid-await, skipping catch)
      if (isBrowserTier) activeBrowserCrawls--;
      // ponytail: release MUST be in finally — catch does `continue` which skipped the old location,
      // leaking a throttle slot per failure and stalling the crawl after maxConcurrent failures.
      if (limiter) limiter.release();
    }

    pagesFetched++;

    // Memory guard — prevent OOM on 2.7GB devices during large crawls
    // SEC: account for Chromium child processes (~300MB each) invisible to Node RSS
    const rssMB = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const chromiumMB = activeBrowserCrawls * 300;
    const stopMB = maxMemoryMB || MEMORY_STOP_MB;
    if (rssMB + chromiumMB > stopMB) {
      log(
        `[crawl] memory limit reached (${rssMB}MB RSS + ${chromiumMB}MB chromium > ${stopMB}MB), stopping`,
      );
      break;
    }
    if (rssMB + chromiumMB > MEMORY_WARN_MB) {
      log(`[crawl] WARNING: high memory usage (${rssMB}MB RSS + ${chromiumMB}MB chromium)`);
      // Flush checkpoint to disk when memory is high — prevents accumulated results from OOMing
      if (checkpoint && cpPath && results.length > 0) {
        _saveCheckpointState(cpPath, frontier, visited, results, seedUrl, maxDepth, maxPages);
        log(`[checkpoint] flushed at ${rssMB}MB RSS — ${results.length} results saved`);
        results.length = 0; // ponytail: clear after flush — prevents unbounded accumulation
      }
    }

    // SEC: truncate to 500KB before cheerio parse — prevents OOM on adversarial pages
    // Links are overwhelmingly in the first 500KB; remainder is body content/footers.
    const links = _extractLinks(
      html.length > 500_000 ? html.slice(0, 500_000) : html,
      url,
      sameDomain,
      seedHost,
    );
    const ssrfBlocked = await _validateAndEnqueue(
      links,
      visited,
      frontier,
      depth,
      maxDepth,
      seedHost,
      seedPath,
      log,
    );

    const filteredLinks = links.filter((l) => !ssrfBlocked.has(norm(l)));
    // SEC-068: truncate HTML to 500KB to prevent memory blowup on large pages
    const MAX_HTML_SIZE = 500 * 1024;
    const safeHtml = html && html.length > MAX_HTML_SIZE ? html.slice(0, MAX_HTML_SIZE) : html;
    const result = { url, html: safeHtml, depth, links: filteredLinks };
    // SEC-AUDIT: only accumulate results when checkpointing (HIGH-3)
    // Without checkpointing, the generator yields results but doesn't retain them.
    if (checkpoint) results.push(result);

    // Checkpoint save: every checkpointInterval pages
    if (checkpoint && cpPath && pagesFetched % checkpointInterval === 0) {
      _saveCheckpointState(cpPath, frontier, visited, results, 0, seedUrl, maxDepth, maxPages);
      log(`[checkpoint] saved at page ${pagesFetched} — frontier=${frontier.length}`);
    }

    yield result;

    // Delay between requests (not after the last page)
    if (frontier.length > 0 && pagesFetched < maxPages) {
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  // SEC-064: log crawl completion
  log(`[crawl] done: ${results.length} pages fetched, ${visited.size} URLs visited`);
}
