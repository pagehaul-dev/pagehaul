// SPDX-License-Identifier: MIT
import { VERSION } from './version.mjs';

// why: ANSI color helper — respects NO_COLOR standard and TTY detection
const color =
  !process.env.NO_COLOR && process.stdout.isTTY
    ? {
        bold: (s) => `\x1b[1m${s}\x1b[0m`,
        dim: (s) => `\x1b[2m${s}\x1b[0m`,
        cyan: (s) => `\x1b[36m${s}\x1b[0m`,
      }
    : {
        bold: (s) => s,
        dim: (s) => s,
        cyan: (s) => s,
      };

/**
 * Parse CLI arguments into a structured options object.
 * First positional arg may be a subcommand (scrape|crawl|extract|map|serve).
 * All --key=value pairs are parsed. Boolean flags (no =value) become true.
 * @param {string[]} args - process.argv.slice(2)
 * @returns {Object} Parsed options with subcommand, url, tier, format, timeout, etc.
 */

// why: recognized subcommands — first positional arg checked against this set
const SUBCOMMANDS = new Set([
  'scrape',
  'crawl',
  'extract',
  'map',
  'serve',
  'doctor',
  'config',
  'completion',
  'init',
  'session-sweep',
  'session-list',
  'browser-install',
  'watch',
]);

// why: backward compat — old modal flags mapped to subcommands with deprecation warnings
const DEPRECATED_FLAGS = {
  crawl: { subcommand: 'crawl', flag: '--crawl' },
  extract: { subcommand: 'extract', flag: '--extract' },
  sitemap: { subcommand: 'map', flag: '--sitemap' },
};

// why: every valid --flag the CLI accepts — unknown flags silently fail (e.g. typo --tiem=ultralight)
const KNOWN_FLAGS = new Set([
  'all',
  'tier',
  'format',
  'browser',
  'out',
  'timeout',
  'quiet',
  'verbose',
  'version',
  'batch',
  'concurrency',
  'proxy',
  'proxy-list',
  'proxy-strategy',
  'header',
  'selector',
  'extract',
  'metadata',
  'screenshot',
  'wait-until',
  'no-cache',
  'no-rate-limit',
  'check-robots',
  'sitemap',
  'tierCap',
  'llm-extract',
  'llm-model',
  'llm-fallback',
  'crawl',
  'crawl-depth',
  'crawl-max-pages',
  'checkpoint',
  'checkpoint-path',
  'checkpoint-interval',
  'checkpoint-cleanup',
  'session',
  'session-clear',
  'block-webrtc',
  'canvas-noise',
  'google-search',
  'solve-cf',
  'capture-xhr',
  'tier-hint',
  'throttle',
  'crawl-delay',
  'max-concurrent',
  'host',
  'port',
  'delay',
  'dry-run',
  'raw',
  'path',
  'interval',
  'cdp-endpoint',
  'cdp-ca-file',
  'preset',
  'impersonate',
  'online',
  'probe',
]);

function parseArgs(args) {
  // ponytail: normalize space-separated flags — `--tier balanced` → `--tier=balanced`
  // Matches standard CLI convention (curl, wget, etc.). Guard: skip when next token
  // starts with -- (another flag), is a URL, is a subcommand, or looks like a URL.
  const _normalized = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (
      arg.startsWith('--') &&
      !arg.includes('=') &&
      arg !== '--no-rotate-ua' &&
      i + 1 < args.length &&
      !args[i + 1].startsWith('--') &&
      !SUBCOMMANDS.has(args[i + 1]) &&
      !/^https?:\/\//.test(args[i + 1])
    ) {
      _normalized.push(`${arg}=${args[i + 1]}`);
      i++; // skip value — consumed as part of --flag=value
    } else {
      _normalized.push(arg);
    }
  }
  args = _normalized;

  // why: detect subcommand as first positional arg — "pagehaul scrape <url>" style
  let subcommand = null;
  let startIdx = 0;
  if (args.length > 0 && SUBCOMMANDS.has(args[0])) {
    subcommand = args[0];
    startIdx = 1;
  }

  // why `let`, not `const`: a URL may sit AFTER a flag (`--tier=light https://x`), in
  // which case it is not at args[startIdx] and is picked up by the loop below instead.
  let url = startIdx < args.length && !args[startIdx].startsWith('--') ? args[startIdx] : null;
  const remaining = url ? args.slice(startIdx + 1) : args.slice(startIdx);
  const out = {};
  const headers = [];
  const unknown = [];
  for (const arg of remaining) {
    // why: only `--`-prefixed tokens are flags. A bare positional is the URL, and this
    // loop used to `slice(2)` it into a phantom flag: `pagehaul --tier=light https://x`
    // became the unknown flag `tps://x`, so the URL was not just misspelled — it was
    // DESTROYED, and the CLI exited 1 on a perfectly valid command. This is not specific
    // to the deprecated --crawl/--extract/--sitemap forms; ANY flag before the URL did it.
    if (!arg.startsWith('--')) {
      if (!url) url = arg;
      // A second positional is genuinely ambiguous input. Report it rather than dropping
      // it silently — quietly ignoring an argument is the same failure class as the bug
      // this branch fixes.
      else unknown.push(arg);
      continue;
    }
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
      const name = arg.slice(2);
      out[name] = true;
      if (!KNOWN_FLAGS.has(name)) unknown.push(name);
    } else {
      const name = arg.slice(2, eqIdx);
      out[name] = arg.slice(eqIdx + 1);
      if (!KNOWN_FLAGS.has(name)) unknown.push(name);
    }
  }
  if (headers.length > 0) out.headers = headers;
  // L1: --crawl-delay is an alias for --throttle (backward compat with test harness)
  if (out['crawl-delay'] && !out.throttle) {
    out.throttle = out['crawl-delay'];
    delete out['crawl-delay'];
  }
  if (unknown.length > 0) out._unknown = unknown;
  return { subcommand, url, ...out };
}

function printSubcommandHelp(subcommand) {
  const fetchSection = `${color.bold('Fetch:')}
  ${color.cyan('--tier=<tier>')}       ultralight|light|balanced|heavy|auto ${color.dim('(default: auto)')}
  ${color.cyan('--timeout=<ms>')}      Request timeout ${color.dim('(min: 100, default: 15000)')}
  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
  ${color.cyan('--browser=<name>')}    auto|chromium|chrome|firefox|edge ${color.dim('(default: auto)')}`;
  const stealthSection = `${color.bold('Stealth:')}
  ${color.cyan('--solve-cf')}          Solve Cloudflare Turnstile challenges
  ${color.cyan('--block-webrtc')}      ${color.dim('(deprecated, always on)')}
  ${color.cyan('--canvas-noise')}      Inject canvas fingerprint noise
  ${color.cyan('--google-search')}     Spoof Google referer header
  ${color.cyan('--capture-xhr')}      Capture XHR/fetch responses (SPA scraping)
  ${color.cyan('--no-rotate-ua')}      Disable per-request UA rotation
  ${color.cyan('--header="K: V"')}     Custom HTTP header (repeatable)`;
  const lines = {
    scrape: `pagehaul scrape <url> [options] — Scrape a single URL (default)

${fetchSection}
${color.bold('Output:')}
  ${color.cyan('--format=<fmt>')}      markdown|html|json|citation ${color.dim('(default: markdown)')}
  ${color.cyan('--out=<file>')}        Save output to file
  ${color.cyan('--selector=<css>')}    Scope extraction to CSS selector
  ${color.cyan('--screenshot[=dir]')}  Save full-page PNG (Chromium tiers)
${stealthSection}
${color.bold('Impersonation:')}
  ${color.cyan('--impersonate=<browser>')}  chrome|firefox|safari|ios|auto ${color.dim('(default: none, HTTP tiers only)')}
${color.bold('Advanced:')}
  ${color.cyan('--batch=<file>')}      Process URL list (one per line)
  ${color.cyan('--proxy-list=<f>')}    Rotate proxies from file (one per line)
  ${color.cyan('--proxy-strategy=s')}  round-robin|random|weighted|adaptive ${color.dim('(default: round-robin)')}
  ${color.cyan('--session=<name>')}    Persistent browser session
  ${color.cyan('--session-clear=<n>')} Clear a named session's data
  ${color.cyan('--no-rate-limit')}     Disable rate limiting ${color.dim('(dev/testing)')}
  ${color.cyan('--wait-until=<evt>')}  Load event: load|domcontentloaded|networkidle`,
    crawl: `pagehaul crawl <url> [options] — BFS deep crawl (JSONL to stdout)

${fetchSection}
${color.bold('Crawl:')}
  ${color.cyan('--crawl-depth=<n>')}   Max crawl depth ${color.dim('(default: 2)')}
  ${color.cyan('--crawl-max-pages=<n>')}  Max pages to crawl ${color.dim('(default: 50)')}
  ${color.cyan('--delay=<ms>')}        Delay between requests ${color.dim('(default: 1000)')}
  ${color.cyan('--max-concurrent=<n>')}  Max parallel requests ${color.dim('(default: 3, cap 10)')}
  ${color.cyan('--checkpoint')}        Enable checkpoint saves during crawl
  ${color.cyan('--checkpoint-path=<f>')}  Checkpoint file path
  ${color.cyan('--checkpoint-interval=<n>')}  Pages between checkpoints
  ${color.cyan('--checkpoint-cleanup')}  Delete checkpoint after successful crawl
  ${color.cyan('--throttle=<ms>')}     Per-domain crawl delay ${color.dim('(default: 0 = disabled)')}
  ${color.cyan('--crawl-delay=<ms>')}  Alias for --throttle
${stealthSection}`,
    extract: `pagehaul extract <url> [options] — Multi-field CSS extraction

${fetchSection}
${color.bold('Extract:')}
  ${color.cyan('--extract=<spec>')}    Field spec (e.g. "title=h1|text,price=span.price")
  ${color.cyan('--llm-extract')}      Enable LLM for |llm: and |json: fields (needs PAGEHAUL_LLM_KEY)
  ${color.cyan('--llm-model=<m>')}     LLM model override ${color.dim('(default: gpt-4o-mini)')}
  ${color.cyan('--llm-fallback')}     Retry null CSS fields via LLM
${color.bold('Output:')}
  ${color.cyan('--format=<fmt>')}      markdown|html|json|citation ${color.dim('(default: json)')}
${stealthSection}`,
    map: `pagehaul map <url> — Fetch sitemap URLs`,
    serve: `pagehaul serve [options] — Start HTTP server (default: 127.0.0.1:7717)

  ${color.cyan('--host=<addr>')}       Server bind address ${color.dim('(default: 127.0.0.1)')}
  ${color.cyan('--port=<n>')}          Server port ${color.dim('(default: 7717)')}

${color.bold('Endpoints:')}
  GET /health         Health check
  GET /scrape         Scrape a URL (?url=&tier=&format=)
  GET /crawl          BFS deep crawl (?url=&depth=&maxPages=)
  GET /extract        Structured extraction (?url=&extract=)
  GET /map             Fetch sitemap.xml URLs (?url=)
  GET /metrics        Prometheus metrics`,
    doctor: `pagehaul doctor — Check environment and diagnose issues

${color.bold('Checks:')} Node.js version, config file, browser availability,
        network connectivity, RAM, SSRF protection

${color.bold('Network:')}
  ${color.cyan('--online')}           Test internet reachability ${color.dim('(default: no request made)')}
  ${color.cyan('--probe=<url>')}      Test reachability of a specific URL

${color.dim('No outbound request is made unless --online or --probe is passed.')}`,
    config: `pagehaul config [options] — Show resolved configuration

  ${color.cyan('--raw')}         Show raw config file contents
  ${color.cyan('--path')}        Show config file path only`,
    completion: `pagehaul completion <shell> — Generate shell completions

${color.bold('Supported shells:')} bash, zsh, fish

Output the completion script to stdout. Redirect to install:
  pagehaul completion bash >> ~/.bashrc
  pagehaul completion zsh > ~/.zfunc/_pagehaul
  pagehaul completion fish > ~/.config/fish/completions/pagehaul.fish`,
    init: `pagehaul init — Create a default configuration file

Creates scrape.config.json in the current directory with
sensible defaults. Most users don't need to run this —
pagehaul works out of the box.`,
    'session-sweep': `pagehaul session-sweep — Clean up expired and excess sessions

Sweeps session directories using TTL expiration (PAGEHAUL_SESSION_TTL_HOURS)
and LRU eviction when count exceeds PAGEHAUL_SESSION_MAX.

  ${color.cyan('--dry-run')}          Show candidates without deleting

${color.bold('Env vars:')}
  PAGEHAUL_SESSION_TTL_HOURS    Session TTL in hours ${color.dim('(default: 24)')}
  PAGEHAUL_SESSION_MAX          Max sessions ${color.dim('(default: 10)')}
  PAGEHAUL_SESSION_SWEEP_DISABLE  Set to 1 to disable sweep`,
    'session-list': `pagehaul session-list — List active session directories

Shows session name, age, and size for each non-active session.

  ${color.cyan('--all')}             Include active sessions in the listing`,
    watch: `pagehaul watch <url> [options] — Monitor URL for content changes

Periodically scrapes a URL and compares content hashes. Reports changes
with a line-by-line diff. First check always reports as unchanged.

${fetchSection}
${color.bold('Watch:')}
  ${color.cyan('--interval=<ms>')}    Poll interval in ms ${color.dim('(default: 300000 = 5m)')}
  ${color.cyan('--format=<fmt>')}     Content format for hashing ${color.dim('(default: markdown)')}
  ${color.cyan('--selector=<css>')}   CSS selector to scope content

${color.bold('Env vars:')}
  PAGEHAUL_WATCH_HASH_DIR   Hash storage directory ${color.dim('(default: ~/.pagehaul/watch/)')}`,
    'browser-install': `pagehaul browser-install — Install browsers for scraping

Installs Chromium and/or Firefox via patchright-core for use with
balanced/heavy tiers. HTTP tiers (ultralight/light) work without a browser.

  ${color.cyan('--browser=<name>')}  chromium|chromium-headless-shell|firefox|webkit
                     ${color.dim('(default: chromium chromium-headless-shell)')}

${color.bold('Examples:')}
  pagehaul browser-install                    # Install Chromium (default)
  pagehaul browser-install --browser=firefox  # Install Firefox only`,
  };
  console.log(lines[subcommand] || `Unknown subcommand: ${subcommand}`);
}

function printHelp() {
  console.log(`pagehaul v${VERSION} — The scraper that auto-escalates. 8 deps, MIT, fits on your phone.

Usage: pagehaul <subcommand> [options]

${color.bold('Subcommands:')}
  ${color.bold('scrape')} <url>     Scrape a single URL (default)
  ${color.bold('crawl')} <url>      BFS deep crawl
  ${color.bold('extract')} <url>    Multi-field CSS extraction
  ${color.bold('map')} <url>        Fetch sitemap URLs
  ${color.bold('serve')}            Start HTTP server
  ${color.bold('doctor')}           Check environment and diagnose issues
  ${color.bold('config')}           Show resolved configuration
  ${color.bold('completion')} <sh>  Generate shell completions (bash/zsh/fish)
  ${color.bold('init')}             Create default configuration file
  ${color.bold('session-sweep')}    Clean up expired and excess sessions
  ${color.bold('session-list')}     List active session directories
  ${color.bold('browser-install')}  Install browsers for scraping
  ${color.bold('watch')} <url>      Monitor URL for content changes

Run 'pagehaul <subcommand> --help' for subcommand-specific options.

${color.bold('Other:')}
  --verbose           Show tier selection and timing info
  --quiet             Suppress non-error output
  --no-cache          Skip 5-min disk cache
  --version, -v       Show version number
  --help, -h          Show this help

${color.bold('Examples:')}
  pagehaul scrape https://example.com                    ${color.dim('# Auto-tier, Markdown')}
  pagehaul scrape https://example.com --tier=ultralight  ${color.dim('# Force lightest tier')}
  pagehaul crawl https://example.com --crawl-depth=3     ${color.dim('# Deep crawl')}
  pagehaul extract https://example.com --extract='title=h1|text'
  pagehaul map https://example.com/sitemap.xml           ${color.dim('# Sitemap URLs')}
  pagehaul serve --port=8080                             ${color.dim('# HTTP server')}

Docs: https://github.com/pagehaul-dev/pagehaul`);
}

export { parseArgs, printHelp, printSubcommandHelp, SUBCOMMANDS, DEPRECATED_FLAGS, color };

export const SUBCOMMAND_FLAGS = {
  scrape: [
    'tier',
    'format',
    'timeout',
    'proxy',
    'browser',
    'out',
    'selector',
    'screenshot',
    'solve-cf',
    'block-webrtc',
    'canvas-noise',
    'google-search',
    'no-rotate-ua',
    'header',
    'batch',
    'concurrency',
    'proxy-list',
    'proxy-strategy',
    'session',
    'metadata',
    'no-cache',
    'no-rate-limit',
    'verbose',
    'quiet',
    'wait-until',
    'cdp-endpoint',
    'cdp-ca-file',
    'impersonate',
  ],
  crawl: [
    'tier',
    'format',
    'timeout',
    'proxy',
    'browser',
    'crawl-depth',
    'crawl-max-pages',
    'checkpoint',
    'checkpoint-path',
    'checkpoint-interval',
    'throttle',
    'proxy-list',
    'proxy-strategy',
    'session',
    'session-clear',
    'no-cache',
    'no-rate-limit',
    'verbose',
    'quiet',
    'wait-until',
  ],
  extract: [
    'tier',
    'format',
    'timeout',
    'proxy',
    'browser',
    'extract',
    'preset',
    'selector',
    'screenshot',
    'llm-extract',
    'llm-model',
    'llm-fallback',
    'no-cache',
    'no-rate-limit',
    'verbose',
    'quiet',
    'wait-until',
  ],
  map: ['proxy', 'timeout', 'check-robots', 'verbose', 'quiet'],
  serve: ['host', 'port'],
  doctor: ['online', 'probe'],
  config: ['raw', 'path'],
  completion: [],
  init: [],
  'session-sweep': ['dry-run'],
  'session-list': ['all'],
  watch: ['tier', 'format', 'timeout', 'proxy', 'interval', 'selector', 'verbose', 'quiet'],
};
