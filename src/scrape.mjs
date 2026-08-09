#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul — 4-Tier Intelligent Scraper for AI Agents
 *
 * TIER SYSTEM:
 *   --tier=ultralight → impit (HTTP, ~30-50MB RAM)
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
// Thin CLI entry point. All command logic lives in cli-commands.mjs (lazy-loaded).
// Re-exports for backward compat: parseArgs, setVerbosity, TIER_ORDER.

import { fileURLToPath } from 'node:url';
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { logError, formatCliError } from './lib/cli-utils.mjs';
import { closeBrowserPool } from './lib/browser-pool.mjs';
import { triggerShutdown } from './lib/browser.mjs';

// Re-exports for backward compat (library consumers and tests)
export { parseArgs } from './lib/args.mjs';
export { setVerbosity } from './lib/cli-utils.mjs';
export { TIER_ORDER } from './lib/engine.mjs';

// ─── MAIN ─────────────────────────────────────────────────────────────────────

// why: cold-start critical on $5 VPS — lazy-import the heavy command handlers
// only when scrape.mjs is the main entry point, not when imported as a library.
// Tests replace cliCommands before calling main().
let _main = null;
async function getMain() {
  if (!_main) {
    const mod = await import('./lib/cli-commands.mjs');
    _main = mod.main;
  }
  return _main;
}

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
    // why: close browser pool first (idempotent), then fall through to triggerShutdown
    await closeBrowserPool();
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
      } catch {}
      process.exit(1);
    }, 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGHUP', () => shutdown('SIGHUP'));

  getMain()
    .then((main) => main())
    .catch((err) => {
      logError(`Fatal: ${formatCliError(err)}`);
      process.exit(1);
    });
}
