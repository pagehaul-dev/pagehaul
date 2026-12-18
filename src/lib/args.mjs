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
  'diagnose',
]);

// why: every valid --flag the CLI accepts — an unknown flag is a hard exit 1, not silently ignored (e.g. typo --tiem=ultralight)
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
  'no-check-robots',
  'tierCap',
  'crawl-depth',
  'crawl-max-pages',
  'checkpoint',
  'checkpoint-path',
  'checkpoint-interval',
  'checkpoint-cleanup',
  'session',
  'session-clear',
  'capture-xhr',
  'solve-cf',
  'tier-hint',
  'throttle',
  'max-concurrent',
  'host',
  'port',
  'delay',
  'dry-run',
  'yes',
  'raw',
  'path',
  'interval',
  'cdp-endpoint',
  'cdp-ca-file',
  'preset',
  'tls-profile',
  'online',
  'probe',
]);

// why: these flags take a filesystem path, so the URL heuristic below must not apply —
// a bare filename like `urls.txt` is not a host, and eating it as a URL left the flag
// valueless (`--batch urls.txt` became `{batch: true, url: 'urls.txt'}`).
// why: repeated flags of these accumulate instead of overwriting — --extract
// once per field preserves the comma-separated syntax within each spec.
export const REPEATABLE_FLAGS = new Set(['extract']);

const PATH_VALUE_FLAGS = new Set([
  'batch',
  'proxy-list',
  'out',
  'checkpoint-path',
  'tier-hint',
  'cdp-ca-file',
  'screenshot',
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
      arg !== '--rotate-ua' &&
      i + 1 < args.length &&
      !args[i + 1].startsWith('--') &&
      !SUBCOMMANDS.has(args[i + 1])
    ) {
      const v = args[i + 1];
      const name = arg.slice(2);
      const looksLikeUrl =
        !PATH_VALUE_FLAGS.has(name) &&
        (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(v)); // why: scheme-less URLs must not be eaten as flag values (FL-21)
      if (!looksLikeUrl) {
        _normalized.push(`${arg}=${args[i + 1]}`);
        i++; // skip value — consumed as part of --flag=value
      } else {
        _normalized.push(arg);
      }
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
    // why: --rotate-ua / --no-rotate-ua are bare boolean flags (no =value possible)
    if (arg === '--rotate-ua') {
      out['rotate-ua'] = true;
      continue;
    }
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
      // REPEATABLE_FLAGS accumulate instead of overwriting so repeated --extract
      // flags all reach the extraction layer (joined by ',', preserving the
      // existing comma-separated syntax inside each --extract spec).
      if (REPEATABLE_FLAGS.has(name)) {
        if (!out[name]) out[name] = arg.slice(eqIdx + 1);
        else out[name] = `${out[name]},${arg.slice(eqIdx + 1)}`;
      } else {
        out[name] = arg.slice(eqIdx + 1);
        if (!KNOWN_FLAGS.has(name)) unknown.push(name);
      }
    }
  }
  if (headers.length > 0) out.headers = headers;
  if (unknown.length > 0) out._unknown = unknown;
  return { subcommand, url, ...out };
}

function printSubcommandHelp(subcommand) {
  const fetchSection = `${color.bold('Fetch:')}
  ${color.cyan('--tier=<tier>')}       ultralight|light|balanced|heavy|auto ${color.dim('(default: auto)')}
  ${color.cyan('--timeout=<ms>')}      Request timeout ${color.dim('(min: 100, default: 15000)')}
  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
  ${color.cyan('--browser=<name>')}    auto|chromium|chrome|firefox|edge ${color.dim('(default: auto)')}`;
  const advancedSection = `${color.bold('Advanced:')}
  ${color.cyan('--capture-xhr')}      Capture XHR/fetch responses (SPA scraping)
  ${color.cyan('--rotate-ua')}       Rotate per-request UA (32 real browser UAs; default: honest pagehaul UA)
  ${color.cyan('--no-rotate-ua')}     Accepted alias — rotation is already off by default
  ${color.cyan('--header="K: V"')}     Custom HTTP header (repeatable)`;
  const lines = {
    scrape: `pagehaul scrape <url> [options] — Scrape a single URL (default)

${fetchSection}
${color.bold('Output:')}
  ${color.cyan('--format=<fmt>')}      markdown|html|json|citation|jsonl ${color.dim('(default: markdown)')}
  ${color.cyan('--out=<file>')}        Save output to file
  ${color.cyan('--selector=<css>')}    Scope extraction to CSS selector
  ${color.cyan('--screenshot[=dir]')}  Save full-page PNG (Chromium tiers)
  ${color.cyan('--metadata')}          Include YAML front matter in markdown output
${advancedSection}
${color.bold('TLS fingerprint (impit):')}
  ${color.cyan('--tls-profile=<browser>')}  chrome|firefox|safari|ios|auto ${color.dim('(default: none, HTTP tiers only)')}
${color.bold('Advanced:')}
  ${color.cyan('--batch=<file>')}      Process URL list (one per line)
  ${color.cyan('--proxy-list=<f>')}    Rotate proxies from file (one per line)
  ${color.cyan('--proxy-strategy=s')}  round-robin|random|weighted|adaptive ${color.dim('(default: round-robin)')}
  ${color.cyan('--session=<name>')}    Persistent browser session
  ${color.cyan('--session-clear=<n>')} Clear a named session's data
  ${color.cyan('--no-rate-limit')}     Disable rate limiting ${color.dim('(dev/testing; blocked when NODE_ENV=production or custom)')}
  ${color.cyan('--wait-until=<evt>')}  Load event: load|domcontentloaded|networkidle
  ${color.cyan('--solve-cf')}          ${color.dim('Reserved — accepted but not wired; no CAPTCHA solving ships.')}`,
    // why not the shared fetchSection: crawl has no browser/session seam — one scrapeUrl
    // call owns those, and crawl fetches page by page. Listing --browser here advertised a
    // selector that could never take effect.
    crawl: `pagehaul crawl <url> [options] — Best-first deep crawl (JSONL to stdout)

${color.bold('Fetch:')}
  ${color.cyan('--tier=<tier>')}       ultralight|light|balanced|heavy|auto ${color.dim('(default: auto)')}
  ${color.cyan('--timeout=<ms>')}      Per-page timeout ${color.dim('(min: 100, default: 15000)')}
  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
${color.bold('Crawl:')}
  ${color.cyan('--crawl-depth=<n>')}   Max crawl depth ${color.dim('(default: 2)')}
  ${color.cyan('--crawl-max-pages=<n>')}  Max pages to crawl ${color.dim('(default: 50)')}
  ${color.cyan('--delay=<ms>')}        Delay between requests ${color.dim('(default: 1000)')}
  ${color.cyan('--max-concurrent=<n>')}  Max parallel requests ${color.dim('(only with --throttle; default: 3, cap 10)')}
  ${color.cyan('--checkpoint')}        Enable checkpoint saves during crawl
  ${color.cyan('--checkpoint-path=<f>')}  Checkpoint file path
  ${color.cyan('--checkpoint-interval=<n>')}  Pages between checkpoints
  ${color.cyan('--checkpoint-cleanup')}  Delete checkpoint after successful crawl
  ${color.cyan('--throttle=<ms>')}     Per-domain crawl delay ${color.dim('(default: 0 = disabled)')}
  ${color.cyan('--out=<file>')}        Tee the JSONL stream to a file ${color.dim('(appends on resume)')}
${advancedSection}`,
    // why: extract fetches through a fixed light→ultralight path (see fetchAndExtract) that takes
    // only a timeout — so the shared Fetch block's --tier/--proxy/--browser and the whole TLS
    // fingerprint block were advertised here but reach nothing on this subcommand.
    extract: `pagehaul extract <url> [options] — Multi-field CSS extraction

${color.bold('Fetch:')}
  ${color.cyan('--timeout=<ms>')}      Request timeout ${color.dim('(min: 100, default: 15000)')}
${color.bold('Extract:')}
  ${color.cyan('--extract=<spec>')}    Field spec (e.g. "title=h1|text,price=span.price")
  ${color.cyan('--preset=<name>')}     article|product|metadata`,
    map: `pagehaul map <url> [options] — Fetch sitemap URLs

  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
  ${color.cyan('--timeout=<ms>')}      Sitemap fetch timeout ${color.dim('(default: 10000)')}`,
    serve: `pagehaul serve [options] — Start HTTP server (default: 127.0.0.1:7717)

  ${color.cyan('--host=<addr>')}       Server bind address ${color.dim('(default: 127.0.0.1)')}
  ${color.cyan('--port=<n>')}          Server port ${color.dim('(default: 7717)')}

${color.bold('Endpoints:')}
  GET /health         Health check
  GET /scrape         Scrape a URL (?url=&tier=&format=)
  GET /crawl          Best-first deep crawl (?url=&depth=&maxPages=)
  GET /extract        Structured extraction (?url=&extract=)
  GET /map             Fetch sitemap.xml URLs (?url=)
  GET /watch          Watch a URL for changes (?url=&selector=&interval=)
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
    diagnose: `pagehaul diagnose <url> [options] — Diagnose why a URL fails to scrape

  ${color.cyan('--tier=<tier>')}       ultralight|light|balanced|heavy|auto
  ${color.cyan('--timeout=<ms>')}      Request timeout
  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
  ${color.cyan('--format=json')}       Machine-readable output ${color.dim('(default: human-readable text)')}`,
  };
  console.log(lines[subcommand] || `Unknown subcommand: ${subcommand}`);
}

function printHelp() {
  console.log(`pagehaul v${VERSION} — The scraper that auto-escalates. 8 deps, MIT, fits on your phone.

Usage: pagehaul <subcommand> [options]

${color.bold('Subcommands:')}
  ${color.bold('scrape')} <url>     Scrape a single URL (default)
  ${color.bold('crawl')} <url>      Best-first deep crawl
  ${color.bold('extract')} <url>    Multi-field CSS extraction
  ${color.bold('map')} <url>        Fetch sitemap URLs
  ${color.bold('serve')}            Start HTTP server
  ${color.bold('doctor')}           Check environment and diagnose issues
  ${color.bold('diagnose')} <url>   Diagnose why a URL fails to scrape
  ${color.bold('config')}           Show resolved configuration
  ${color.bold('completion')} <sh>  Generate shell completions (bash/zsh/fish)
  ${color.bold('init')}             Create default configuration file
  ${color.bold('session-sweep')}    Clean up expired and excess sessions
  ${color.bold('session-list')}     List active session directories
  ${color.bold('browser-install')}  Install browsers for scraping
  ${color.bold('watch')} <url>      Monitor URL for content changes

Run 'pagehaul <subcommand> --help' for subcommand-specific options.

MCP: pagehaul-mcp (JSON-RPC 2.0 over stdio)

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

const SUBCOMMAND_FLAGS = {
  scrape: [
    'tier',
    'format',
    'timeout',
    'proxy',
    'browser',
    'out',
    'selector',
    'screenshot',
    'capture-xhr',
    'no-rotate-ua',
    'rotate-ua',
    'header',
    'batch',
    'concurrency',
    'proxy-list',
    'proxy-strategy',
    'session',
    // why: handled before subcommand dispatch in scrape.mjs (deletes the dir, then exits),
    // so it works on every subcommand — but it was listed only under crawl while scrape's
    // own help text advertised it.
    'session-clear',
    'metadata',
    'no-cache',
    'no-rate-limit',
    'verbose',
    'quiet',
    'wait-until',
    'cdp-endpoint',
    'cdp-ca-file',
    'tls-profile',
  ],
  // why no browser/session/wait-until/proxy-list/proxy-strategy: crawl() has no seam for
  // them — engine choice, persistent context and proxy rotation all live inside a single
  // scrapeUrl call, and crawl fetches per page through autoEscalate. Listing them here made
  // completions and the help text suggest capabilities the subcommand cannot reach.
  crawl: [
    'tier',
    'format',
    'timeout',
    'proxy',
    'crawl-depth',
    'crawl-max-pages',
    'checkpoint',
    'checkpoint-path',
    'checkpoint-interval',
    'throttle',
    'session-clear',
    'no-cache',
    'no-rate-limit',
    'out',
    'verbose',
    'quiet',
  ],
  // why: exactly what runExtract reads (merged.extract/preset/timeout) plus the global verbosity
  // pair. Anything else here is a completion suggestion for a flag the subcommand ignores.
  extract: ['extract', 'preset', 'timeout', 'verbose', 'quiet'],
  map: ['proxy', 'timeout', 'verbose', 'quiet'],
  serve: ['host', 'port'],
  doctor: ['online', 'probe'],
  config: ['raw', 'path'],
  completion: [],
  init: ['dry-run', 'yes'],
  'session-sweep': ['dry-run'],
  'session-list': ['all'],
  watch: ['tier', 'format', 'timeout', 'proxy', 'interval', 'selector', 'verbose', 'quiet'],
  diagnose: ['tier', 'timeout', 'proxy', 'format', 'verbose', 'quiet'],
  'browser-install': ['browser'],
};

export {
  parseArgs,
  printHelp,
  printSubcommandHelp,
  SUBCOMMANDS,
  KNOWN_FLAGS,
  PATH_VALUE_FLAGS,
  color,
  SUBCOMMAND_FLAGS,
};
