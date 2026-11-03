// SPDX-License-Identifier: MIT
// ─── BEST-FIRST CRAWL ENGINE ───────────────────────────────────────────────────
// Sequential same-domain crawl with SSRF validation on every link.
// HTTP tiers only — no browser overhead. Returns raw HTML per page.
// Defaults: maxDepth=2, maxPages=50, delay=1000ms

import { validateUrl, redactUrl, redactUrlsInText } from './ssrf.mjs';
import { autoEscalate, resolveTier, validateTierHint } from './engine.mjs';
import { getStrategy } from './strategy-advisor.mjs';
import { canAdmitBrowser } from './browser-admission.mjs';
import { detectWaf } from './waf.mjs';
import { fetchRobotsTxt, isAllowed } from './robots.mjs';
import {
  TIER_ORDER,
  normalizeTimeout,
  MAX_HTTP_BODY_SIZE,
  MAX_CRAWL_DELAY_MS,
  isBrowserTier,
  BROWSER_TIER_START_IDX,
} from './constants.mjs';
import { saveCheckpoint, loadCheckpoint } from './checkpoint.mjs';
import { createDomainRateLimiter } from './retry.mjs';
import { createLogger } from './logger.mjs';
import { readFileSync } from 'node:fs';
import { getCheerio } from './lazy-deps.mjs';
import {
  PagehaulError,
  SSRF_BLOCKED,
  BROWSER_NOT_FOUND,
  CRAWL_TIER_HINT_FAILED,
  FETCH_FAILED,
  INVALID_TIER,
} from './errors.mjs';

// ponytail: native Set — O(1) lookup, proportional memory, iterable for checkpoint

// ponytail: memory guard — 2.7GB device; warn at 200MB RSS, hard-stop at 400MB RSS
const MEMORY_WARN_MB = 200;
const MEMORY_STOP_MB = 400;

// SEC: track active browser-tier crawls across concurrent requests for memory estimation
// Each Chromium instance uses ~200-350MB; this counter enables cross-crawl OOM prevention

// ─── SHARED STATE FOR SIGINT CHECKPOINT SAVE ──────────────────────────────────
// Crawl state is lifted to a shared object so the SIGINT handler in scrape.mjs
// can access it mid-await and save a checkpoint on Ctrl+C.
// Pattern: same as _crawlState in browser.mjs for memory tracking.
/** @type {{ frontier: object[]|null, visited: Set|null, results: object[]|null, seedUrl: string|null, cpPath: string|null, checkpoint: boolean, checkpointInterval: number, maxDepth: number, maxPages: number, pagesFetched: number, _active: boolean }} */
const _watchState = {
  frontier: null,
  visited: null,
  results: null,
  seedUrl: null,
  cpPath: null,
  checkpoint: false,
  checkpointInterval: 10,
  maxDepth: 2,
  maxPages: 50,
  pagesFetched: 0,
  _active: false,
};

/**
 * Get current crawl state for SIGINT checkpoint save.
 * Returns the shared mutable _watchState — caller must check _active before saving.
 */
export function getWatchState() {
  return _watchState;
}

/**
 * Save checkpoint for the currently active crawl (called from SIGINT handler).
 * No-op if no crawl is active or checkpointing is disabled.
 */
export function saveActiveCheckpoint() {
  if (!_watchState._active || !_watchState.checkpoint || !_watchState.cpPath) return false;
  if (!_watchState.frontier || !_watchState.visited) return false;
  _saveCheckpointState(
    _watchState.cpPath,
    _watchState.frontier,
    _watchState.visited,
    _watchState.results || [],
    _watchState.seedUrl,
    _watchState.maxDepth,
    _watchState.maxPages,
    _watchState.pagesFetched,
  );
  return true;
}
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
  delay = Math.min(delay, MAX_CRAWL_DELAY_MS); // why: Node clamps setTimeout over 2^31-1ms to 1ms — a huge delay becomes a hot loop (FL-19)

  // ponytail: unified crawl param normalization — CLI uses kebab keys, HTTP/MCP use camelCase.
  const rawThrottle = raw?.throttle ?? raw?.['throttle-delay'];
  let throttle = parseInt(rawThrottle || '0', 10) || 0;
  if (isNaN(throttle) || throttle < 0) throttle = 0;
  throttle = Math.min(throttle, MAX_CRAWL_DELAY_MS); // 10 min max — DoS vector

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
  const $ = getCheerio().load(html);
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
    // ponytail: catch DNS_LOOKUP_FAILED — treat as blocked (can't crawl what DNS can't resolve)
    try {
      if (!(await validateUrl(link))) {
        log(`[crawl] SSRF blocked: ${redactUrl(link)}`);
        ssrfBlocked.add(n);
        continue;
      }
    } catch (err) {
      if (err?.code === 'DNS_LOOKUP_FAILED') {
        log(`[crawl] DNS failed: ${redactUrl(link)}`);
        ssrfBlocked.add(n);
        continue;
      }
      throw err;
    }
    if (depth + 1 <= maxDepth && queue.length < 60_000) {
      const score = scoreUrl(link, seedHost, seedPath);
      _heapPush(queue, { url: link, depth: depth + 1, score });
    }
  }
  return ssrfBlocked;
}

// ─── Inline Binary Max-Heap (score priority) ─────────────────────────────────
// why: O(n log n) instead of O(n²) sort+shift. No new dependency — heap-js rejected per project rule.
// Parent of i: floor((i-1)/2). Children: 2i+1, 2i+2. Max-heap by .score.
function _heapPush(h, node) {
  h.push(node);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p].score >= h[i].score) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function _heapPop(h) {
  const top = h[0];
  const last = h.pop();
  if (h.length > 0) {
    h[0] = last;
    let i = 0;
    for (;;) {
      let best = i;
      const l = 2 * i + 1;
      const r = 2 * i + 2;
      if (l < h.length && h[l].score > h[best].score) best = l;
      if (r < h.length && h[r].score > h[best].score) best = r;
      if (best === i) break;
      [h[i], h[best]] = [h[best], h[i]];
      i = best;
    }
  }
  return top;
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
function _saveCheckpointState(
  cpPath,
  frontier,
  visited,
  results,
  seedUrl,
  maxDepth,
  maxPages,
  pagesFetched,
) {
  saveCheckpoint(cpPath, {
    queue: frontier.map((q) => ({
      url: q.url,
      depth: q.depth,
      retries: q.retries || 0,
      score: q.score ?? 0,
    })),
    visited: [...visited],
    results,
    pagesFetched,
    meta: { seedUrl, maxDepth, maxPages, pagesFetched },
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
 * @param {string} [opts.tier] - Tier cap for all pages (validated, fail-closed)
 * @param {number} [opts.timeout] - Per-page fetch timeout ms (100ms floor, 120s max)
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
    tier,
    timeout: timeoutRaw, // normalized below — crawl doesn't route through scrapeUrl
    throttle: throttleDelay,
    maxConcurrent = 3,
    maxMemoryMB,
    _jar,
    signal, // AbortSignal for cancellation
    // ponytail: test injection override — callers don't set this
    _autoEscalate = autoEscalate,
    // test injection for robots.txt fetching — used by tests to mock fetchRobotsTxt
    _fetchRobotsTxt = fetchRobotsTxt,
    tenantId = 'default',
  } = opts;

  // SEC-066: informational warning when robots.txt checking is disabled
  if (!checkRobots) log('[crawl] robots.txt checking disabled — respect target site policies');

  // why: normalize once here — crawl fetches don't route through scrapeUrl's
  // chokepoint, and entry points previously dropped --timeout for crawl entirely.
  const timeout = timeoutRaw === undefined ? undefined : normalizeTimeout(timeoutRaw);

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
      throw new PagehaulError(
        CRAWL_TIER_HINT_FAILED,
        `Failed to load tier hint — ${err.message.split('\n')[0]}`,
        {
          cause: err,
        },
      );
    }
  } else if (tierHintRaw) {
    validateTierHint(tierHintRaw);
    tierHint = tierHintRaw;
  }

  // Validate seed URL before starting
  try {
    if (!(await validateUrl(seedUrl))) {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `Seed URL blocked by SSRF protection — ${redactUrl(seedUrl)}`,
      );
    }
  } catch (err) {
    if (err?.code === 'DNS_LOOKUP_FAILED') {
      throw new PagehaulError(
        SSRF_BLOCKED,
        `Seed URL DNS lookup failed — ${redactUrl(seedUrl)}: ${redactUrlsInText(err.message)}`,
        { cause: err },
      );
    }
    throw err;
  }

  // SEC-064: crawl progress reporting — log start and completion
  log(`[crawl] starting: ${redactUrl(seedUrl)} (depth=${maxDepth}, maxPages=${maxPages})`);

  // why: detect any browser once at crawl start — avoids per-page browser failures on constrained systems.
  // Caps to HTTP-only tiers (0-1) when no browser binary is available.
  let effectiveMaxTierIdx = 3;
  try {
    const { selectBrowser } = await import('./detect.mjs');
    const detected = selectBrowser();
    if (!detected) throw new PagehaulError(BROWSER_NOT_FOUND, 'No browser found');
  } catch {
    effectiveMaxTierIdx = 1;
    log('[crawl] No browser found — limiting to HTTP tiers (ultralight/light)');
  }

  // Apply user tier cap — Math.min ensures user cap is never raised above their tier
  // Fail-closed on unknown tier: resolveTier-style unknown-name→0 defaulting here
  // would silently *escalate* the crawl to heavy, the opposite of the user's intent.
  const userTierIdx = tier && tier !== 'auto' ? TIER_ORDER.indexOf(tier) : -1;
  if (tier && tier !== 'auto' && userTierIdx < 0) {
    throw new PagehaulError(
      INVALID_TIER,
      `invalid tier '${tier}' — use: ${TIER_ORDER.join(', ')}, auto`,
    );
  }
  if (userTierIdx >= 0) effectiveMaxTierIdx = Math.min(effectiveMaxTierIdx, userTierIdx);

  const seedHost = new URL(seedUrl).hostname;
  const seedPath = new URL(seedUrl).pathname;

  // Priority frontier — memory-bounded by design:
  //   visited:  capped at 50K unique URLs (~5MB) — ceiling enforced at line ~186
  //   frontier: grows to visited.size in worst case (~18MB at 60K scored entries)
  //   results:  capped at 200 entries on checkpoint save (~100MB worst case)
  //   Combined worst case: ~123MB — well within 2.7GB RAM budget
  const visited = new Set();
  const frontier = [{ url: seedUrl, depth: 0, retries: 0, score: 1 }];
  let pagesFetched = 0;
  let fetchFailures = 0;
  let lastError = null;
  let pagesSkipped = 0;
  /** @type {object[]} */
  const results = [];
  const MAX_URL_RETRIES = 2; // ponytail: per-URL reclaim cap — prevents infinite retry loops
  // FL-10: use shared MAX_HTTP_BODY_SIZE (10MB) constant instead of local definition
  const MAX_CRAWL_BYTES = MAX_HTTP_BODY_SIZE;
  let totalBytes = 0;

  // Checkpoint restore: if a valid checkpoint exists, resume from saved state
  let cpPath = null;
  if (checkpoint && explicitPath) {
    cpPath = explicitPath;
  } else if (checkpoint) {
    // Deterministic path generated by caller (scrape.mjs) — pass via opts
    cpPath = opts.checkpointPath;
  }

  // Lift state to shared object for SIGINT checkpoint save (Task 4)
  _watchState._active = true;
  _watchState.seedUrl = seedUrl;
  _watchState.cpPath = cpPath;
  _watchState.checkpoint = !!checkpoint;
  _watchState.checkpointInterval = checkpointInterval;
  _watchState.maxDepth = maxDepth;
  _watchState.maxPages = maxPages;
  _watchState.pagesFetched = 0;

  if (cpPath) {
    const restored = loadCheckpoint(cpPath);
    if (restored) {
      frontier.length = 0;
      // SEC-066: restore depth from checkpoint — v1 lost depth, v2 stores {url, depth}
      for (const entry of restored.queue) {
        const node =
          typeof entry === 'string'
            ? { url: entry, depth: 0, score: 0 }
            : { ...entry, score: entry.score ?? scoreUrl(entry.url, seedHost, seedPath) };
        _heapPush(frontier, node);
      }
      for (const normalized of restored.visited) visited.add(normalized);
      pagesFetched = restored.meta?.pagesFetched ?? restored.results.length;
      results.push(...restored.results);
      totalBytes = restored.results.reduce((sum, r) => sum + (r.html?.length || 0), 0);
      log(
        `[checkpoint] restored from ${cpPath} — frontier=${frontier.length}, visited=${visited.size}, pages=${pagesFetched}`,
      );
    }
  }

  visited.add(norm(seedUrl));

  while (frontier.length > 0 && pagesFetched < maxPages) {
    // Lift state to shared object for SIGINT checkpoint save (Task 4)
    _watchState.frontier = frontier;
    _watchState.visited = visited;
    _watchState.results = results;
    _watchState.pagesFetched = pagesFetched;

    // why: safety ceiling — prevents unbounded memory growth from dedup set on link-heavy sites
    if (visited.size > 50000) {
      log('[crawl] dedup ceiling reached (50K unique URLs), stopping discovery');
      break;
    }
    const { url, depth, retries = 0, score } = _heapPop(frontier);

    // SSRF: defense-in-depth — validate before every fetch
    try {
      if (!(await validateUrl(url))) {
        log(`[crawl] SSRF blocked: ${redactUrl(url)}`);
        continue;
      }
    } catch (err) {
      if (err?.code === 'DNS_LOOKUP_FAILED') {
        log(`[crawl] DNS failed: ${redactUrl(url)}`);
        continue;
      }
      throw err;
    }

    // Robots.txt check (opt-in)
    let robotsCrawlDelay = 0;
    if (checkRobots) {
      try {
        const rules = await _fetchRobotsTxt(url);
        if (!isAllowed(url, rules)) {
          log(`[crawl] robots.txt blocked: ${redactUrl(url)}`);
          continue;
        }
        // Honor robots.txt Crawl-delay directive (RFC 9309) when no explicit throttle is set
        if (rules.crawlDelay && !throttleDelay) {
          robotsCrawlDelay = Math.min(rules.crawlDelay, MAX_CRAWL_DELAY_MS);
        }
      } catch {
        // ponytail: robots.txt failure is non-fatal — continue crawling
        log(`[crawl] robots.txt fetch failed for ${redactUrl(url)}, continuing`);
      }
    }

    // Strategy-based backoff: defer URLs from domains with high backoff
    // why: retries guard — the fetch-failure MAX_URL_RETRIES check below never
    // runs for deferred URLs (they `continue` before fetching), so without this
    // cap a persistently-hot domain re-inserts forever and the while loop livelocks.
    // Exhausted URLs fall through to fetch and terminate via the existing guard.
    try {
      const strat = getStrategy(url, {
        maxTierIdx: effectiveMaxTierIdx,
        canAdmitBrowser,
        tenantId,
      });
      if (strat.delayMs > 1000 && (retries || 0) < MAX_URL_RETRIES) {
        // Re-insert with adjusted score (deferred, not dropped)
        _heapPush(frontier, { url, depth, score: score * 0.5, retries: (retries || 0) + 1 });
        continue;
      }
    } catch {
      /* advisor error — proceed normally */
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
    const isBrowserTierLocal = isBrowserTier(maxTierIdx);
    // ponytail: memory gate — cap to HTTP tiers when RSS is critical
    const effectiveMaxTier = canAdmitBrowser() ? maxTierIdx : Math.min(maxTierIdx, 1);
    if (isBrowserTierLocal && effectiveMaxTier < maxTierIdx) {
      log(`[crawl] memory pressure — capping to HTTP tiers for ${redactUrl(url)}`);
    }
    if (isBrowserTierLocal && effectiveMaxTier >= BROWSER_TIER_START_IDX) activeBrowserCrawls++;
    try {
      html = await _autoEscalate(
        url,
        { skipThrottle: true, _jar, timeout, signal },
        { log, maxTierIdx: effectiveMaxTier, tenantId },
      );
      if (limiter?.recordResult) {
        limiter.recordResult(url, Date.now() - _fetchStart);
      }
      // why: do NOT recordScrapeResult here — autoEscalate already records
      // outcomes internally. Double-recording inflates failure counts and
      // makes backoff exponent increment 2× faster. See F1 in final review.
    } catch (err) {
      fetchFailures++;
      // why: crawl's 429 arrives wrapped as TIER_EXCEEDED ("All tiers failed for …"),
      // which recordResult's message regexes never match. Pull the header the HTTP tier
      // actually saw off the per-tier trail (last occurrence = most recent signal) so the
      // limiter honors it instead of blind-doubling.
      const _lastRetryAfter = [...(err?.meta?.tierErrors || [])]
        .reverse()
        .find((t) => t?.retryAfter != null)?.retryAfter;
      if (limiter?.recordResult) {
        limiter.recordResult(url, Date.now() - _fetchStart, err, _lastRetryAfter);
      }
      // why: do NOT recordFetchOutcome here — autoEscalate already records
      // outcomes internally. Double-recording inflates failure counts.
      // See F1 in final review.
      // ponytail: reclaim — push back into queue with incremented retry count
      // Source: Crawlee ThrottlingRequestManager. 429-held retries don't count against maxRetries.
      if (retries < MAX_URL_RETRIES) {
        _heapPush(frontier, { url, depth, retries: retries + 1, score });
        log(
          `[crawl] fetch failed: ${redactUrl(url)} — reclaiming (retry ${retries + 1}/${MAX_URL_RETRIES})`,
        );
      } else {
        lastError = err;
        log(
          `[crawl] fetch failed: ${redactUrl(url)} — ${redactUrlsInText(err.message)} (retries exhausted)`,
        );
      }
      continue;
    } finally {
      // ponytail: finally catches server-abandoned crawls (deadline kills generator mid-await, skipping catch)
      if (isBrowserTierLocal) activeBrowserCrawls--;
      // ponytail: release MUST be in finally — catch does `continue` which skipped the old location,
      // leaking a throttle slot per failure and stalling the crawl after maxConcurrent failures.
      if (limiter) limiter.release();
    }

    pagesFetched++;
    // Outcome gate: detect WAF challenge pages during crawl.
    // SEC-AUDIT: actually skip — previously the counter incremented but the
    // challenged page was still yielded AND its links polluted the frontier,
    // so the "partial: N skipped" log under-reported and consumers received
    // challenge HTML as if it were real content.
    if (detectWaf(html)?.detected) {
      pagesSkipped++;
      log(`[crawl] WAF challenge page — skipping result/links: ${redactUrl(url)}`);
      continue;
    }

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
        _saveCheckpointState(
          cpPath,
          frontier,
          visited,
          results,
          seedUrl,
          maxDepth,
          maxPages,
          pagesFetched,
        );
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

    // SEC: bounds accumulated result size — counts ALL yielded pages, not just checkpointed
    totalBytes += result.html?.length || 0;
    if (totalBytes > MAX_CRAWL_BYTES) {
      log(
        `[crawl] memory cap reached (${(totalBytes / 1024 / 1024).toFixed(1)}MB), stopping crawl`,
      );
      break;
    }

    // Checkpoint save: every checkpointInterval pages
    if (checkpoint && cpPath && pagesFetched % checkpointInterval === 0) {
      _saveCheckpointState(
        cpPath,
        frontier,
        visited,
        results,
        seedUrl,
        maxDepth,
        maxPages,
        pagesFetched,
      );
      log(`[checkpoint] saved at page ${pagesFetched} — frontier=${frontier.length}`);
    }

    yield result;

    // Delay between requests (not after the last page)
    // Use robots.txt Crawl-delay when checkRobots is enabled and no explicit throttle
    const effectiveDelay = robotsCrawlDelay > 0 ? Math.max(delay, robotsCrawlDelay) : delay;
    if (frontier.length > 0 && pagesFetched < maxPages) {
      await new Promise((r) => setTimeout(r, effectiveDelay));
    }
  }

  // SEC-064: log crawl completion
  if (pagesSkipped > 0) {
    log(`[crawl] partial: ${pagesFetched} fetched, ${pagesSkipped} skipped (waf-challenge)`);
  }
  log(`[crawl] done: ${pagesFetched} pages fetched, ${visited.size} URLs visited`);

  // H6: save final checkpoint — ensures short crawls (< checkpointInterval) produce a file
  if (checkpoint && cpPath && results.length > 0) {
    _saveCheckpointState(
      cpPath,
      frontier,
      visited,
      results,
      seedUrl,
      maxDepth,
      maxPages,
      pagesFetched,
    );
    log(`[checkpoint] final save at page ${pagesFetched} — frontier=${frontier.length}`);
  }

  // Clear shared state — crawl is no longer active
  _watchState._active = false;
  _watchState.frontier = null;
  _watchState.visited = null;
  _watchState.results = null;

  // F25: preserve inner error codes — engine refusals (WAF_BLOCKED, CONTENT_BLOCKED)
  // were re-wrapped as FETCH_FAILED "Check network connectivity" which lies about
  // blocked sites. Also save checkpoint on throw path so resume position isn't lost.
  if (pagesFetched === 0 && fetchFailures > 0) {
    // best-effort checkpoint save on throw — bounded by existing caps
    if (checkpoint && cpPath) {
      try {
        _saveCheckpointState(
          cpPath,
          frontier,
          visited,
          results,
          seedUrl,
          maxDepth,
          maxPages,
          pagesFetched,
        );
      } catch {
        /* best-effort */
      }
    }
    const inner = lastError instanceof PagehaulError ? lastError : null;
    throw inner
      ? new PagehaulError(
          inner.code,
          `Crawl failed — 0 pages fetched after ${fetchFailures} error(s): ${redactUrlsInText(inner.message)} (seed: ${redactUrl(seedUrl)})`,
          { cause: lastError },
        )
      : new PagehaulError(
          FETCH_FAILED,
          `Crawl failed — 0 pages fetched after ${fetchFailures} error(s) (seed: ${redactUrl(seedUrl)})`,
        );
  }
}
