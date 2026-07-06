#!/usr/bin/env node
/**
 * pagehaul v1.4.0 — 4-Tier Intelligent Scraper for Termux
 *
 * TIER SYSTEM:
 *   --tier=ultralight → got-scraping (anti-detection HTTP, ~30-50MB RAM)
 *   --tier=light      → Node fetch() (instant, ~10MB RAM, for static HTML)
 *   --tier=balanced   → Chromium, memory-optimized (~200-350MB RAM)
 *   --tier=heavy      → Chromium, full features (~300-450MB RAM)
 *   --tier=auto       → Auto-detect (default) — tries each, escalates on failure
 *
 * ANTI-DETECTION:
 *   --no-rotate-ua    Disable per-request UA rotation (40 real browser UAs)
 *   --header="K: V"   Custom HTTP header (repeatable, all tiers)
 *   --proxy-list=<f>  Rotate proxies from file (one per line, round-robin)
 *   --screenshot[=d]  Save full-page PNG after Chromium scrape
 *
 * OUTPUT FORMATS:
 *   --format=markdown  (default for LLM consumption — cleaned via readability + turndown)
 *   --format=html      (raw HTML)
 *   --format=json      (structured: title, content, meta, links, text length)
 *
 * Usage:
 *   node scrape.mjs <url> [options]
 *   node scrape.mjs <url> --tier=auto --format=markdown
 *   node scrape.mjs <url> --out=file.md --tier=balanced
 *   node scrape.mjs --batch urls.txt --tier=balanced --format=json
 *   node scrape.mjs <url> --proxy-list=proxies.txt --header "X-Api-Key: abc"
 */

import * as fs from 'fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'url';
import { validateUrl } from './lib/ssrf.mjs';
import { cacheRead, cacheWrite } from './lib/cache.mjs';
import { rateLimit, withRetry } from './lib/retry.mjs';
import { TIER_ORDER, TIER_FETCH, autoEscalate } from './lib/engine.mjs';
import { formatOutput } from './lib/format.mjs';
import { loadConfig } from './lib/config.mjs';
import { loadProxyList, createRotator, redactProxy } from './lib/proxy.mjs';
import { triggerShutdown, createBrowserPool, extractFromContext, closeBrowserPool, BALANCED_BLOCK_PATTERNS, HEAVY_BLOCK_PATTERNS, fetchLight, fetchUltraLight } from './lib/fetch.mjs';
import { extractStructured } from './lib/extract.mjs';
import { execFileSync } from 'node:child_process';
import { VERSION } from './serve.mjs';

// ─── LOGGING ─────────────────────────────────────────────────────────────────
// why: --quiet suppresses all stderr except errors; --verbose adds detail.
// Piping output to other tools requires clean stdout, no stderr noise.

let _quiet = false;
let _verbose = false;

// why: two functions instead of three — log respects --quiet, logError always prints.
// logVerbose was a one-liner wrapper adding nothing; callers now use log with level param.
function log(msg) {
  if (!_quiet) console.error(msg);
}
function logVerbose(msg) {
  if (_verbose && !_quiet) console.error(msg);
}
function logError(msg) {
  console.error(msg);
}

// ponytail: redact sensitive info from URLs for error messages — never echo credentials or query params
function redactUrl(url) {
  try {
    const u = new URL(url);
    u.search = '';
    if (u.password || u.username) { u.username = ''; u.password = ''; }
    return u.href;
  } catch { return url; }
}

/**
 * Set verbosity level for log output.
 * @param {Object} [opts] - Verbosity options
 * @param {boolean} [opts.quiet=false] - Suppress all stderr except errors
 * @param {boolean} [opts.verbose=false] - Show detailed tier selection and timing info
 */
function setVerbosity({ quiet = false, verbose = false } = {}) {
  _quiet = quiet;
  _verbose = verbose;
}

// ─── CLI PARSER ───────────────────────────────────────────────────────────────

/**
 * Parse CLI arguments into a structured options object.
 * Positional first arg (non-flag) becomes url. All --key=value pairs are parsed.
 * Boolean flags (no =value) become true.
 * @param {string[]} args - process.argv.slice(2)
 * @returns {Object} Parsed options with url, tier, format, timeout, etc.
 */
function parseArgs(args) {
  const url = args[0] && !args[0].startsWith('--') ? args[0] : null;
  const remaining = url ? args.slice(1) : args;
  const out = {};
  const headers = [];
  for (const arg of remaining) {
    // why: --header is repeatable — each occurrence adds to the array
    if (arg.startsWith('--header=')) {
      headers.push(arg.slice(9));
      continue;
    }
    // why: --no-rotate-ua is a bare boolean flag (no =value possible)
    if (arg === '--no-rotate-ua') {
      out['no-rotate-ua'] = true;
      continue;
    }
    // ponytail: split on first = only, so values containing = (e.g. --extract=title=h1|text) work
    const eqIdx = arg.indexOf('=');
    if (eqIdx === -1) {
      out[arg.slice(2)] = true;
    } else {
      out[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
    }
  }
  if (headers.length > 0) out.headers = headers;
  return { url, ...out };
}

// ─── MAIN DISPATCH ────────────────────────────────────────────────────────────

/**
 * Scrape a single URL through the specified tier (or auto-detect).
 * Handles SSRF validation, cache read/write, rate limiting, formatting, and file output.
 * @param {string} url - URL to scrape (must be http/https)
 * @param {string} tier - Tier to use: 'auto'|'ultralight'|'light'|'balanced'|'heavy'
 * @param {string} format - Output format: 'markdown'|'html'|'json'
 * @param {Object} [opts] - Options
 * @param {string} [opts.out] - File path to write output
 * @param {boolean} [opts.noCache] - Skip disk cache
 * @param {boolean} [opts.noRateLimit] - Skip rate limiting
 * @param {number} [opts.timeout] - Override default timeout
 * @param {string} [opts.waitUntil] - Override browser wait strategy
 * @param {string} [opts.proxy] - HTTP(S) proxy URL
 * @param {number} [opts.maxTierIdx] - Maximum tier index allowed (from profile cap)
 * @returns {Promise<string>} Formatted output
 */
async function runScrape(
  url,
  tier,
  format,
  {
    out,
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
  } = {},
) {
  if (!url || !url.startsWith('http')) {
    throw new Error('Provide a valid URL (http:// or https://)');
  }

  if (!(await validateUrl(url))) {
    throw new Error(`URL blocked by SSRF protection — ${redactUrl(url)}`);
  }

  // why: --check-robots fetches robots.txt and skips disallowed URLs
  if (checkRobots) {
    const { fetchRobotsTxt, isAllowed } = await import('./lib/robots.mjs');
    const rules = await fetchRobotsTxt(url);
    if (!isAllowed(url, rules)) {
      throw new Error(`Blocked by robots.txt — ${redactUrl(url)}`);
    }
  }

  // why: tier cap enforcement — PROFILE=lite in .env or --tierCap in config
  if (maxTierIdx !== undefined && tier !== 'auto' && TIER_ORDER.indexOf(tier) > maxTierIdx) {
    throw new Error(
      `Tier '${tier}' exceeds profile cap (max: ${TIER_ORDER[maxTierIdx]}). Use --tier=auto.`,
    );
  }

  if (!noCache) {
    const cached = cacheRead(url, tier, format);
    if (cached) {
      log(`[cache] HIT for ${url}`);
      return cached;
    }
  }

  if (!noRateLimit) await rateLimit();

  logVerbose(
    `[config] tier=${tier}, format=${format}, timeout=${timeout || 'default'}, waitUntil=${waitUntil || 'default'}, proxy=${redactProxy(proxy)}`,
  );

  // why: clig.dev — "print something in <100ms, before any network request."
  // Users see immediate feedback before Chromium launches (500ms-2s).
  const shortUrl = url.length > 60 ? url.slice(0, 57) + '...' : url;
  log(`[${tier}] fetching ${shortUrl}`);

  const startTime = Date.now();
  let html;

  try {
    if (tier === 'auto') {
      html = await autoEscalate(
        url,
        { timeout, waitUntil, proxy, customHeaders, screenshot, noRotateUA },
        { log, maxTierIdx },
      );
    } else {
      const fetch = TIER_FETCH[tier];
      if (!fetch) throw new Error(`Unknown tier: ${tier}`);
      const opts = {};
      if (timeout) opts.timeout = Number(timeout);
      if (waitUntil) opts.waitUntil = waitUntil;
      if (proxy) opts.proxy = proxy;
      if (customHeaders) opts.customHeaders = customHeaders;
      if (screenshot) opts.screenshot = screenshot;
      if (noRotateUA) opts.noRotateUA = noRotateUA;
      // why: HTTP tiers get more retries (2) — transient failures are common and cheap to retry.
      // Browser tiers get fewer retries (1) — each retry launches a new Chromium instance (~200MB RAM).
      html =
        tier === 'ultralight' || tier === 'light'
          ? await withRetry(() => fetch(url, opts), tier, 2)
          : await withRetry(() => fetch(url, opts), tier, 1);
    }
    log(`[${tier}] done in ${((Date.now() - startTime) / 1000).toFixed(1)}s, ${html.length} chars`);
  } catch (err) {
    logError(`Error: ${err.message}`);
    throw err;
  }

  const output = formatOutput(html, url, format, { selector, showMetadata });
  if (!noCache) cacheWrite(url, tier, format, output);

  if (out) {
    // Security: resolve symlinks and validate output path stays within safe boundaries
    const resolvedOut = path.resolve(out);
    let realOut;
    try { realOut = fs.realpathSync(resolvedOut); } catch { realOut = resolvedOut; }
    const cwd = process.cwd();
    const home = os.homedir();
    if (!realOut.startsWith(cwd) && !realOut.startsWith(home)) {
      throw new Error(`Output path outside working directory: ${out}`);
    }
    fs.writeFileSync(out, output, 'utf8');
    log(`[saved to: ${out}]`);
  }

  return output;
}

// ─── BATCH MODE ───────────────────────────────────────────────────────────────

// why: chunked parallelism — processes URLs in waves of `concurrency` size.
// Maintains output order, prevents memory spikes on 2.7GB RAM devices.
// Concurrency=1 (default) preserves the original sequential streaming behavior.
/**
 * Process multiple URLs from a file with optional parallelism.
 * Reads URLs from file (one per line, # comments ignored), processes in chunks.
 * Outputs results to stdout separated by ---. Progress logged under --verbose.
 * @param {string} file - Path to file containing URLs (one per line)
 * @param {Object} opts - Batch options (same as runScrape, plus concurrency)
 */
async function runBatch(
  file,
  {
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
  },
) {
  if (!fs.existsSync(file)) {
    logError(`Batch file not found: ${file}`);
    process.exit(1);
  }

  const urls = fs
    .readFileSync(file, 'utf8')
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
        noCache, noRateLimit, timeout, waitUntil, proxy, maxTierIdx,
        selector, showMetadata, customHeaders, screenshot, noRotateUA, checkRobots,
      };

      const results = await Promise.allSettled(
        chunk.map(async (url) => {
          if (!(await validateUrl(url))) return { blocked: true, url };

          if (pool) {
            // why: pool reuses one browser with incognito contexts per URL
            const ctx = await pool.borrow();
            try {
              const { content } = await extractFromContext(ctx, url, {
                waitUntil: waitUntil || (tier === 'heavy' ? 'networkidle' : 'domcontentloaded'),
                timeout: Number(timeout) || (tier === 'heavy' ? 45000 : 25000),
                blockPatterns: tier === 'balanced' ? BALANCED_BLOCK_PATTERNS : HEAVY_BLOCK_PATTERNS,
                customHeaders,
                screenshot,
                noRotateUA,
              });
              return formatOutput(content, url, format, { selector, showMetadata });
            } finally {
              await pool.return(ctx);
            }
          }

          // why: proxy-list rotation — each URL gets the next proxy in round-robin
          const urlOpts = rotator ? { ...scrapeOpts, proxy: rotator.next() } : scrapeOpts;
          return runScrape(url, tier, format, urlOpts);
        }),
      );

      for (let j = 0; j < results.length; j++) {
        const r = results[j];
        doneCount++;

        if (r.status === 'rejected') {
          logError(`ERROR [${doneCount}/${urls.length}]: ${r.reason.message}`);
          continue;
        }

        if (r.value?.blocked) {
          log(`[${doneCount}/${urls.length}] SSRF blocked: ${r.value.url}`);
          continue;
        }

        // why: index check preserves \n separator between outputs (no leading separator)
        const isFirst = i === 0 && j === 0;
        process.stdout.write(isFirst ? r.value : '\n---\n' + r.value);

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

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function printHelp() {
  console.log(`pagehaul — 4-tier web scraper

Usage: pagehaul <url> [options]

Examples:
  pagehaul https://example.com                              # auto-detect tier, markdown
  pagehaul https://example.com --tier=ultralight --format=json
  pagehaul https://example.com --selector=article           # extract specific element
  pagehaul --batch urls.txt --concurrency=3 --out=results.md
  pagehaul https://example.com --screenshot                 # save full-page PNG

Options:
  --tier=<tier>       ultralight|light|balanced|heavy|auto (default: auto)
  --format=<fmt>      markdown|html|json (default: markdown)
  --browser=<name>    auto|chromium|chrome|firefox|edge (default: auto)
  --out=<file>        Save output to file
  --timeout=<ms>      Request timeout (default: 15000)
  --quiet             Suppress non-error output
  --verbose           Show tier selection and timing
  --version           Show version number

Advanced:
  --batch=<file>            Process URL list (one per line)
  --concurrency=<n>         Batch parallelism (max: 4)
  --proxy=<url>             Proxy URL (http:// or socks5://)
  --proxy-list=<file>       Rotate proxies from file (one per line)
  --header="Key: Value"     Custom HTTP header (repeatable)
  --no-rotate-ua            Disable per-request UA rotation
  --selector=<css>          Scope extraction to CSS selector
  --extract=<spec>          Multi-field extraction (e.g. "title=h1|text,price=.price|text")
  --metadata                Include YAML front matter in markdown
  --screenshot[=<dir>]      Save full-page PNG (Chromium tiers)
  --wait-until=<event>      domcontentloaded|load|networkidle
  --no-cache                Skip 5-min disk cache
  --no-rate-limit           Skip 1.5s rate limit between scrapes
  --check-robots            Respect robots.txt before scraping
  --sitemap                 Fetch and list sitemap URLs (no scrape)
  --tierCap=<tier>          Max tier for auto mode (default: all)
  --crawl                   BFS deep crawl mode (JSONL to stdout)
  --crawl-depth=<n>         Max crawl depth (default: 2)
  --crawl-max-pages=<n>     Max pages to crawl (default: 50)

Full docs: https://github.com/YOURNAME/pagehaul`);
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    printHelp();
    process.exit(0);
  }

  if (args.includes('--version') || args.includes('-v')) {
    console.log(VERSION);
    process.exit(0);
  }

  // why: load config first, then overlay CLI args. CLI always wins.
  const config = loadConfig();
  const cli = parseArgs(args);
  const merged = { ...config, ...cli };

  setVerbosity({ quiet: merged.quiet, verbose: merged.verbose });

  // why: --browser flag sets PAGEHAUL_BROWSER env var BEFORE detection runs.
  // Detection caches results, so we reset cache here to pick up the CLI override.
  if (merged.browser && merged.browser !== 'auto') {
    process.env.PAGEHAUL_BROWSER = merged.browser;
  }

  // why: show browser info at startup — verbose shows full details, quiet only warns on missing
  // Imported lazily to avoid circular dependency (fetch.mjs → detect.mjs → no deps on scrape.mjs)
  const { printBrowserInfo, _resetDetectionCache } = await import('./lib/detect.mjs');
  _resetDetectionCache();
  printBrowserInfo({ quiet: merged.quiet });

  // why: 'serve' subcommand — parseArgs captures it as url; start HTTP server mode
  if (merged.url === 'serve') {
    const { startServer } = await import('./serve.mjs');
    const port = merged.port || process.env.PAGEHAUL_PORT || 7717;
    await startServer({ port });
    return;
  }

  // why: PROFILE env var (set by installer) determines tier cap.
  // 'lite' = only HTTP tiers (0-1), 'full' or unset = all tiers (0-3).
  const tierCap = merged.tierCap || (process.env.PROFILE === 'lite' ? 'light' : null);
  const maxTierIdx = tierCap ? TIER_ORDER.indexOf(tierCap) : 3;

  // why: --sitemap is a standalone mode — fetch URLs from sitemap, no scraping
  if (merged.sitemap) {
    const { fetchSitemap } = await import('./lib/robots.mjs');
    // Security: validate sitemap URL before fetching — prevents SSRF via --sitemap
    const sitemapUrl = typeof merged.sitemap === 'string' ? merged.sitemap : merged.url;
    if (!(await validateUrl(sitemapUrl))) {
      throw new Error(`Sitemap URL blocked by SSRF protection — ${redactUrl(sitemapUrl)}`);
    }
    const urls = await fetchSitemap(
      typeof merged.sitemap === 'string' ? merged.sitemap : merged.url,
    );
    for (const u of urls) process.stdout.write(u + '\n');
    process.exit(0);
  }

  // why: --batch <file> is a special positional arg — parseArgs captures it as { batch: '<file>' }
  const batchFile = merged.batch && merged.batch !== true ? merged.batch : null;

  // why: --proxy-list creates a round-robin rotator; each URL gets the next proxy
  const rotator = merged['proxy-list'] ? createRotator(loadProxyList(merged['proxy-list'])) : null;
  if (rotator) log(`[proxy] loaded ${rotator.count} proxies for rotation`);

  // why: merge config headers with CLI headers; CLI wins on key collision
  // ponytail: normalize config.headers — defaults to [] (array) but spread as object.
  // Array spread produces { "0": "Key: Value" } — silently breaks custom headers.
  const configHeaders = Array.isArray(config.headers)
    ? Object.fromEntries(
        config.headers.map((h) => {
          const i = h.indexOf(':');
          return i > 0 ? [h.slice(0, i).trim(), h.slice(i + 1).trim()] : [h, ''];
        }),
      )
    : config.headers || {};
  const cliHeaders = {};
  for (const h of merged.headers || []) {
    const idx = h.indexOf(':');
    if (idx > 0) cliHeaders[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
  }
  const customHeaders = { ...configHeaders, ...cliHeaders };
  const hasCustomHeaders = Object.keys(customHeaders).length > 0;

  // why: --screenshot can be bare flag (true) or --screenshot=<dir>
  const screenshot =
    merged.screenshot === true
      ? true
      : typeof merged.screenshot === 'string'
        ? merged.screenshot
        : undefined;
  const noRotateUA = merged['no-rotate-ua'] || undefined;

  if (batchFile) {
    await runBatch(batchFile, {
      tier: merged.tier || 'auto',
      format: merged.format || 'markdown',
      noCache: merged['no-cache'] || merged.noCache,
      noRateLimit: merged['no-rate-limit'] || merged.noRateLimit,
      timeout: merged.timeout,
      waitUntil: merged['wait-until'] || merged.waitUntil,
      proxy: merged.proxy,
      concurrency: merged.concurrency,
      maxTierIdx,
      selector: merged.selector,
      showMetadata: merged.metadata,
      customHeaders: hasCustomHeaders ? customHeaders : undefined,
      screenshot,
      noRotateUA,
      rotator,
      checkRobots: merged['check-robots'],
    });
    process.exit(0);
  }

  // why: --extract is a separate mode — fetches HTML via HTTP tiers (no browser), runs
  // extractStructured(), outputs JSON. Separate cache key space (format: 'extract') so
  // extract results don't collide with markdown cache.
  if (merged.extract) {
    if (!merged.url) throw new Error('URL is required for extraction');

    if (!(await validateUrl(merged.url))) {
      throw new Error(`URL blocked by SSRF protection — ${redactUrl(merged.url)}`);
    }

    if (!merged['no-cache'] && !merged.noCache) {
      const cached = cacheRead(merged.url, 'light', 'extract');
      if (cached) {
        log(`[cache] HIT for ${merged.url}`);
        process.stdout.write(cached);
        process.exit(0);
      }
    }

    log(`[extract] fetching ${merged.url}`);
    const startTime = Date.now();
    let html;
    try {
      html = await fetchLight(merged.url, { timeout: merged.timeout });
    } catch {
      // ponytail: fallback to ultralight if light fails (e.g. anti-bot pages)
      html = await fetchUltraLight(merged.url, { timeout: merged.timeout });
    }
    log(`[extract] done in ${((Date.now() - startTime) / 1000).toFixed(1)}s, ${html.length} chars`);

    const result = extractStructured(html, merged.extract, merged.url);
    const json = JSON.stringify(result, null, 2);
    cacheWrite(merged.url, 'light', 'extract', json);
    process.stdout.write(json);
    process.exit(0);
  }

  // why: --crawl activates BFS crawl mode — JSONL output, separate from runScrape.
  // Generic parser auto-captures --crawl, --crawl-depth, --crawl-max-pages.
  if (merged.crawl) {
    // Security: validate seed URL before crawling — prevents SSRF via --crawl
    if (!(await validateUrl(merged.url))) {
      throw new Error(`Crawl seed URL blocked by SSRF protection — ${redactUrl(merged.url)}`);
    }
    const { crawl } = await import('./lib/crawl.mjs');
    const depth = parseInt(merged['crawl-depth'] || '2', 10);
    const maxPages = parseInt(merged['crawl-max-pages'] || '50', 10);
    log(`[crawl] maxDepth=${depth}, maxPages=${maxPages}, seed=${merged.url}`);
    try {
      for await (const result of crawl(merged.url, {
        maxDepth: depth,
        maxPages,
        delay: Number(merged.delay) || 1000,
        checkRobots: merged['check-robots'],
        log,
      })) {
        process.stdout.write(JSON.stringify(result) + '\n');
      }
    } catch (err) {
      logError(`[crawl] error: ${err.message}`);
      process.exit(1);
    }
    process.exit(0);
  }

  const result = await runScrape(merged.url, merged.tier || 'auto', merged.format || 'markdown', {
    out: merged.out,
    noCache: merged['no-cache'] || merged.noCache,
    noRateLimit: merged['no-rate-limit'] || merged.noRateLimit,
    timeout: merged.timeout,
    waitUntil: merged['wait-until'] || merged.waitUntil,
    proxy: merged.proxy || (rotator ? rotator.next() : undefined),
    maxTierIdx,
    selector: merged.selector,
    showMetadata: merged.metadata,
    customHeaders: hasCustomHeaders ? customHeaders : undefined,
    screenshot,
    noRotateUA,
    checkRobots: merged['check-robots'],
  });
  process.stdout.write(result);
}

export { parseArgs, setVerbosity, TIER_ORDER };

// why: guard prevents main() from running when imported by tests
if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  // why: triggerShutdown aborts in-flight requests + closes tracked browsers.
  // Falls through to process.exit after a timeout so finally blocks have time to run.
  let _shuttingDown = false;
  const shutdown = async (sig) => {
    if (_shuttingDown) return; // avoid double-trigger from SIGINT+SIGTERM
    _shuttingDown = true;
    logError(`\n[pagehaul] ${sig} received, shutting down...`);
    // why: close browser pool first (idempotent), then fall through to triggerShutdown
    await closeBrowserPool();
    triggerShutdown(logError);
    // why: 10s force-exit — if finally blocks don't complete in time,
    // we don't want orphan processes either. pkill is the safety net.
    setTimeout(() => {
      logError('[pagehaul] forced exit — running pkill safety net');
      try { execFileSync('pkill', ['-f', 'chromium'], { timeout: 2000, stdio: 'ignore' }); } catch {}
      process.exit(1);
    }, 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGHUP', () => shutdown('SIGHUP'));

  main().catch((err) => {
    logError(`Fatal: ${err.message}`);
    process.exit(1);
  });
}
