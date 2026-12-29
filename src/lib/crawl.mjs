// SPDX-License-Identifier: MIT
// ─── BEST-FIRST CRAWL ENGINE ───────────────────────────────────────────────────
// Sequential same-domain crawl with SSRF validation on every link.
// HTTP tiers only — no browser overhead. Returns raw HTML per page.
// Defaults: maxDepth=2, maxPages=50, delay=1000ms

import { validateUrl, redactUrl, redactUrlsInText, assertProxyUrlSafe } from './ssrf.mjs';
import { autoEscalate, resolveTier, validateTierHint } from './tier-decision.mjs';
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
import { createDomainRateLimiter } from './retry.mjs';
import { createLogger } from './logger.mjs';
import { readFileSync } from 'node:fs';
import {
  PagehaulError,
  ERROR_CODES,
  SSRF_BLOCKED,
  BROWSER_NOT_FOUND,
  CRAWL_TIER_HINT_FAILED,
  FETCH_FAILED,
  INVALID_TIER,
} from './errors.mjs';
import { norm, scoreUrl, heapPush, heapPop, extractLinks } from './crawl-frontier.mjs';
import { loadCheckpoint, saveActiveCheckpoint, writeCrawlCheckpoint } from './crawl-checkpoint.mjs';
import { getWatchState } from './crawl-state.mjs';

// Re-exported for existing consumers (scrape.mjs SIGINT handler, tests) —
// defined in crawl-state.mjs / crawl-checkpoint.mjs to break the import cycle.
export { getWatchState, saveActiveCheckpoint };

// ponytail: native Set — O(1) lookup, proportional memory, iterable for checkpoint

// ponytail: memory guard — 2.7GB device; warn at 200MB RSS, hard-stop at 400MB RSS
const MEMORY_WARN_MB = 200;
const MEMORY_STOP_MB = 400;

// SEC: track active browser-tier crawls across concurrent requests for memory estimation
// Each Chromium instance uses ~200-350MB; this counter enables cross-crawl OOM prevention
let activeBrowserCrawls = 0;

const _defaultLog = createLogger({ module: 'crawl' });

/**
 * Sleep that clears its timer when `signal` aborts — an abandoned setTimeout
 * would otherwise keep the event loop alive after cancellation, and a rejecting
 * sleep lets the crawl break out cleanly instead of hanging mid-delay.
 * @internal
 */
function _sleepInterruptible(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PagehaulError(ERROR_CODES.ABORTED, 'crawl aborted'));
      return;
    }
    let onAbort;
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      onAbort = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(new PagehaulError(ERROR_CODES.ABORTED, 'crawl aborted during inter-page delay'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Normalize and clamp crawl parameters with NaN/negative guards.
 * @param {Object} raw - raw params { depth, maxPages, delay }
 * @param {Object} [caps] - { maxDepthCap, maxPagesCap, minDelay }
 * @returns {{ depth: number, maxPages: number, delay: number }}
 */
export function normalizeCrawlParams(raw = {}, caps = {}) {
  const { maxDepthCap = 10, maxPagesCap = 50, minDelay = 1000 } = caps;
  let depth = parseInt(raw?.depth ?? '2', 10);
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

  const rawRobots = raw?.checkRobots ?? raw?.['check-robots'] ?? raw?.['no-check-robots'];
  // Default-on: checkRobots is true unless explicitly disabled via no-check-robots.
  // why: --no-check-robots=false must ENABLE robots (not disable it); the truthiness
  // of the raw value alone is inverted, so branch on the flag's presence explicitly.
  let checkRobots = true;
  if (raw?.['no-check-robots'] !== undefined) {
    checkRobots = !raw['no-check-robots'];
  } else if (rawRobots !== undefined) {
    checkRobots = !!rawRobots;
  }

  return { depth, maxPages, delay, throttle, maxConcurrent, checkRobots };
}

// ─── SHARED STATE FOR SIGINT CHECKPOINT SAVE ──────────────────────────────────
// _watchState lives in crawl-state.mjs (imported above, re-exported below) so
// crawl-checkpoint.mjs can read it without importing crawl.mjs — the previous
// cycle (crawl → crawl-checkpoint → crawl) is broken.
// The SIGINT handler in scrape.mjs reaches it through crawl.mjs's re-export.
const _watchState = getWatchState();

/**
 * Crawl starting from seed URL. Yields {url, html, depth, links}.
 * @param {string} seedUrl - Starting URL
 * @param {Object} [opts] - Crawl options
 * @param {number} [opts.maxDepth=2] - Maximum link-follow depth
 * @param {number} [opts.maxPages=50] - Maximum pages to fetch
 * @param {number} [opts.delay=1000] - Delay between requests in ms
 * @param {boolean} [opts.sameDomain=true] - Stay on same hostname as seed
 * @param {boolean} [opts.checkRobots=true] - Respect robots.txt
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
    checkRobots = true,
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
    proxy,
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

  // Declared outside the try so the finally (sibling block) can read it —
  // a `let` inside the try would not be visible to the finally.
  let ownsWatchState = false;
  // Generator-level try/finally ensures _watchState cleanup runs even if
  // the generator is abandoned early (consumer calls .return()/.throw() or stops iterating)
  try {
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

    // Only one crawl owns the shared watch state at a time — concurrent crawls
    // must not overwrite each other's mid-crawl state, and a crawl that did not
    // set the state must not null it out in its finally (cross-crawl overwrite/
    // nulling race). The first crawl to start while no other is active owns it.
    ownsWatchState = false;
    if (!_watchState._active) {
      ownsWatchState = true;
      _watchState._active = true;
      _watchState.seedUrl = seedUrl;
      _watchState.cpPath = cpPath;
      _watchState.checkpoint = !!checkpoint;
      _watchState.checkpointInterval = checkpointInterval;
      _watchState.maxDepth = maxDepth;
      _watchState.maxPages = maxPages;
      _watchState.pagesFetched = 0;
    }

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
          heapPush(frontier, node);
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

    // Persistently SSRF/DNS-blocked URLs across the whole crawl. Checked BEFORE
    // `visited.has(n)` so a blocked URL never leaks back into result.links when it
    // is re-discovered on a later page: `visited.has(n)` alone would skip the
    // per-page block record and drop the URL from that page's filter — the
    // persistent set closes that gap, and also spares repeat DNS lookups.
    const ssrfBlocked = new Set();

    // Fail fast on an invalid/unsafe proxy once, before the frontier loop — an
    // unsafe proxy must not be re-validated per URL, and fetch retries must not
    // re-queue the whole frontier for a bad proxy.
    await assertProxyUrlSafe(proxy);

    while (frontier.length > 0 && pagesFetched < maxPages) {
      // Lift state to shared object for SIGINT checkpoint save — only the owning
      // crawl writes it (see ownership guard at crawl start).
      if (ownsWatchState) {
        _watchState.frontier = frontier;
        _watchState.visited = visited;
        _watchState.results = results;
        _watchState.pagesFetched = pagesFetched;
      }

      if (signal?.aborted) {
        // Pre-aborted / between-pages cancellation stops the crawl cleanly
        // (done, not an error) — mid-fetch and mid-delay aborts still throw
        // and surface as aborted errors downstream.
        log('[crawl] abort signal received — stopping crawl');
        break;
      }

      // why: safety ceiling — prevents unbounded memory growth from dedup set on link-heavy sites
      if (visited.size > 50000) {
        log('[crawl] dedup ceiling reached (50K unique URLs), stopping discovery');
        break;
      }
      const { url, depth, retries = 0, score } = heapPop(frontier);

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
          heapPush(frontier, { url, depth, score: score * 0.5, retries: (retries || 0) + 1 });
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
      // Track whether we incremented activeBrowserCrawls so we can decrement in finally
      const didIncrementBrowserCrawl =
        isBrowserTierLocal && effectiveMaxTier >= BROWSER_TIER_START_IDX;
      if (didIncrementBrowserCrawl) activeBrowserCrawls++;
      // Create per-fetch AbortSignal with timeout enforcement
      // If caller provided signal, combine with timeout; otherwise create timeout-only signal
      const fetchSignal =
        timeout !== undefined
          ? signal
            ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
            : AbortSignal.timeout(timeout)
          : signal;
      try {
        html = await _autoEscalate(
          url,
          // why proxy here: every HTTP tier already honours opts.proxy,
          // but crawl() never put it in this object — so `--proxy` on a crawl was accepted,
          // printed nothing, and sent every page from the operator's real IP. Silent for the
          // whole crawl, not one request.
          { skipThrottle: true, _jar, timeout, proxy, signal: fetchSignal },
          { log, maxTierIdx: effectiveMaxTier, tenantId, checkRobots },
        );
        if (limiter?.recordResult) {
          limiter.recordResult(url, Date.now() - _fetchStart);
        }
        // why: do NOT recordScrapeResult here — autoEscalate already records
        // outcomes internally. Double-recording inflates failure counts and
        // makes backoff exponent increment 2× faster. See F1 in final review.
      } catch (err) {
        fetchFailures++;
        // Abort/cancel errors are terminal — never reclaim them back into the
        // frontier; a cancelled crawl stops here (thrown, not reclaimed) and the
        // finally blocks clean up.
        if (err?.name === 'AbortError' || signal?.aborted) {
          log(`[crawl] fetch aborted — stopping crawl: ${redactUrl(url)}`);
          throw err;
        }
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
          heapPush(frontier, { url, depth, retries: retries + 1, score });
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
        // Per-fetch cleanup: runs even if fetch throws or catch continues.
        // Decrement must match the increment condition to avoid negative counter.
        if (didIncrementBrowserCrawl) activeBrowserCrawls--;
        // Release MUST be in finally — catch does `continue` which skipped the old location,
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
          await writeCrawlCheckpoint(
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
      const links = extractLinks(
        html.length > 500_000 ? html.slice(0, 500_000) : html,
        url,
        sameDomain,
        seedHost,
      );
      for (const link of links) {
        // why: ceiling enforced inside the link loop so discovery stops the moment
        // the cap is hit, however many links remain on this page.
        if (visited.size > 50000) {
          log('[crawl] dedup ceiling reached (50K unique URLs), stopping discovery');
          break;
        }
        const n = norm(link);
        // Persistently blocked URLs are never re-validated (no repeat DNS lookups)
        // and never leak back into result.links on repeat discovery.
        if (ssrfBlocked.has(n)) continue;
        if (visited.has(n)) continue;
        visited.add(n);
        // Links at max depth never enter the frontier — skip the DNS lookup.
        if (depth + 1 > maxDepth) continue;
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
        if (depth + 1 <= maxDepth && frontier.length < 60_000) {
          const score = scoreUrl(link, seedHost, seedPath);
          heapPush(frontier, { url: link, depth: depth + 1, score });
        }
      }

      const filteredLinks = links.filter((l) => !ssrfBlocked.has(norm(l)));
      // SEC-068: truncate HTML to 500KB to prevent memory blowup on large pages
      const MAX_HTML_SIZE = 500 * 1024;
      const truncated = Boolean(html) && html.length > MAX_HTML_SIZE;
      const safeHtml = truncated ? html.slice(0, MAX_HTML_SIZE) : html;
      const result = {
        url,
        html: safeHtml,
        depth,
        links: filteredLinks,
        // why: a sliced page is not the page. Without the flag a consumer cannot tell a short
        // page from a cut one, and every crawl consumer (CLI JSONL, HTTP NDJSON, MCP) reads this
        // object as-is.
        ...(truncated ? { truncated: true } : {}),
      };
      // SEC-AUDIT: only accumulate results when checkpointing (HIGH-3)
      // Without checkpointing, the generator yields results but doesn't retain them.
      if (checkpoint) results.push(result);

      // SEC: bounds accumulated result size — counts ALL yielded pages, not just checkpointed
      totalBytes += result.html?.length || 0;
      const overCap = totalBytes > MAX_CRAWL_BYTES;
      if (overCap) {
        // Yield the final page before checkpointing so the yielded page count matches
        // checkpointed results.length and pagesFetched.
        yield result;
        log(
          `[crawl] memory cap reached (${(totalBytes / 1024 / 1024).toFixed(1)}MB), stopping crawl`,
        );
        // Checkpoint before break so the capped page set is consistent for resume.
        if (checkpoint && cpPath) {
          await writeCrawlCheckpoint(
            cpPath,
            frontier,
            visited,
            results,
            seedUrl,
            maxDepth,
            maxPages,
            pagesFetched,
          );
          log(`[checkpoint] saved at memory cap — page ${pagesFetched}`);
        }
        break;
      }

      // Checkpoint save: every checkpointInterval pages
      if (checkpoint && cpPath && pagesFetched % checkpointInterval === 0) {
        await writeCrawlCheckpoint(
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
      if (!overCap && frontier.length > 0 && pagesFetched < maxPages) {
        await _sleepInterruptible(effectiveDelay, signal);
      }
    }

    // SEC-064: log crawl completion
    if (pagesSkipped > 0) {
      log(`[crawl] partial: ${pagesFetched} fetched, ${pagesSkipped} skipped (waf-challenge)`);
    }
    log(`[crawl] done: ${pagesFetched} pages fetched, ${visited.size} URLs visited`);

    // H6: save final checkpoint — ensures short crawls (< checkpointInterval) produce a file
    if (checkpoint && cpPath && results.length > 0) {
      await writeCrawlCheckpoint(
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

    // F25: preserve inner error codes — engine refusals (WAF_BLOCKED, CONTENT_BLOCKED)
    // were re-wrapped as FETCH_FAILED "Check network connectivity" which lies about
    // blocked sites. Also save checkpoint on throw path so resume position isn't lost.
    if (pagesFetched === 0 && fetchFailures > 0) {
      // best-effort checkpoint save on throw — bounded by existing caps
      if (checkpoint && cpPath) {
        try {
          await writeCrawlCheckpoint(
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
  } finally {
    // Clear shared state only if this crawl owns it — a concurrent crawl may have
    // since taken over; nulling its state loses the live crawl's position.
    if (ownsWatchState) {
      _watchState._active = false;
      _watchState.frontier = null;
      _watchState.visited = null;
      _watchState.results = null;
    }
  }
}
