// SPDX-License-Identifier: MIT
// ─── CLI MODE HANDLERS ──────────────────────────────────────────────────────
// Extracted from cli-commands.mjs (Task 8 decomposition).
// Mode handlers are self-contained — they only need cli-utils.mjs for logging.
// _DISPATCH lives here to avoid circular dependency with runBatch.

import * as fs from 'node:fs';
import { join } from 'node:path';
import { validateUrl, redactUrl, validatePath, assertUrlSafe, stripBidiChars } from './ssrf.mjs';
import { sanitizeForLog } from './logger.mjs';
// ponytail: old tier/format-keyed cache removed — caching moved to extract.mjs (URL-only key)
import { rateLimit, withRetry } from './retry.mjs';
import { TIER_ORDER, normalizeTimeout } from './constants.mjs';
import { TIER_FETCH, autoEscalate, getRetryCount, assessFinalOutput } from './tier-decision.mjs';
import { formatOutput } from './format.mjs';
import { detectWaf } from './waf.mjs';
import { redactProxy } from './proxy.mjs';
import { createBrowserPool } from './browser-pool.mjs';
import { fetchAndExtract } from './extract.mjs';
import { log, logVerbose, logError, formatCliError, isQuiet } from './cli-utils.mjs';
import { extractDomain } from './url-utils.mjs';
import {
  PagehaulError,
  INVALID_URL,
  INVALID_TIER,
  TIER_EXCEEDED,
  SSRF_BLOCKED,
  CRAWL_ABORTED,
  MISSING_FIELD,
  CONTENT_BLOCKED,
  ROBOTS_BLOCKED,
  CONTENT_TOO_SHORT,
} from './errors.mjs';

// ─── SCRAPE ──────────────────────────────────────────────────────────────────

/**
 * Options for runScrape and runBatch.
 * @typedef {Object} ScrapeOptions
 * @property {string} [out] - File path to write output
 * @property {string} [proxy] - HTTP/SOCKS5 proxy URL
 * @property {boolean} [noCache] - Skip disk cache
 * @property {boolean} [noRateLimit] - Skip rate limiting
 * @property {number} [timeout] - Request timeout in ms
 * @property {string} [waitUntil] - Browser page load strategy
 * @property {number} [maxTierIdx] - Maximum tier index for auto-escalation
 * @property {string} [selector] - CSS selector for scoped extraction
 * @property {boolean} [showMetadata] - Include page metadata in output
 * @property {Object} [customHeaders] - Custom HTTP headers
 * @property {string|boolean} [screenshot] - Screenshot output path or true
 * @property {boolean} [noRotateUA] - Disable User-Agent rotation
 * @property {boolean} [checkRobots] - Respect robots.txt
 * @property {string} [session] - Session ID for browser persistence
 * @property {boolean} [blockWebrtc] - Block WebRTC in browser tiers
 * @property {boolean} [canvasNoise] - Add canvas fingerprint noise
 * @property {boolean} [googleSearch] - Use Google search User-Agent
 * @property {boolean} [solveCf] - Attempt Cloudflare challenge solving
 */

/**
 * Scrape a single URL through the specified tier (or auto-detect).
 * Handles SSRF validation, cache read/write, rate limiting, formatting, and file output.
 * @param {string} url - URL to scrape (must be http/https)
 * @param {string} tier - Tier to use: 'auto'|'ultralight'|'light'|'balanced'|'heavy'
 * @param {string} format - Output format: 'markdown'|'html'|'json'
 * @param {ScrapeOptions} [opts] - Options (out, proxy, timeout, etc.)
 * @returns {Promise<string>} Formatted output
 */
async function runScrape(url, tier, format, { out, proxy, ...opts } = {}) {
  // Normalize scheme-less URLs: 'httpbin.org/html' → 'http://httpbin.org/html'.
  // Same regex as scrapeUrl — startsWith('http') falsely matched 'httpbin.org/html'
  // before, sending a bare hostname into assertUrlSafe/new URL() (CRITICAL-1).
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
  if (!url || !url.startsWith('http')) {
    throw new PagehaulError(INVALID_URL, 'Provide a valid URL (http:// or https://)');
  }

  await assertUrlSafe(url);

  // M2: validate session name early — prevents path traversal on all tiers (not just browser)
  if (opts.session) {
    const { _validateSessionName } = await import('./session.mjs');
    _validateSessionName(opts.session);
  }

  // why: default-on robots.txt/ai.txt compliance — check unless explicitly opted out (--no-check-robots)
  if (opts.checkRobots !== false) {
    const { fetchRobotsTxt, isAllowed } = await import('./robots.mjs');
    // why V4+V5: forward --proxy so the robots fetch uses the same network path
    // as the scrape itself — without it, proxy users' robots requests leak their real IP.
    const rules = await fetchRobotsTxt(url, { proxy });
    if (!isAllowed(url, rules)) {
      throw new PagehaulError(ROBOTS_BLOCKED, `Blocked by robots.txt — ${redactUrl(url)}`);
    }
  }

  // why: tier cap enforcement — PROFILE=lite (installer-set env var) or --tierCap in config
  if (
    opts.maxTierIdx !== undefined &&
    tier !== 'auto' &&
    TIER_ORDER.indexOf(tier) > opts.maxTierIdx
  ) {
    throw new PagehaulError(
      TIER_EXCEEDED,
      // why name the source: "max: light" alone leaves the user guessing which knob to turn.
      // The cap comes from `tierCap` (CLI flag or scrape.config.json) or `PROFILE=lite`
      // (installer-set) — only the caller knows, and only the caller can say.
      `Tier '${tier}' exceeds profile cap (max: ${TIER_ORDER[opts.maxTierIdx]}, from ${
        opts.tierCapSource || 'tier cap'
      }). Use --tier=auto.`,
      {
        // why a DYNAMIC suggestion: errors.mjs's static fallback said "--tier=light or lower",
        // which is wrong for every cap stricter than `light` — with a `ultralight` cap it
        // names the exact tier the user just had rejected. The cap is known here, so name the
        // tier the user can actually pick. Same defect class as the old "Increase maxTierIdx":
        // advice that cannot be followed.
        suggestion: `Use --tier=${TIER_ORDER[opts.maxTierIdx]} or lower, or raise '${
          opts.tierCapSource === 'PROFILE=lite' ? 'tierCap' : opts.tierCapSource
        }'`,
      },
    );
  }

  if (!opts.noRateLimit) await rateLimit();

  logVerbose(
    `[config] tier=${sanitizeForLog(tier)}, format=${sanitizeForLog(format)}, timeout=${sanitizeForLog(opts.timeout || 'default')}, waitUntil=${sanitizeForLog(opts.waitUntil || 'default')}, proxy=${sanitizeForLog(redactProxy(proxy))}`,
  );

  // why: clig.dev — "print something in <100ms, before any network request."
  // Users see immediate feedback before Chromium launches (500ms-2s).
  log(`[${tier}] fetching ${redactUrl(url)}`);

  const startTime = Date.now();
  let html;
  // ponytail: XHR accumulator — populated by extractFromContext when captureXhr is set
  const xhrResults = opts.captureXhr ? [] : undefined;

  try {
    // CDP endpoint bypass — connect to external browser, scrape, and return
    if (opts.cdpEndpoint) {
      const { connectCdp } = await import('./cdp.mjs');
      const { extractFromContext, BROWSER_TIER_CONFIG, _setupSsrfRoute } =
        await import('./browser.mjs');
      const cdp = await connectCdp(opts.cdpEndpoint, {
        canvasNoise: opts.canvasNoise,
        caFile: opts.cdpCaFile,
      });
      try {
        // FL-04: always create a fresh context — never reuse existing CDP contexts
        const context = await cdp.browser.newContext();
        // FL-04: arm SSRF interceptor BEFORE navigation — cdp.mjs:100–103 is fire-and-forget
        await _setupSsrfRoute(context);
        const result = await extractFromContext(context, url, {
          waitUntil: opts.waitUntil ?? undefined,
          timeout: opts.timeout,
          customHeaders: opts.customHeaders,
          screenshot: opts.screenshot,
          noRotateUA: opts.noRotateUA,
          canvasNoise: opts.canvasNoise,
          // Read from the tier config, not `opts` — nothing in runScrape ever sets
          // opts.behavioralFingerprint, so forwarding that forwards undefined forever.
          // BROWSER_TIER_CONFIG is the single source of truth for "what this tier
          // does in a browser"; the CDP path was the one browser path not consulting it.
          behavioralFingerprint: BROWSER_TIER_CONFIG[tier]?.behavioralFingerprint,
          captureXhr: opts.captureXhr,
          tier, // gates challenge auto-recovery to browser tiers
        });
        // `content`, not `html`: extractFromContext returns { content, finalUrl } on
        // every path (browser-extract.mjs:73, :202, :330). Reading `.html` here
        // assigned undefined, so every --cdp-endpoint scrape returned nothing —
        // a shipped flag that could never have worked, and no test covered it.
        html = result.content;
      } finally {
        await cdp.close();
      }
    } else if (tier === 'auto') {
      html = await autoEscalate(
        url,
        {
          timeout: opts.timeout,
          waitUntil: opts.waitUntil ?? undefined,
          proxy,
          customHeaders: opts.customHeaders,
          screenshot: opts.screenshot,
          noRotateUA: opts.noRotateUA,
          session: opts.session,
          blockWebrtc: opts.blockWebrtc,
          canvasNoise: opts.canvasNoise,
          googleSearch: opts.googleSearch,
          solveCf: opts.solveCf,
          captureXhr: opts.captureXhr,
          xhrResults,
          skipThrottle: true, // single-scrape: throttle only matters for crawl politeness
        },
        { log, maxTierIdx: opts.maxTierIdx, tenantId: opts.tenantId || 'cli' },
      );
    } else {
      const fetch = TIER_FETCH[tier];
      if (!fetch) throw new PagehaulError(INVALID_TIER, `Unknown tier: ${tier}`);
      const fetchOpts = {};
      if (opts.timeout) fetchOpts.timeout = normalizeTimeout(opts.timeout);
      if (opts.waitUntil) fetchOpts.waitUntil = opts.waitUntil;
      if (proxy) fetchOpts.proxy = proxy;
      if (opts.customHeaders) fetchOpts.customHeaders = opts.customHeaders;
      if (opts.screenshot) fetchOpts.screenshot = opts.screenshot;
      if (opts.noRotateUA) fetchOpts.noRotateUA = opts.noRotateUA;
      if (opts.session) fetchOpts.session = opts.session;
      if (opts.blockWebrtc) fetchOpts.blockWebrtc = true;
      if (opts.canvasNoise) fetchOpts.canvasNoise = true;
      if (opts.googleSearch) fetchOpts.googleSearch = true;
      if (opts.solveCf) fetchOpts.solveCf = true;
      if (opts.captureXhr) fetchOpts.captureXhr = true;
      if (xhrResults) fetchOpts.xhrResults = xhrResults;
      fetchOpts.skipThrottle = true; // single-scrape: throttle only matters for crawl politeness
      html = await withRetry(() => fetch(url, fetchOpts), tier, getRetryCount(tier));
    }
    log(`[${tier}] done in ${((Date.now() - startTime) / 1000).toFixed(1)}s, ${html.length} chars`);
  } catch (err) {
    logError(`scrape failed: ${redactUrl(url)} — ${formatCliError(err)}`);
    throw err;
  }

  // why: surface WAF detection to CLI users — JSON output has the `waf` field,
  // but CLI users see challenge page HTML with no feedback.
  const waf = detectWaf(html);
  if (waf.detected && !isQuiet()) {
    process.stderr.write(
      `⚠ WAF detected: ${waf.vendor} (${Math.round(waf.confidence * 100)}% confidence)\n`,
    );
  }

  let output = await formatOutput(html, url, format, {
    selector: opts.selector,
    showMetadata: opts.showMetadata,
  });

  // Outcome gate: challenge pages that survive conversion are caught here
  const gate = assessFinalOutput(output, { tier, selector: opts.selector, format });
  if (!gate.ok) {
    const code = gate.reason === 'too-short' ? CONTENT_TOO_SHORT : CONTENT_BLOCKED;
    throw new PagehaulError(code, `Outcome gate: ${gate.reason}`);
  }

  // ponytail: XHR results — only for json format, truncated to 10KB per response body
  if (opts.captureXhr && format === 'json') {
    try {
      const parsed = JSON.parse(output);
      parsed.xhr = xhrResults.map((r) => ({
        url: r.url,
        status: r.status,
        // SEC-AUDIT (CLI-5): strip control chars + ANSI from XHR bodies before re-insertion —
        // without this, page-controlled bodies reintroduce bidi/C1/DEL/ANSI after formatOutput sanitized them
        // ponytail: reuse sanitizeForLog (logger.mjs) — strips control chars + all ANSI sequences, not just CSI
        body: sanitizeForLog(r.body.slice(0, 10_000)),
      }));
      output = JSON.stringify(parsed, null, 2);
    } catch {
      // ponytail: if output isn't valid JSON, skip xhr attachment — don't break output
    }
  }

  if (out) {
    const realOut = validatePath(out);
    fs.writeFileSync(realOut, output, 'utf8');
    log(`[saved to: ${out}]`);
  }

  return output;
}

// ─── BATCH MODE ───────────────────────────────────────────────────────────────

/**
 * Filename-safe slug for a batch output file: `<index>-<slug>.<ext>`.
 * Host alone is not enough — a batch of 20 URLs from one site produced 20 files all
 * named `1-example.com.txt` … `20-example.com.txt`, distinguishable only by index. The
 * path is the part that identifies the page, so it goes in too.
 * Falls back to `page` when the URL cannot be parsed (it is already validated by
 * validateUrl before reaching here, but a slug is never a reason to fail a run).
 */
function _outSlug(url) {
  const host = extractDomain(url);
  if (!host) return 'page';
  let path = '';
  try {
    const { port, pathname } = new URL(url);
    path = port ? `${port}${pathname}` : pathname;
  } catch {
    // extractDomain parsed it a moment ago, so this is near-unreachable; a host-only
    // slug is a poor name, not a reason to lose the result.
  }
  const slug = `${host}${path}`.replace(/[^a-z0-9.-]+/gi, '-').replace(/^[-.]+|[-.]+$/g, '');
  // why: 255-byte filename limit — a deep path would otherwise ENAMETOOLONG and lose
  // the result at the write step, which is the exact data loss this path exists to stop.
  return slug ? slug.slice(0, 200) : 'page';
}

// why: chunked parallelism — processes URLs in waves of `concurrency` size.
// Maintains output order, prevents memory spikes on 2.7GB RAM devices.
// Concurrency=1 (default) preserves the original sequential streaming behavior.
/**
 * Process multiple URLs from a file with optional parallelism.
 * Reads URLs from file (one per line, # comments ignored), processes in chunks.
 * Outputs results to stdout separated by ---. Progress logged under --verbose.
 * @param {string} file - Path to file containing URLs (one per line)
 * @param {ScrapeOptions & { concurrency?: number }} opts - Batch options (extends ScrapeOptions)
 */
async function runBatch(
  file,
  {
    out,
    tier,
    format,
    noCache,
    noRateLimit,
    timeout,
    waitUntil,
    proxy,
    concurrency,
    maxTierIdx,
    selector,
    showMetadata,
    customHeaders,
    screenshot,
    noRotateUA,
    rotator,
    checkRobots,
    session,
    blockWebrtc,
    canvasNoise,
    googleSearch,
    solveCf,
    captureXhr,
  },
) {
  if (!fs.existsSync(file)) {
    logError(`Batch file not found: ${file}`);
    process.exit(1);
  }

  // SEC-AUDIT: validate file path against traversal (MED-7)
  const realFile = validatePath(file);

  // why: --out in batch mode names a DIRECTORY (one file per URL). Fail loudly and
  // early if it is not one — silently writing N results into a single file is the
  // overwrite this path exists to prevent, and creating a directory named after a
  // stray path would be worse still.
  let outDir = null;
  if (out) {
    if (!fs.existsSync(out)) fs.mkdirSync(out, { recursive: true });
    if (!fs.statSync(out).isDirectory()) {
      logError(`--out in batch mode must be a directory (one file per URL): ${out}`);
      process.exit(1);
    }
    outDir = validatePath(out);
  }

  const urls = fs
    .readFileSync(realFile, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  // why: cap at 4 — 2.7GB RAM can't handle more concurrent Chromium instances
  const maxConcurrent = Math.min(Number(concurrency) || 1, 4);

  log(
    `Processing ${urls.length} URLs with tier=${tier}, format=${format}, concurrency=${maxConcurrent}...`,
  );

  // why: pool only activates when tier is explicitly balanced or heavy (not auto).
  // Proxy rotation is not supported in pooled mode — --proxy-list falls through to runScrape.
  const usePool = (tier === 'balanced' || tier === 'heavy') && !rotator;
  let pool = null;
  if (usePool) {
    pool = await createBrowserPool({ proxy });
  }

  const batchStart = Date.now();
  let doneCount = 0;

  try {
    for (let i = 0; i < urls.length; i += maxConcurrent) {
      const chunk = urls.slice(i, i + maxConcurrent);
      const scrapeOpts = {
        noCache,
        noRateLimit,
        timeout,
        waitUntil,
        proxy,
        maxTierIdx,
        selector,
        showMetadata,
        customHeaders,
        screenshot,
        noRotateUA,
        checkRobots,
        session,
        blockWebrtc,
        canvasNoise,
        googleSearch,
        solveCf,
        captureXhr,
      };

      const results = await Promise.allSettled(
        chunk.map(async (url) => {
          const urlStart = Date.now();
          const usedProxy = rotator ? rotator.next() : null;
          try {
            if (!(await validateUrl(url))) return { blocked: true, url };

            if (pool) {
              const { extractFromContext, BALANCED_BLOCK_PATTERNS, HEAVY_BLOCK_PATTERNS } =
                await import('./browser.mjs');
              // why: pool reuses one browser with incognito contexts per URL
              const ctx = await pool.borrow();
              try {
                const { content } = await extractFromContext(ctx, url, {
                  waitUntil: waitUntil || (tier === 'heavy' ? 'networkidle' : 'domcontentloaded'),
                  timeout: normalizeTimeout(timeout, tier === 'heavy' ? 45000 : 25000),
                  blockPatterns:
                    tier === 'balanced' ? BALANCED_BLOCK_PATTERNS : HEAVY_BLOCK_PATTERNS,
                  customHeaders,
                  screenshot,
                  noRotateUA,
                  tier, // gates challenge auto-recovery to browser tiers
                });
                const poolOutput = await formatOutput(content, url, format, {
                  selector,
                  showMetadata,
                });
                const poolGate = assessFinalOutput(poolOutput, { tier, selector, format });
                if (!poolGate.ok) {
                  const code =
                    poolGate.reason === 'too-short' ? CONTENT_TOO_SHORT : CONTENT_BLOCKED;
                  throw new PagehaulError(code, `Outcome gate: ${poolGate.reason}`);
                }
                return poolOutput;
              } finally {
                await pool.return(ctx);
              }
            }

            // why: proxy-list rotation — each URL gets the next proxy
            const urlOpts = usedProxy ? { ...scrapeOpts, proxy: usedProxy } : scrapeOpts;
            return await _DISPATCH.runScrape(url, tier, format, urlOpts);
          } finally {
            // ponytail: record timing for adaptive proxy strategy
            if (rotator?.recordTiming && usedProxy) {
              rotator.recordTiming(usedProxy, Date.now() - urlStart);
            }
          }
        }),
      );

      for (let j = 0; j < results.length; j++) {
        const r = results[j];
        doneCount++;

        if (r.status === 'rejected') {
          logError(`ERROR [${doneCount}/${urls.length}]: ${formatCliError(r.reason)}`);
          continue;
        }

        if (r.value?.blocked) {
          log(`[${doneCount}/${urls.length}] SSRF blocked: ${redactUrl(r.value.url)}`);
          continue;
        }

        // why: index check preserves \n separator between outputs (no leading separator)
        const isFirst = i === 0 && j === 0;
        process.stdout.write(isFirst ? r.value : '\n---\n' + r.value);

        // why: --out in batch mode was silently DROPPED — `out` was never destructured
        // from the options, so every URL's output went to stdout and no file was ever
        // written, while the CLI printed a warning about "overwriting the file for each
        // URL" that described behaviour which never ran. Silent data loss behind a
        // confident-sounding message.
        // One file per URL: `--out` names a DIRECTORY here, and each result lands in
        // `<index>-<slug>.<ext>`. Writing every URL to one path is the overwrite the old
        // warning described — losing N-1 results silently is the same bug wearing a hat.
        if (out) {
          const slug = _outSlug(urls[i + j]);
          const ext = format === 'json' ? 'json' : format === 'html' ? 'html' : 'txt';
          const target = validatePath(join(outDir, `${doneCount}-${slug}.${ext}`));
          fs.writeFileSync(target, r.value, 'utf8');
          log(`[saved to: ${target}]`);
        }

        // why: progress with ETA only shown under verbose, not --quiet
        const elapsed = (Date.now() - batchStart) / 1000;
        const avg = elapsed / doneCount;
        const remaining = (urls.length - doneCount) * avg;
        logVerbose(
          `[${doneCount}/${urls.length}] avg ${avg.toFixed(1)}s, ~${remaining.toFixed(0)}s remaining`,
        );
      }

      // why: rate limit between chunks, not within — concurrent requests in a chunk
      // already share the rate limit window
      if (i + maxConcurrent < urls.length) await new Promise((r) => setTimeout(r, 1000));
    }
  } finally {
    if (pool) await pool.close();
  }
}

// ─── MODE HANDLERS ────────────────────────────────────────────────────────────
// why: extracted from main() for library reusability and to keep main() under 120 lines.
// Each handler is a self-contained mode that can be invoked programmatically or from CLI.

/**
 * Start the HTTP server mode.
 * @param {Object} merged - Merged config+CLI args
 */
async function runServer(merged) {
  const { startServer } = await import('../serve.mjs');
  const port = merged.port ?? process.env.PAGEHAUL_PORT ?? 7717;
  const host = merged.host ?? process.env.PAGEHAUL_HOST ?? '127.0.0.1';
  await startServer({ port, host });
}

/**
 * Report a sitemap failure and exit. F24: propagate coded errors (WAF_BLOCKED,
 * DNS_LOOKUP_FAILED) — blocked ≠ absent.
 *
 * why this is a function and not inline at both call sites: it was `console.error(err.fullMessage)`
 * twice, and fullMessage is deliberately NOT redacted (errors.mjs owns the code prefix for
 * programmatic consumers). Those two lines were the only CLI error sinks bypassing
 * formatCliError, so a FETCH_FAILED carrying a transport message — which embeds the full
 * request URL, query string and userinfo included — reached the terminal in the clear.
 * The two sites were identical, so they are one function.
 */
function _sitemapFail(err) {
  console.error(formatCliError(err));
  process.exit(1);
}

/**
 * Fetch and output URLs from a sitemap.
 * @param {Object} merged - Merged config+CLI args
 * @param {(chunk: string) => unknown} [write] - Sink for the URL lines.
 *   Defaults to process.stdout.write resolved at CALL time, so a caller that swaps
 *   the global still gets it — but BOUND, which is load-bearing. `process.stdout.write`
 *   extracted and invoked bare throws `Cannot read properties of undefined
 *   (reading '_writableState')` on Node 25: the receiver is gone. The old inline
 *   `process.stdout.write(...)` was a method call and never had that problem, so
 *   an unbound default would have been a fresh crash on every successful
 *   `pagehaul map`. Injectable because stdout is the only thing this function
 *   emits: a test that wants to observe it had no other option than replacing
 *   process.stdout.write process-wide, which corrupts node:test's own reporting —
 *   two of three sibling tests silently dropped out of the run's `tests`/`pass`
 *   tally, and a hard assert.fail() inside the affected describe reported as
 *   `fail 0`. Only the URL lines go through here; the console.error paths are
 *   untouched and remain observable another way.
 */
async function runSitemap(merged, write = process.stdout.write.bind(process.stdout)) {
  const { fetchSitemap, discoverSitemapUrl } = await import('./robots.mjs');
  const sitemapUrl = typeof merged.sitemap === 'string' ? merged.sitemap : merged.url;
  // Security: validate sitemap URL before fetching — prevents SSRF via --sitemap
  if (!(await validateUrl(sitemapUrl))) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `Sitemap URL blocked by SSRF protection — ${redactUrl(sitemapUrl)}`,
    );
  }
  // why V4+V5: resolve the same proxy chain as runScrape — --proxy / env proxy
  // must apply to sitemap+robots fetches too, or they leak the real IP.
  const { getEnvProxy } = await import('./proxy.mjs');
  const envProxy = /^[a-z][a-z0-9+.-]*:\/\//i.test(sitemapUrl ?? '')
    ? getEnvProxy(new URL(sitemapUrl).hostname)
    : null;
  const opts = {
    proxy: merged.proxy || envProxy || undefined,
    // why: --timeout is advertised for map; drop to undefined so fetchSitemap's 10s default survives
    timeout: merged.timeout ? normalizeTimeout(merged.timeout) : undefined,
  };
  let urls;
  try {
    urls = await fetchSitemap(sitemapUrl, opts);
  } catch (err) {
    _sitemapFail(err);
  }
  // F8: if no URLs found, discover sitemap via robots.txt Sitemap: + /sitemap.xml probe
  if (urls.length === 0) {
    const discovered = await discoverSitemapUrl(sitemapUrl, opts);
    if (discovered && discovered !== sitemapUrl) {
      try {
        urls = await fetchSitemap(discovered, opts);
      } catch (err) {
        _sitemapFail(err);
      }
    }
  }
  if (urls.length === 0) {
    console.error(`[sitemap] no URLs found in ${redactUrl(sitemapUrl)}`);
    process.exit(1);
  }
  // SEC: sanitize URLs before stdout — attacker-hosted sitemap.xml could include ANSI escape
  // codes or control characters in <loc> elements, causing terminal escape injection.
  for (const u of urls)
    write(
      u
        /* eslint-disable no-control-regex -- comprehensive ANSI strip */
        .replace(
          /\x1B(?:[\x40-\x5a\x5c-\x5f]|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[P\\^_].*?(?:\x1b\\|\x07))/g,
          '',
        )
        /* eslint-enable no-control-regex */
        .replace(/[\x00-\x1f\x7f-\x9f]/g, '') + // eslint-disable-line no-control-regex
        '\n',
    );
}

/**
 * Run structured extraction mode — fetches HTML via HTTP tiers, runs extractStructured(), outputs JSON.
 * @param {Object} merged - Merged config+CLI args
 */
async function runExtract(merged) {
  if (!merged.url) throw new PagehaulError(MISSING_FIELD, 'URL is required for extraction');
  await assertUrlSafe(merged.url);

  // Explicit error for removed LLM extraction feature
  if (merged['llm-extract'] || merged['llm-fallback'] || merged['llm-model']) {
    throw new PagehaulError(
      'LLM_REMOVED',
      'LLM extraction removed. Use CSS selectors with --extract or --preset.',
    );
  }

  log(`[extract] fetching ${redactUrl(merged.url)}`);
  const startTime = Date.now();
  const spec = merged.preset || merged.extract;
  const result = await fetchAndExtract(merged.url, spec, {
    timeout: normalizeTimeout(merged.timeout),
  });
  log(`[extract] done in ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
  // M1: strip bidi override chars from extract field values
  if (result && typeof result === 'object' && result.fields) {
    for (const [key, value] of Object.entries(result.fields)) {
      if (typeof value === 'string') {
        result.fields[key] = stripBidiChars(value);
      }
    }
  }
  const json = JSON.stringify(result, null, 2);
  process.stdout.write(json);
}

/**
 * Run BFS crawl mode — streams JSONL results to stdout.
 * @param {Object} merged - Merged config+CLI args
 */
async function runCrawl(merged) {
  // Security: validate seed URL before crawling — prevents SSRF via --crawl
  if (!(await validateUrl(merged.url))) {
    throw new PagehaulError(
      SSRF_BLOCKED,
      `Crawl seed URL blocked by SSRF protection — ${redactUrl(merged.url)}`,
    );
  }
  const { crawl, normalizeCrawlParams } = await import('./crawl.mjs');
  const { createCheckpointPath, hasCheckpoint } = await import('./crawl-checkpoint.mjs');
  const { depth, maxPages, delay, throttle, maxConcurrent, checkRobots } = normalizeCrawlParams(
    {
      depth: merged['crawl-depth'],
      maxPages: merged['crawl-max-pages'],
      delay: merged.delay,
      throttle: merged.throttle,
      'max-concurrent': merged['max-concurrent'],
      'no-check-robots': merged['no-check-robots'],
    },
    { maxPagesCap: 200 },
  );

  // Checkpoint options
  const checkpoint = !!merged.checkpoint || !!merged['checkpoint-path'];
  let checkpointPath = merged['checkpoint-path'] || null;
  // SEC-AUDIT: validate checkpoint-path against traversal (MED-7)
  if (checkpointPath) checkpointPath = validatePath(checkpointPath);
  let checkpointInterval = parseInt(merged['checkpoint-interval'] || '10', 10);
  if (isNaN(checkpointInterval) || checkpointInterval < 1) checkpointInterval = 10;

  // Generate deterministic checkpoint path if checkpoint enabled and no explicit path
  if (checkpoint && !checkpointPath) {
    checkpointPath = createCheckpointPath(merged.url);
  }

  log(`[crawl] maxDepth=${depth}, maxPages=${maxPages}, seed=${redactUrl(merged.url)}`);
  if (checkpoint) log(`[crawl] checkpoint enabled — ${checkpointPath}`);

  // --out: tee the JSONL stream to one file. Crawl's output unit is a LINE (the
  // process.stdout.write below), so append-only is the 1:1 mapping. Batch writes one
  // file per URL into a directory; applying that here would manufacture 200 filenames
  // for a 200-page crawl. `out` was accepted by KNOWN_FLAGS and taught by two recipes
  // but never read on this path, so it silently wrote nothing and exited 0.
  const outPath = merged.out ? validatePath(merged.out) : null;
  // why keyed on hasCheckpoint: loadCheckpoint restores visited/results but never
  // re-yields them, so a resumed run emits ONLY new pages — truncating there would
  // destroy the previous run's lines.
  const resuming = !!(checkpoint && checkpointPath && hasCheckpoint(checkpointPath));
  if (outPath) {
    if (!resuming) fs.writeFileSync(outPath, '');
    log(`[crawl] saving to ${outPath}`);
  }

  try {
    for await (const result of crawl(merged.url, {
      maxDepth: depth,
      maxPages,
      delay,
      checkRobots,
      log,
      checkpoint,
      checkpointPath,
      checkpointInterval,
      // SEC-AUDIT: validate tier-hint path against traversal (MED-7)
      tierHintFile: merged['tier-hint'] ? validatePath(merged['tier-hint']) : null,
      tier: merged.tier || 'auto',
      throttle,
      maxConcurrent,
      // why: crawl() normalizes both, but runCrawl never handed them over — `--timeout`
      // left a hung target alive for the whole crawl, and `--proxy` sent every page from
      // the real IP. Both flags are in crawl's advertised set.
      timeout: merged.timeout,
      proxy: merged.proxy,
    })) {
      // SEC: strip raw HTML from output — matches serve-handlers.mjs:379
      const { html: _html, ...output } = result; // eslint-disable-line no-unused-vars
      // M1: strip bidi override chars from discovered links AND the result url
      if (Array.isArray(output.links)) {
        output.links = output.links.map(stripBidiChars);
      }
      if (typeof output.url === 'string') {
        output.url = stripBidiChars(output.url);
      }
      // why: apply formatOutput when --format is explicitly set (not default)
      // Preserves raw `html` field for backward compat; adds `content` field with formatted output.
      if (merged.format && merged.format !== 'html' && merged.format !== 'jsonl') {
        output.content = await formatOutput(result.html, result.url, merged.format, {
          selector: merged.selector,
          showMetadata: merged.metadata,
        });
      }
      const line = JSON.stringify(output) + '\n';
      process.stdout.write(line);
      // Append per line, never buffer: a mid-crawl fs throw lands in the catch below
      // and stops the crawl, so everything already yielded must already be on disk.
      if (outPath) fs.appendFileSync(outPath, line);
    }
    // H6: only delete checkpoint if --checkpoint-cleanup is set (default: keep for resume)
    if (
      merged['checkpoint-cleanup'] &&
      checkpoint &&
      checkpointPath &&
      hasCheckpoint(checkpointPath)
    ) {
      fs.unlinkSync(checkpointPath);
      log(`[crawl] checkpoint cleaned up: ${checkpointPath}`);
    }
  } catch (err) {
    logError(`[crawl] ${formatCliError(err)}`);
    process.exitCode = 1;
  }
}

// ─── SHARED OPTION BUILDER ──────────────────────────────────────────────────
// ponytail: deduplicates the ~18-field option object between batch and scrape paths.
// Proxy/rotator differs per path — caller adds it.
function buildScrapeOpts(
  merged,
  { maxTierIdx, tierCapSource, hasCustomHeaders, customHeaders, screenshot, noRotateUA },
) {
  return {
    tier: merged.tier || 'auto',
    format: merged.format || 'markdown',
    noCache: merged['no-cache'] || merged.noCache,
    noRateLimit: merged['no-rate-limit'] || merged.noRateLimit,
    timeout: normalizeTimeout(merged.timeout),
    waitUntil: merged['wait-until'] || merged.waitUntil,
    maxTierIdx,
    tierCapSource,
    selector: merged.selector,
    showMetadata: merged.metadata,
    customHeaders: hasCustomHeaders ? customHeaders : undefined,
    screenshot,
    noRotateUA,
    checkRobots: !merged['no-check-robots'],
    session: merged.session,
    canvasNoise: merged['canvas-noise'],
    googleSearch: merged['google-search'],
    solveCf: merged['solve-cf'],
    cdpEndpoint: merged['cdp-endpoint'],
    cdpCaFile: merged['cdp-ca-file'],
    captureXhr: merged['capture-xhr'],
    impersonate: merged.impersonate,
    tenantId: merged['tenant-id'] || process.env.PAGEHAUL_TENANT_ID || 'cli',
  };
}

// ─── CALL-TIME MOCK CHECK ────────────────────────────────────────────────────
// Tests can replace _DISPATCH.runScrape / runBatch / etc. at call time
// (similar to tier-decision.mjs TIER_FETCH pattern), then invoke main().
// Internal code uses _DISPATCH.X() so replacements are picked up immediately.
/** @type {{ runScrape: Function, runBatch: Function, runCrawl: Function, runExtract: Function, runServer: Function, runSitemap: Function }} */
const _DISPATCH = { runScrape, runBatch, runCrawl, runExtract, runServer, runSitemap };

export {
  runScrape,
  runBatch,
  runCrawl,
  runExtract,
  runServer,
  runSitemap,
  buildScrapeOpts,
  _DISPATCH,
};
