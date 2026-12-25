#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul — 4-Tier Intelligent Scraper for AI Agents
 *
 * TIER SYSTEM:
 *   --tier=ultralight → impit (HTTP, ~70-120MB RAM)
 *   --tier=light      → Node fetch() (instant, ~10MB RAM, for static HTML)
 *   --tier=balanced   → Chromium, memory-optimized (~200-350MB RAM)
 *   --tier=heavy      → Chromium, full features (~300-450MB RAM)
 *   --tier=auto       → Auto-detect (default) — tries each, escalates on failure
 *
 * Request identity:
 *   --rotate-ua       Rotate per-request UA (32 real browser UAs; default: honest pagehaul UA)
 *   --no-rotate-ua    Accepted alias — rotation is already off by default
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
 *   node scrape.mjs --batch=urls.txt --tier=balanced --format=json
 *   node scrape.mjs <url> --proxy-list=proxies.txt --header "X-Api-Key: abc"
 */
// CLI entry point. Dispatch lives here — mode handlers in cli-handlers.mjs.
// Re-exports for backward compat: parseArgs, setVerbosity, TIER_ORDER.

import dns from 'node:dns';
// IPv4-first DNS: undici (native fetch) breaks on dual-stack hosts without IPv6.
dns.setDefaultResultOrder('ipv4first');

import { fileURLToPath } from 'node:url';
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { logError, formatCliError } from './lib/cli-utils.mjs';
import { PagehaulError, INVALID_CONFIG } from './lib/errors.mjs';
import { closeWarmPool, closeBrowserPool } from './lib/browser-pool.mjs';
import { triggerShutdown } from './lib/browser.mjs';

// Re-exports for backward compat (library consumers and tests)
export { parseArgs } from './lib/args.mjs';
export { setVerbosity } from './lib/cli-utils.mjs';
export { TIER_ORDER } from './lib/constants.mjs';

// ─── CLI DISPATCH ─────────────────────────────────────────────────────────────
// why: cold-start critical on $5 VPS — heavy command handlers lazy-loaded on
// first call, not on module import (scrape.mjs is also imported as a library
// by lib/index.mjs — top-level heavy imports would kill startup time).
/**
 * Parse CLI args, merge with config, and dispatch to the appropriate mode handler.
 * Thin dispatcher — each mode handler owns its own logic.
 */
async function main() {
  // lazy imports — only when running as CLI entry point, not library import
  const { validatePath, validateHeader, redactUrlsInText } = await import('./lib/ssrf.mjs');
  const { TIER_ORDER, VALID_TIERS, VALID_FORMATS } = await import('./lib/constants.mjs');
  const { loadConfig } = await import('./lib/config.mjs');
  const { loadProxyList, createRotator, redactProxy, getEnvProxy } =
    await import('./lib/proxy.mjs');
  const { parseArgs, printHelp, printSubcommandHelp, SUBCOMMANDS } = await import('./lib/args.mjs');
  const { VERSION } = await import('./lib/version.mjs');
  const { log, setVerbosity, formatCliError } = await import('./lib/cli-utils.mjs');
  const { createLogger } = await import('./lib/logger.mjs');
  const { handleDoctor, handleConfig, handleCompletion, handleInit, handleBrowserInstall } =
    await import('./lib/admin-commands.mjs');
  const { _DISPATCH, buildScrapeOpts } = await import('./lib/cli-handlers.mjs');
  const { TraceContext, createTelemetryLogger, recordScrapeMetrics } =
    await import('./lib/observability.mjs');

  process.on('unhandledRejection', async (err) => {
    // why formatCliError and not `err`: passing the Error OBJECT makes
    // console.error print "Error: <message>", and a transport error's message
    // embeds the request URL, query string and userinfo included. The
    // source-scan pin missed both lines because it matches `, ident.message)`
    // and neither passed `.message`. formatCliError's own docblock lists
    // "scrape.mjs fatal" as one of its 4 call sites — now true (FL-26).
    console.error('[fatal] unhandled rejection:', formatCliError(err));
    // ponytail: crash-fast — orphaned Chromium holds event loop, exitCode alone hangs
    try {
      const { closeWarmPool } = await import('./lib/browser.mjs');
      await closeWarmPool();
    } catch {
      /* best-effort cleanup */
    }
    process.exit(1);
  });
  process.on('uncaughtException', async (err) => {
    console.error('[fatal] uncaught exception:', formatCliError(err));
    // ponytail: crash-fast — orphaned Chromium holds event loop, exitCode alone hangs
    try {
      const { closeWarmPool } = await import('./lib/browser.mjs');
      await closeWarmPool();
    } catch {
      /* best-effort cleanup */
    }
    process.exit(1);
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

  // why: parseArgs must run before the admin dispatch — the dispatch keys off
  // cli.subcommand. loadConfig must NOT: it is a scrape-path dependency, and
  // loading it here made a malformed config fatal ahead of the admin dispatch,
  // killing `doctor` (which reports a bad config as one ❌ row) and `init`
  // (which tells the operator the file already exists). Moved to just above
  // the merge below — nothing in between reads `config`.
  const cli = parseArgs(args);

  // why: bare "pagehaul <url>" defaults to scrape — no deprecation warning
  let subcommand = cli.subcommand;

  // why: a non-URL bare token that isn't a subcommand is a typo'd subcommand, not a URL —
  // "pagehaul scrapt" should say so instead of failing with DNS_LOOKUP_FAILED. Must run
  // BEFORE the bare-URL defaulting below, which would otherwise set subcommand='scrape'
  // for any bare token and make this guard unreachable.
  if (
    !subcommand &&
    args[0] &&
    !args[0].startsWith('-') &&
    !args[0].includes('://') &&
    !args[0].includes('.') &&
    !args[0].includes(':')
  ) {
    console.error(`Unknown subcommand '${args[0]}'. Run 'pagehaul --help' for valid options.`);
    process.exit(2);
  }

  if (!subcommand && cli.url) subcommand = 'scrape';

  // why: warn on unknown flags (e.g. --tiem instead of --tier) — silent typos break scraping
  if (cli._unknown?.length > 0) {
    const flags = cli._unknown.map((f) => `--${f}`).join(', ');
    console.error(`Unknown flags: ${flags}`);
    console.error('Run with --help to see valid options');
    process.exit(1);
  }
  // why: admin subcommands dispatch before scrape setup — they don't need browser, proxy, or URL validation
  const ADMIN_SUBCOMMANDS = new Set([
    'doctor',
    'config',
    'completion',
    'init',
    'session-sweep',
    'session-list',
    'browser-install',
    'diagnose',
  ]);
  if (ADMIN_SUBCOMMANDS.has(subcommand)) {
    const handlers = {
      doctor: handleDoctor,
      config: handleConfig,
      completion: handleCompletion,
      init: handleInit,
      'browser-install': handleBrowserInstall,
      diagnose: async (cli) => {
        setVerbosity({ quiet: cli.quiet });
        const { diagnoseUrl, formatDiagnosis } = await import('./lib/diagnose.mjs');
        const { redactUrlsInText } = await import('./lib/ssrf.mjs');
        if (!cli.url) {
          console.error(
            'pagehaul diagnose requires a target address. Usage: pagehaul diagnose <address>',
          );
          process.exit(2);
        }
        const diagnosis = await diagnoseUrl(cli.url, {
          tier: cli.tier,
          proxy: cli.proxy,
          timeout: cli.timeout,
          format: cli.format,
        });
        // Redact URL in output
        diagnosis.url = redactUrlsInText(diagnosis.url);
        console.log(formatDiagnosis(diagnosis, cli.format));
      },
      'session-sweep': async (cli) => {
        setVerbosity({ quiet: cli.quiet });
        const { sweepSessions } = await import('./lib/session.mjs');
        const r = sweepSessions({ log, dryRun: !!cli['dry-run'] });
        if (cli['dry-run']) {
          for (const name of r.candidates) log(`  ${name}`);
        } else {
          log(`[session] swept: ${r.swept} | kept: ${r.kept} | errors: ${r.errors}`);
        }
      },
      'session-list': async (cli) => {
        const { listSessions } = await import('./lib/session.mjs');
        const sessions = listSessions({ all: !!cli.all });
        if (sessions.length === 0) {
          log('[session] no sessions found');
          return;
        }
        log('NAME\t\tAGE\tSIZE\tSTATUS');
        for (const s of sessions) {
          log(`${s.name.padEnd(20)}\t${s.age}\t${s.size}\t${s.active ? 'active' : ''}`);
        }
      },
    };
    await handlers[subcommand](cli, args);
    process.exit(0);
  }

  // why: load config first, then overlay CLI args. CLI always wins. This is
  // the first read of `config` — nothing between parseArgs and here touches it.
  const config = loadConfig();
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
  // why: runExtract always emits JSON — a typed non-JSON --format would pass the check
  // above and then be silently ignored, so reject it instead of pretending to honor it.
  if (subcommand === 'extract' && cli.format && cli.format !== 'json') {
    console.error(`pagehaul extract always outputs JSON — drop --format=${cli.format}`);
    process.exit(1);
  }

  // why: --session-clear deletes session data then exits — no scraping
  if (merged['session-clear']) {
    const { clearSession } = await import('./lib/session.mjs');
    try {
      clearSession(merged['session-clear']);
      log(`[session] cleared: ${merged['session-clear']}`);
    } catch (err) {
      console.error(`[session] clear failed: ${redactUrlsInText(err.message)}`);
      process.exit(1);
    }
    process.exit(0);
  }

  setVerbosity({ quiet: merged.quiet, verbose: merged.verbose });

  // Observability: W3C trace context + per-scrape metrics for the CLI entry point.
  // scrape.mjs previously emitted nothing to observability; this closes the gap so
  // the CLI is covered by the observability gate alongside HTTP and MCP.
  const obsLog =
    process.env.PAGEHAUL_LOG_FORMAT === 'jsonl'
      ? createTelemetryLogger({ module: 'scrape', output: 'stderr' })
      : createLogger({ module: 'scrape', output: 'stderr' });
  const traceId = TraceContext.generateTraceId();
  const spanId = TraceContext.generateSpanId();

  // why: --browser flag sets PAGEHAUL_BROWSER env var BEFORE detection runs.
  // Detection caches results, so we reset cache here to pick up the CLI override.
  if (merged.browser && merged.browser !== 'auto') {
    process.env.PAGEHAUL_BROWSER = merged.browser;
  }

  // why: show browser info at startup — verbose shows full details, quiet only warns on missing
  // Imported lazily to avoid circular dependency (fetch.mjs → detect.mjs → no deps on scrape.mjs)
  const { printBrowserInfo, _resetDetectionCache } = await import('./lib/detect.mjs');
  _resetDetectionCache();
  const httpOnly = merged.tier === 'ultralight' || merged.tier === 'light';
  if (!httpOnly || merged.verbose) {
    printBrowserInfo({ quiet: merged.quiet, verbose: merged.verbose });
  }

  // why: PROFILE env var (set by installer) determines tier cap.
  // 'lite' = only HTTP tiers (0-1), 'full' or unset = all tiers (0-3).
  const tierCap = merged.tierCap || (process.env.PROFILE === 'lite' ? 'light' : null);
  const maxTierIdx = tierCap ? TIER_ORDER.indexOf(tierCap) : 3;
  // why name the knob: `maxTierIdx` is a bare index — from the outside it is impossible to
  // tell whether PROFILE, --tierCap, or a config file set the cap, so the user cannot act on
  // the error. Precedence above puts merged.tierCap first, so mirror that order here rather
  // than assuming PROFILE.
  const tierCapSource = merged.tierCap ? 'tierCap' : 'PROFILE=lite';
  // why warn ONLY for auto: an explicit `--tier=balanced` over the cap already throws
  // TIER_EXCEEDED in cli-handlers (loud, exit non-zero). `auto` is the path the throw cannot
  // catch — and the error message itself tells users to "use --tier=auto", so auto is the
  // DOCUMENTED way to run under the cap. Without this line, auto is a silent capability
  // downgrade: a benchmark or support repro returns light-tier results for reasons nothing
  // in the output explains. One line, on stderr, so stdout stays clean for JSON/Markdown.
  if (tierCap && (!merged.tier || merged.tier === 'auto')) {
    log(
      `[config] ${tierCapSource} caps tiers at '${tierCap}' — --tier=auto will not reach ` +
        `${TIER_ORDER.slice(maxTierIdx + 1).join('/') || 'higher tiers'}`,
    );
  }

  // why: --proxy-list creates a rotator; each URL gets the next proxy
  const proxyStrategy = merged['proxy-strategy'] || 'round-robin';
  // SEC-AUDIT: validate proxy-list path against traversal (MED-7)
  const proxyListPath = merged['proxy-list'] ? validatePath(merged['proxy-list']) : null;
  const proxyData = proxyListPath ? loadProxyList(proxyListPath) : null;
  const rotator = proxyData
    ? createRotator(proxyData.urls, { strategy: proxyStrategy, weights: proxyData.weights })
    : null;
  if (rotator) log(`[proxy] loaded ${rotator.count} proxies (${rotator.strategy} strategy)`);

  // why: env var proxy as fallback — CLI --proxy takes precedence over env vars.
  // ponytail: startsWith('http') matched bare hostnames like 'httpbin.org/html', so
  // new URL() threw Invalid URL. Use the same scheme regex as scrapeUrl (PR4 fix).
  const envProxy = /^[a-z][a-z0-9+.-]*:\/\//i.test(merged.url ?? '')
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
  // why: validate config headers for CRLF injection — CLI headers already validated above
  for (const [k, v] of Object.entries(customHeaders)) {
    if (Object.hasOwn(cliHeaders, k)) continue; // already validated
    validateHeader(k, v);
  }
  const hasCustomHeaders = Object.keys(customHeaders).length > 0;

  // why: --screenshot can be bare flag (true) or --screenshot=<dir>
  const screenshot =
    merged.screenshot === true
      ? true
      : typeof merged.screenshot === 'string'
        ? merged.screenshot
        : undefined;
  // why: tri-state — undefined keeps each tier's default (HTTP: honest UA, browser: real
  // browser UA), true forces rotation, false forces the fixed UA. --no-rotate-ua wins if both.
  const rotateUA = merged['no-rotate-ua'] ? false : merged['rotate-ua'] ? true : undefined;

  // ponytail: fail-fast — subcommands requiring URL get a clear error instead of silent empty output.
  const URL_REQUIRED = new Set(['scrape', 'crawl', 'extract', 'map', 'watch']);
  if (URL_REQUIRED.has(subcommand) && !merged.url && !merged.batch) {
    console.error(
      `'pagehaul ${subcommand}' requires a target address. Usage: pagehaul ${subcommand} <address>`,
    );
    process.exit(2);
  }

  // why: subcommand-based dispatch — the old modal flags were removed, so there is nothing to map
  switch (subcommand) {
    case 'serve':
      return _DISPATCH.runServer(merged);

    case 'watch': {
      const { watchLoop, WATCH_INTERVAL_DEFAULT } = await import('./lib/watch.mjs');
      const rawInterval = merged.interval ? Number(merged.interval) : undefined;
      const interval =
        Number.isFinite(rawInterval) && rawInterval >= 1000 ? rawInterval : WATCH_INTERVAL_DEFAULT;
      await watchLoop(merged.url, {
        interval,
        format: merged.format || 'markdown',
        selector: merged.selector,
        tier: merged.tier,
        proxy: merged.proxy,
        timeout: merged.timeout,
      });
      await closeWarmPool();
      break;
    }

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
      // backstop: a valueless --batch must not fall through to a single scrape and
      // DNS-resolve a filename. The parser fix covers every path flag; this codes
      // whatever shape survives it.
      if (merged.batch === true) {
        throw new PagehaulError(INVALID_CONFIG, '--batch needs a filename: use --batch=<file>');
      }
      const batchFile = merged.batch && merged.batch !== true ? merged.batch : null;
      if (batchFile) {
        // why: the old warning here claimed --out "overwrites the file for each URL".
        // Nothing was overwritten — `out` was never destructured in runBatch, so NO
        // file was written at all. It warned about a bug it did not cause, while the
        // actual bug (silent data loss) went unmentioned. Now that --out works, the
        // warning is gone; a non-directory target is rejected in runBatch instead.
        await _DISPATCH.runBatch(batchFile, {
          ...buildScrapeOpts(merged, {
            maxTierIdx,
            tierCapSource,
            hasCustomHeaders,
            customHeaders,
            screenshot,
            rotateUA,
          }),
          proxy: merged.proxy || envProxy,
          concurrency: merged.concurrency,
          // why: `out` is threaded HERE, not via buildScrapeOpts — same as the
          // single-scrape call at :373. buildScrapeOpts deliberately omits it, so the
          // batch path was receiving an options object with no `out` key at all and
          // destructuring it yielded undefined. Adding it to buildScrapeOpts instead
          // would have started passing it to runCrawl/runExtract too, which are
          // different functions with different --out semantics.
          out: merged.out,
          rotator,
        });
        process.exit(0);
      }

      const startTime = Date.now();
      let outcome = 'ok';
      let errorTaxonomy;
      try {
        const result = await _DISPATCH.runScrape(
          merged.url,
          merged.tier || 'auto',
          merged.format || 'markdown',
          {
            ...buildScrapeOpts(merged, {
              maxTierIdx,
              tierCapSource,
              hasCustomHeaders,
              customHeaders,
              screenshot,
              rotateUA,
            }),
            out: merged.out,
            proxy: merged.proxy || (rotator ? rotator.next() : undefined) || envProxy,
          },
        );
        process.stdout.write(`${result}\n`);
        if (!cli.quiet)
          obsLog.info('scrape complete', {
            traceId,
            spanId,
            tier: merged.tier || 'auto',
            format: merged.format || 'markdown',
            latencyMs: Date.now() - startTime,
          });
        recordScrapeMetrics({
          tier: merged.tier || 'auto',
          latencyMs: Date.now() - startTime,
          outcome,
          traceId,
          spanId,
        });
      } catch (err) {
        outcome = 'error';
        errorTaxonomy = err?.code || 'unknown';
        if (!cli.quiet)
          obsLog.error('scrape failed', {
            traceId,
            spanId,
            error: formatCliError(err),
            errorTaxonomy,
            latencyMs: Date.now() - startTime,
          });
        recordScrapeMetrics({
          tier: merged.tier || 'auto',
          latencyMs: Date.now() - startTime,
          outcome,
          errorTaxonomy,
          traceId,
          spanId,
        });
        throw err;
      } finally {
        // why: close warm-pool browser — single scrape is done, no reuse needed.
        // Without this, the live Playwright connection keeps Node's event loop alive,
        // causing the process to hang indefinitely after scrape completes.
        await closeWarmPool();
      }
    }
  }
}

export { main };

// ─── ENTRY POINT ──────────────────────────────────────────────────────────────

// why: guard prevents main() from running when imported by tests
// ponytail: realpathSync handles npm bin symlinks — argv[1] may differ from import.meta.url
const _selfPath = fileURLToPath(import.meta.url);
const _isMain =
  process.argv[1] &&
  (process.argv[1] === _selfPath ||
    (() => {
      try {
        return fs.realpathSync(process.argv[1]) === _selfPath;
      } catch {
        return false;
      }
    })());
if (_isMain) {
  // why: triggerShutdown aborts in-flight requests + closes tracked browsers.
  // Falls through to process.exit after a timeout so finally blocks have time to run.
  let _shuttingDown = false;
  const shutdown = async (sig) => {
    if (_shuttingDown) return; // avoid double-trigger from SIGINT+SIGTERM
    _shuttingDown = true;
    logError(`\n[pagehaul] ${sig} received, shutting down...`);

    // Save checkpoint for active crawl before shutdown (pause/resume support)
    try {
      const { saveActiveCheckpoint } = await import('./lib/crawl.mjs');
      if (saveActiveCheckpoint()) {
        logError('[pagehaul] checkpoint saved — resume with --checkpoint');
      }
    } catch {
      /* crawl not imported — no active crawl to checkpoint */
    }
    // why: close both pools first (idempotent), then fall through to triggerShutdown
    await closeBrowserPool();
    await closeWarmPool();
    triggerShutdown(logError);
    // why: 10s force-exit — if finally blocks don't complete in time,
    // we don't want orphan processes either. pkill is the safety net.
    setTimeout(() => {
      logError('[pagehaul] forced exit — running pkill safety net');
      try {
        execFileSync(
          'pkill',
          ['-f', 'chromium.*--headless', '-u', String(process.getuid?.() ?? 0)],
          { timeout: 2000, stdio: 'ignore' },
        );
      } catch {
        /* intentionally empty: cleanup error non-fatal */
      }
      process.exit(1);
    }, 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGHUP', () => shutdown('SIGHUP'));

  // why: stdout EPIPE (e.g. output piped to `head` that closed) must not crash
  // the CLI — exit 0 cleanly, matching mcp-stream.mjs handling.
  process.stdout.on('error', (err) => {
    if (err.code === 'EPIPE') process.exit(0);
  });

  main().catch((err) => {
    logError(`Fatal: ${formatCliError(err)}`);
    // H4: surface upstream HTTP status as distinct exit codes
    // 4xx → exit 2, 5xx → exit 3, other → exit 1
    const status = err?.meta?.status;
    if (status >= 400 && status < 500) process.exit(2);
    if (status >= 500) process.exit(3);
    process.exit(1);
  });
}
