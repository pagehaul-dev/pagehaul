// SPDX-License-Identifier: MIT
// ─── CLI COMMAND DISPATCH ────────────────────────────────────────────────────
// Main CLI dispatcher and arg parsing. Mode handlers (runScrape, runBatch, etc.)
// live in cli-handlers.mjs — re-exported here for backward compatibility.
// Exports main() for use by scrape.mjs entry point.

import { validatePath, validateHeader } from './ssrf.mjs';
import { TIER_ORDER, VALID_TIERS, VALID_FORMATS } from './engine.mjs';
import { loadConfig } from './config.mjs';
import { loadProxyList, createRotator, redactProxy, getEnvProxy } from './proxy.mjs';
import {
  parseArgs,
  printHelp,
  printSubcommandHelp,
  SUBCOMMANDS,
  DEPRECATED_FLAGS,
} from './args.mjs';
import { VERSION } from './version.mjs';
import { log, logVerbose, setVerbosity } from './cli-utils.mjs';
import { handleDoctor, handleConfig, handleCompletion, handleInit } from './admin-commands.mjs';

// Re-export mode handlers for backward compatibility — callers that import
// runScrape / _DISPATCH / etc. from this module continue to work.
export {
  runScrape,
  runBatch,
  runCrawl,
  runExtract,
  runServer,
  runSitemap,
  buildScrapeOpts,
  _DISPATCH,
} from './cli-handlers.mjs';
import { _DISPATCH, buildScrapeOpts } from './cli-handlers.mjs';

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
  // ponytail: --block-webrtc is always enabled; flag is a no-op, warn once on use
  if (cli['block-webrtc']) {
    console.error('DEPRECATED: --block-webrtc is now always enabled. Flag can be removed.');
  }
  // why: admin subcommands dispatch before scrape setup — they don't need browser, proxy, or URL validation
  const ADMIN_SUBCOMMANDS = new Set([
    'doctor',
    'config',
    'completion',
    'init',
    'session-sweep',
    'session-list',
  ]);
  if (ADMIN_SUBCOMMANDS.has(subcommand)) {
    const handlers = {
      doctor: handleDoctor,
      config: handleConfig,
      completion: handleCompletion,
      init: handleInit,
      'session-sweep': async (cli) => {
        setVerbosity({ quiet: cli.quiet });
        const { sweepSessions } = await import('./session.mjs');
        const r = sweepSessions({ log, dryRun: !!cli['dry-run'] });
        if (cli['dry-run']) {
          for (const name of r.candidates) log(`  ${name}`);
        } else {
          log(`[session] swept: ${r.swept} | kept: ${r.kept} | errors: ${r.errors}`);
        }
      },
      'session-list': async (cli) => {
        const { listSessions } = await import('./session.mjs');
        const sessions = listSessions({ all: !!cli.all });
        if (sessions.length === 0) {
          log('[session] no sessions found');
          return;
        }
        log('NAME\tAGE\tSIZE\tSTATUS');
        for (const s of sessions) {
          log(`${s.name}\t${s.age}\t${s.size}\t${s.active ? 'active' : ''}`);
        }
      },
    };
    await handlers[subcommand](cli, args);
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
    try {
      clearSession(merged['session-clear']);
      log(`[session] cleared: ${merged['session-clear']}`);
    } catch (err) {
      console.error(`[session] clear failed: ${err.message}`);
      process.exit(1);
    }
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
          ...buildScrapeOpts(merged, {
            maxTierIdx,
            hasCustomHeaders,
            customHeaders,
            screenshot,
            noRotateUA,
          }),
          proxy: merged.proxy || envProxy,
          concurrency: merged.concurrency,
          rotator,
        });
        process.exit(0);
      }

      const result = await _DISPATCH.runScrape(
        merged.url,
        merged.tier || 'auto',
        merged.format || 'markdown',
        {
          ...buildScrapeOpts(merged, {
            maxTierIdx,
            hasCustomHeaders,
            customHeaders,
            screenshot,
            noRotateUA,
          }),
          out: merged.out,
          proxy: merged.proxy || (rotator ? rotator.next() : undefined) || envProxy,
        },
      );
      process.stdout.write(result);
    }
  }
}

export { main };
