// SPDX-License-Identifier: MIT
// ─── CLI COMMAND HANDLERS ──────────────────────────────────────────────────
// Extracted from scrape.mjs for T6 decomposition. All debug-level cli utilities
// (log, logVerbose, formatCliError, setVerbosity) live in cli-utils.mjs.
// Exports _DISPATCH for call-time mock checks — tests can replace dispatch
// targets before calling main().

import * as fs from 'node:fs';
import { validateUrl, redactUrl, validatePath, ssrfBlockedError, validateHeader } from './ssrf.mjs';
import { cacheRead, cacheWrite } from './cache.mjs';
import { rateLimit, withRetry } from './retry.mjs';
import { TIER_ORDER, TIER_FETCH, autoEscalate, VALID_TIERS, VALID_FORMATS } from './engine.mjs';
import { formatOutput } from './format.mjs';
import { detectWaf } from './waf.mjs';
import { loadConfig } from './config.mjs';
import { loadProxyList, createRotator, redactProxy, getEnvProxy } from './proxy.mjs';
import { extractFromContext, BALANCED_BLOCK_PATTERNS, HEAVY_BLOCK_PATTERNS } from './browser.mjs';
import { createBrowserPool } from './browser-pool.mjs';
import { fetchAndExtract } from './extract.mjs';
import {
  parseArgs,
  printHelp,
  printSubcommandHelp,
  SUBCOMMANDS,
  DEPRECATED_FLAGS,
} from './args.mjs';
import { VERSION } from './version.mjs';
import { log, logVerbose, logError, formatCliError, setVerbosity, isQuiet } from './cli-utils.mjs';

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
    session,
    blockWebrtc,
    canvasNoise,
    googleSearch,
    solveCf,
  } = {},
) {
  if (!url || !url.startsWith('http')) {
    throw new Error('Provide a valid URL (http:// or https://)');
  }

  if (!(await validateUrl(url))) {
    throw new Error(ssrfBlockedError(url));
  }

  // why: --check-robots fetches robots.txt and skips disallowed URLs
  if (checkRobots) {
    const { fetchRobotsTxt, isAllowed } = await import('./robots.mjs');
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
    const cached = cacheRead(url, tier, format, selector);
    if (cached) {
      log(`[cache] HIT for ${redactUrl(url)}`);
      return cached;
    }
  }

  if (!noRateLimit) await rateLimit();

  logVerbose(
    `[config] tier=${tier}, format=${format}, timeout=${timeout || 'default'}, waitUntil=${waitUntil || 'default'}, proxy=${redactProxy(proxy)}`,
  );

  // why: clig.dev — "print something in <100ms, before any network request."
  // Users see immediate feedback before Chromium launches (500ms-2s).
  log(`[${tier}] fetching ${redactUrl(url)}`);

  const startTime = Date.now();
  let html;

  try {
    if (tier === 'auto') {
      html = await autoEscalate(
        url,
        {
          timeout,
          waitUntil,
          proxy,
          customHeaders,
          screenshot,
          noRotateUA,
          session,
          blockWebrtc,
          canvasNoise,
          googleSearch,
          solveCf,
        },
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
      if (session) opts.session = session;
      if (blockWebrtc) opts.blockWebrtc = true;
      if (canvasNoise) opts.canvasNoise = true;
      if (googleSearch) opts.googleSearch = true;
      if (solveCf) opts.solveCf = true;
      // why: HTTP tiers get more retries (2) — transient failures are common and cheap to retry.
      // Browser tiers get fewer retries (1) — each retry launches a new Chromium instance (~200MB RAM).
      html =
        tier === 'ultralight' || tier === 'light'
          ? await withRetry(() => fetch(url, opts), tier, 2)
          : await withRetry(() => fetch(url, opts), tier, 1);
    }
    log(`[${tier}] done in ${((Date.now() - startTime) / 1000).toFixed(1)}s, ${html.length} chars`);
  } catch (err) {
    logError(`scrape failed: ${redactUrl(url)} — ${formatCliError(err)}`);
    throw err;
  }

  // why: surface WAF detection to CLI users — JSON output has the `waf` field,
  // but CLI users see challenge page HTML with no feedback.
  const waf = detectWaf(null, html);
  if (waf.detected && !isQuiet()) {
    process.stderr.write(
      `⚠ WAF detected: ${waf.vendor} (${Math.round(waf.confidence * 100)}% confidence)\n`,
    );
  }

  const output = formatOutput(html, url, format, { selector, showMetadata });
  if (!noCache) cacheWrite(url, tier, format, output, selector);

  if (out) {
    const realOut = validatePath(out);
    fs.writeFileSync(realOut, output, 'utf8');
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
    session,
    blockWebrtc,
    canvasNoise,
    googleSearch,
    solveCf,
  },
) {
  if (!fs.existsSync(file)) {
    logError(`Batch file not found: ${file}`);
    process.exit(1);
  }

  // SEC-AUDIT: validate file path against traversal (MED-7)
  const realFile = validatePath(file);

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
          return _DISPATCH.runScrape(url, tier, format, urlOpts);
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
  const { startServer } = await import('./serve.mjs');
  const port = merged.port ?? process.env.PAGEHAUL_PORT ?? 7717;
  const host = merged.host ?? process.env.PAGEHAUL_HOST ?? '127.0.0.1';
  await startServer({ port, host });
}

/**
 * Fetch and output URLs from a sitemap.
 * @param {Object} merged - Merged config+CLI args
 */
async function runSitemap(merged) {
  const { fetchSitemap } = await import('./robots.mjs');
  const sitemapUrl = typeof merged.sitemap === 'string' ? merged.sitemap : merged.url;
  // Security: validate sitemap URL before fetching — prevents SSRF via --sitemap
  if (!(await validateUrl(sitemapUrl))) {
    throw new Error(`Sitemap URL blocked by SSRF protection — ${redactUrl(sitemapUrl)}`);
  }
  const urls = await fetchSitemap(sitemapUrl);
  for (const u of urls) process.stdout.write(u + '\n');
}

/**
 * Run structured extraction mode — fetches HTML via HTTP tiers, runs extractStructured(), outputs JSON.
 * @param {Object} merged - Merged config+CLI args
 */
async function runExtract(merged) {
  if (!merged.url) throw new Error('URL is required for extraction');
  if (!(await validateUrl(merged.url))) {
    throw new Error(ssrfBlockedError(merged.url));
  }

  const noCache = merged['no-cache'] || merged.noCache;
  if (!noCache) {
    const cached = cacheRead(merged.url, 'light', 'extract');
    if (cached) {
      log(`[cache] HIT for ${redactUrl(merged.url)}`);
      process.stdout.write(cached);
      return;
    }
  }

  log(`[extract] fetching ${redactUrl(merged.url)}`);
  const startTime = Date.now();
  const result = await fetchAndExtract(merged.url, merged.extract, { timeout: merged.timeout });
  log(`[extract] done in ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
  const json = JSON.stringify(result, null, 2);
  cacheWrite(merged.url, 'light', 'extract', json);
  process.stdout.write(json);
}

/**
 * Run BFS crawl mode — streams JSONL results to stdout.
 * @param {Object} merged - Merged config+CLI args
 */
async function runCrawl(merged) {
  // Security: validate seed URL before crawling — prevents SSRF via --crawl
  if (!(await validateUrl(merged.url))) {
    throw new Error(`Crawl seed URL blocked by SSRF protection — ${redactUrl(merged.url)}`);
  }
  const { crawl, normalizeCrawlParams } = await import('./crawl.mjs');
  const { createCheckpointPath, hasCheckpoint } = await import('./checkpoint.mjs');
  const { depth, maxPages, delay } = normalizeCrawlParams(
    { depth: merged['crawl-depth'], maxPages: merged['crawl-max-pages'], delay: merged.delay },
    { maxPagesCap: 200 },
  );

  // Checkpoint options
  const checkpoint = !!merged.checkpoint;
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

  try {
    for await (const result of crawl(merged.url, {
      maxDepth: depth,
      maxPages,
      delay,
      checkRobots: merged['check-robots'],
      log,
      checkpoint,
      checkpointPath,
      checkpointInterval,
      // SEC-AUDIT: validate tier-hint path against traversal (MED-7)
      tierHintFile: merged['tier-hint'] ? validatePath(merged['tier-hint']) : null,
      throttle: parseInt(merged.throttle || '0', 10) || 0,
      maxConcurrent: Math.min(parseInt(merged['max-concurrent'] || '3', 10) || 3, 10),
    })) {
      const output = { ...result };
      // why: apply formatOutput when --format is explicitly set (not default)
      // Preserves raw `html` field for backward compat; adds `content` field with formatted output.
      if (merged.format && merged.format !== 'html') {
        output.content = formatOutput(result.html, result.url, merged.format, {
          selector: merged.selector,
          showMetadata: merged.metadata,
        });
      }
      process.stdout.write(JSON.stringify(output) + '\n');
    }
    // Cleanup: delete checkpoint file on successful completion
    if (checkpoint && checkpointPath && hasCheckpoint(checkpointPath)) {
      fs.unlinkSync(checkpointPath);
      log(`[crawl] checkpoint cleaned up: ${checkpointPath}`);
    }
  } catch (err) {
    logError(`[crawl] ${formatCliError(err)}`);
    process.exitCode = 1;
  }
}

// ─── CALL-TIME MOCK CHECK ────────────────────────────────────────────────────
// Tests can replace _DISPATCH.runScrape / runBatch / etc. at call time
// (similar to engine.mjs TIER_FETCH pattern), then invoke main().
// Internal code uses _DISPATCH.X() so replacements are picked up immediately.
/** @type {{ runScrape: Function, runBatch: Function, runCrawl: Function, runExtract: Function, runServer: Function, runSitemap: Function }} */
const _DISPATCH = { runScrape, runBatch, runCrawl, runExtract, runServer, runSitemap };
export { _DISPATCH };

// ─── MAIN DISPATCH ────────────────────────────────────────────────────────────

/**
 * Parse CLI args, merge with config, and dispatch to the appropriate mode handler.
 * Thin dispatcher — each mode handler owns its own logic.
 */
async function main() {
  process.on('unhandledRejection', (err) => {
    console.error('[fatal] unhandled rejection:', err);
    process.exitCode = 1;
  });
  process.on('uncaughtException', (err) => {
    console.error('[fatal] uncaught exception:', err);
    process.exitCode = 1;
  });

  const args = process.argv.slice(2);

  // why: --help/-h with or without subcommand
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    // "pagehaul scrape --help" → subcommand-specific help
    const sub = args.find((a) => !a.startsWith('-'));
    if (sub && !SUBCOMMANDS.has(sub)) {
      printHelp();
    } else if (sub) {
      printSubcommandHelp(sub);
    } else {
      printHelp();
    }
    process.exit(0);
  }

  if (args.includes('--version') || args.includes('-v')) {
    console.log(`pagehaul v${VERSION}`);
    process.exit(0);
  }

  // why: load config first, then overlay CLI args. CLI always wins.
  const config = loadConfig();
  const cli = parseArgs(args);

  // why: backward compat — deprecated modal flags map to subcommands with warnings
  let subcommand = cli.subcommand;
  if (!subcommand) {
    for (const [flag, mapping] of Object.entries(DEPRECATED_FLAGS)) {
      if (cli[flag]) {
        subcommand = mapping.subcommand;
        console.error(
          `DEPRECATED: --${flag} is deprecated. Use 'pagehaul ${mapping.subcommand} <url>' instead.`,
        );
        break;
      }
    }
  }
  // why: bare "pagehaul <url>" defaults to scrape — no deprecation warning
  if (!subcommand && cli.url) subcommand = 'scrape';

  // why: warn on unknown flags (e.g. --tiem instead of --tier) — silent typos break scraping
  if (cli._unknown?.length > 0) {
    const flags = cli._unknown.map((f) => `--${f}`).join(', ');
    console.error(`Unknown flags: ${flags}`);
    console.error('Run with --help to see valid options');
    process.exit(1);
  }
  // why: admin subcommands dispatch before scrape setup — they don't need browser, proxy, or URL validation
  const ADMIN_SUBCOMMANDS = new Set(['doctor', 'config', 'completion', 'init']);
  if (ADMIN_SUBCOMMANDS.has(subcommand)) {
    if (subcommand === 'doctor') {
      const { runDoctor } = await import('./doctor.mjs');
      await runDoctor();
    } else if (subcommand === 'config') {
      const fs = await import('node:fs');
      const pathMod = await import('node:path');
      const { loadConfig, DEFAULTS } = await import('./config.mjs');
      const { redactProxy } = await import('./proxy.mjs');
      const config = loadConfig();

      const findConfigFile = () => {
        const candidates = [
          pathMod.default.join(process.cwd(), 'scrape.config.json'),
          pathMod.default.join(process.env.HOME || '', '.scrape', 'config.json'),
        ];
        return candidates.find((c) => fs.default.existsSync(c));
      };

      if (cli.path) {
        const found = findConfigFile();
        if (found) {
          console.log(found);
        } else {
          console.error('No config file found (using defaults)');
        }
      } else if (cli.raw) {
        const found = findConfigFile();
        if (found) {
          console.error(
            'Warning: --raw output may contain sensitive values (proxy credentials, API keys)',
          );
          console.log(fs.default.readFileSync(found, 'utf8'));
        } else {
          console.error('No config file found (using defaults)');
        }
      } else {
        const found = findConfigFile();
        console.log(`Config file: ${found || '(none — using defaults)'}`);
        console.log('Resolved config:');
        for (const [key] of Object.entries(DEFAULTS)) {
          const val = config[key];
          let display;
          if (key === 'proxy' && val) {
            display = redactProxy(val);
          } else if (Array.isArray(val) && val.length === 0) {
            display = '(none)';
          } else if (val === null || val === undefined) {
            display = '(default)';
          } else {
            display = String(val);
          }
          console.log(`  ${key.padEnd(14)}${display}`);
        }
        console.log('\nSource: CLI flags > scrape.config.json > ~/.scrape/config.json > defaults');
      }
    } else if (subcommand === 'completion') {
      const shell = cli.url || args.find((a) => !a.startsWith('-') && a !== 'completion');
      if (!shell || !['bash', 'zsh', 'fish'].includes(shell)) {
        console.error('Usage: pagehaul completion <shell>');
        console.error('Supported shells: bash, zsh, fish');
        process.exit(1);
      }
      const { generateCompletions } = await import('./completions.mjs');
      const script = generateCompletions(shell);
      console.log(script);
      console.error(`# Install: pagehaul completion ${shell} >> appropriate-config-file`);
    } else if (subcommand === 'init') {
      const fs = await import('node:fs');
      const pathMod = await import('node:path');
      const { fileURLToPath } = await import('node:url');

      const targetPath = pathMod.default.join(process.cwd(), 'scrape.config.json');

      try {
        const examplePath = pathMod.default.join(
          pathMod.default.dirname(
            pathMod.default.dirname(pathMod.default.dirname(fileURLToPath(import.meta.url))),
          ),
          'scrape.config.json.example',
        );

        if (!fs.default.existsSync(examplePath)) {
          console.error(
            'Example config not found. See https://github.com/light-0x01/pagehaul#configuration',
          );
          process.exit(1);
        }

        const fd = fs.default.openSync(targetPath, 'wx');
        fs.default.writeSync(fd, fs.default.readFileSync(examplePath));
        fs.default.closeSync(fd);
      } catch (err) {
        if (err.code === 'EEXIST') {
          console.error('scrape.config.json already exists. Delete it first to reinitialize.');
          process.exit(1);
        }
        throw err;
      }

      console.log('Created scrape.config.json in current directory.\n');
      console.log('Key settings:');
      console.log('  tier        Which scraping engine to use (default: auto)');
      console.log('              auto = try HTTP first, escalate to browser if needed');
      console.log('              ultralight/light = HTTP only (fast, low RAM)');
      console.log('              balanced/heavy = Chromium (handles JS sites, more RAM)\n');
      console.log('  format      Output format (default: markdown)');
      console.log('              markdown = LLM-friendly text');
      console.log('              json = structured data with metadata');
      console.log('              html = raw cleaned HTML\n');
      console.log('  browser     Which browser for balanced/heavy tiers (default: auto)');
      console.log('              auto = find installed browser automatically\n');
      console.log('  proxy       Proxy URL for requests (default: none)');
      console.log('              Format: http://host:port or socks5://host:port\n');
      console.log(
        "Edit scrape.config.json to customize. Most users don't need to — defaults work.",
      );
      console.log('Docs: https://github.com/light-0x01/pagehaul#configuration');
    }
    process.exit(0);
  }

  const merged = { ...config, ...cli, subcommand };

  // why: validate format/tier BEFORE URL — avoids misleading "Provide a valid URL" error
  // when the actual problem is a bad --format or --tier value.
  if (merged.format && !VALID_FORMATS.includes(merged.format)) {
    console.error(`Invalid format '${merged.format}'. Valid options: ${VALID_FORMATS.join(', ')}`);
    process.exit(1);
  }
  if (merged.tier && !VALID_TIERS.includes(merged.tier)) {
    console.error(`Invalid tier '${merged.tier}'. Valid options: ${VALID_TIERS.join(', ')}`);
    process.exit(1);
  }

  // why: --session-clear deletes session data then exits — no scraping
  if (merged['session-clear']) {
    const { clearSession } = await import('./session.mjs');
    clearSession(merged['session-clear']);
    log(`[session] cleared: ${merged['session-clear']}`);
    process.exit(0);
  }

  setVerbosity({ quiet: merged.quiet, verbose: merged.verbose });

  // why: --browser flag sets PAGEHAUL_BROWSER env var BEFORE detection runs.
  // Detection caches results, so we reset cache here to pick up the CLI override.
  if (merged.browser && merged.browser !== 'auto') {
    process.env.PAGEHAUL_BROWSER = merged.browser;
  }

  // why: show browser info at startup — verbose shows full details, quiet only warns on missing
  // Imported lazily to avoid circular dependency (fetch.mjs → detect.mjs → no deps on scrape.mjs)
  const { printBrowserInfo, _resetDetectionCache } = await import('./detect.mjs');
  _resetDetectionCache();
  const httpOnly = merged.tier === 'ultralight' || merged.tier === 'light';
  if (!httpOnly || merged.verbose) {
    printBrowserInfo({ quiet: merged.quiet });
  }

  // why: PROFILE env var (set by installer) determines tier cap.
  // 'lite' = only HTTP tiers (0-1), 'full' or unset = all tiers (0-3).
  const tierCap = merged.tierCap || (process.env.PROFILE === 'lite' ? 'light' : null);
  const maxTierIdx = tierCap ? TIER_ORDER.indexOf(tierCap) : 3;

  // why: --proxy-list creates a rotator; each URL gets the next proxy
  const proxyStrategy = merged['proxy-strategy'] || 'round-robin';
  // SEC-AUDIT: validate proxy-list path against traversal (MED-7)
  const proxyListPath = merged['proxy-list'] ? validatePath(merged['proxy-list']) : null;
  const proxyData = proxyListPath ? loadProxyList(proxyListPath) : null;
  const rotator = proxyData
    ? createRotator(proxyData.urls, { strategy: proxyStrategy, weights: proxyData.weights })
    : null;
  if (rotator) log(`[proxy] loaded ${rotator.count} proxies (${rotator.strategy} strategy)`);

  // why: env var proxy as fallback — CLI --proxy takes precedence over env vars
  const envProxy = merged.url?.startsWith('http')
    ? getEnvProxy(new URL(merged.url).hostname)
    : null;
  if (envProxy) log(`[proxy] using env var: ${redactProxy(envProxy)}`);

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
    if (idx > 0) {
      const name = h.slice(0, idx).trim();
      const value = h.slice(idx + 1).trim();
      validateHeader(name, value);
      cliHeaders[name] = value;
    }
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

  // why: subcommand-based dispatch — old modal flags mapped earlier via DEPRECATED_FLAGS
  switch (subcommand) {
    case 'serve':
      return _DISPATCH.runServer(merged);

    case 'map':
      // why: runSitemap reads merged.sitemap — set it so handler falls back to merged.url
      merged.sitemap = true;
      return _DISPATCH.runSitemap(merged);

    case 'crawl':
      return _DISPATCH.runCrawl(merged);

    case 'extract':
      return _DISPATCH.runExtract(merged);

    case 'scrape':
    default: {
      // why: --batch stays as a flag within scrape subcommand
      const batchFile = merged.batch && merged.batch !== true ? merged.batch : null;
      if (batchFile) {
        await _DISPATCH.runBatch(batchFile, {
          tier: merged.tier || 'auto',
          format: merged.format || 'markdown',
          noCache: merged['no-cache'] || merged.noCache,
          noRateLimit: merged['no-rate-limit'] || merged.noRateLimit,
          timeout: merged.timeout,
          waitUntil: merged['wait-until'] || merged.waitUntil,
          proxy: merged.proxy || envProxy,
          concurrency: merged.concurrency,
          maxTierIdx,
          selector: merged.selector,
          showMetadata: merged.metadata,
          customHeaders: hasCustomHeaders ? customHeaders : undefined,
          screenshot,
          noRotateUA,
          rotator,
          checkRobots: merged['check-robots'],
          session: merged.session,
          blockWebrtc: merged['block-webrtc'],
          canvasNoise: merged['canvas-noise'],
          googleSearch: merged['google-search'],
          solveCf: merged['solve-cf'],
        });
        process.exit(0);
      }

      const result = await _DISPATCH.runScrape(
        merged.url,
        merged.tier || 'auto',
        merged.format || 'markdown',
        {
          out: merged.out,
          noCache: merged['no-cache'] || merged.noCache,
          noRateLimit: merged['no-rate-limit'] || merged.noRateLimit,
          timeout: merged.timeout,
          waitUntil: merged['wait-until'] || merged.waitUntil,
          proxy: merged.proxy || (rotator ? rotator.next() : undefined) || envProxy,
          maxTierIdx,
          selector: merged.selector,
          showMetadata: merged.metadata,
          customHeaders: hasCustomHeaders ? customHeaders : undefined,
          screenshot,
          noRotateUA,
          checkRobots: merged['check-robots'],
          session: merged.session,
          blockWebrtc: merged['block-webrtc'],
          canvasNoise: merged['canvas-noise'],
          googleSearch: merged['google-search'],
          solveCf: merged['solve-cf'],
        },
      );
      process.stdout.write(result);
    }
  }
}

export { runScrape, runBatch, runCrawl, runExtract, main };
