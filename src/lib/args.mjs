// SPDX-License-Identifier: MIT
import { VERSION } from './version.mjs';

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
]);

// why: backward compat — old modal flags mapped to subcommands with deprecation warnings
const DEPRECATED_FLAGS = {
  crawl: { subcommand: 'crawl', flag: '--crawl' },
  extract: { subcommand: 'extract', flag: '--extract' },
  sitemap: { subcommand: 'map', flag: '--sitemap' },
};

// why: every valid --flag the CLI accepts — unknown flags silently fail (e.g. typo --tiem=ultralight)
const KNOWN_FLAGS = new Set([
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
  'crawl',
  'crawl-depth',
  'crawl-max-pages',
  'checkpoint',
  'checkpoint-path',
  'checkpoint-interval',
  'session',
  'session-clear',
  'block-webrtc',
  'canvas-noise',
  'google-search',
  'solve-cf',
  'tier-hint',
  'throttle',
  'max-concurrent',
  'host',
  'port',
  'delay',
  'raw',
  'path',
]);

function parseArgs(args) {
  // why: detect subcommand as first positional arg — "pagehaul scrape <url>" style
  let subcommand = null;
  let startIdx = 0;
  if (args.length > 0 && SUBCOMMANDS.has(args[0])) {
    subcommand = args[0];
    startIdx = 1;
  }

  const url = startIdx < args.length && !args[startIdx].startsWith('--') ? args[startIdx] : null;
  const remaining = url ? args.slice(startIdx + 1) : args.slice(startIdx);
  const out = {};
  const headers = [];
  const unknown = [];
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
  if (unknown.length > 0) out._unknown = unknown;
  return { subcommand, url, ...out };
}

function printSubcommandHelp(subcommand) {
  const lines = {
    scrape: `pagehaul scrape <url> [options] — Scrape a single URL (default)

Fetch:
  --tier=<tier>       ultralight|light|balanced|heavy|auto (default: auto)
  --timeout=<ms>      Request timeout (default: 15000)
  --proxy=<url>       Proxy URL (http:// or socks5://)
  --browser=<name>    auto|chromium|chrome|firefox|edge (default: auto)
Output:
  --format=<fmt>      markdown|html|json (default: markdown)
  --out=<file>        Save output to file
  --selector=<css>    Scope extraction to CSS selector
  --screenshot[=dir]  Save full-page PNG (Chromium tiers)
Stealth:
  --solve-cf          Solve Cloudflare Turnstile challenges
  --block-webrtc      Disable WebRTC to prevent IP leaks
  --canvas-noise      Inject canvas fingerprint noise
  --google-search     Spoof Google referer header
  --no-rotate-ua      Disable per-request UA rotation
  --header="K: V"     Custom HTTP header (repeatable)
Advanced:
  --batch=<file>      Process URL list (one per line)
  --proxy-list=<f>    Rotate proxies from file (one per line)
  --proxy-strategy=s  round-robin|random|weighted (default: round-robin)
  --session=<name>    Persistent browser session`,
    crawl: `pagehaul crawl <url> [options] — BFS deep crawl (JSONL to stdout)

Fetch:
  --tier=<tier>       ultralight|light|balanced|heavy|auto (default: auto)
  --timeout=<ms>      Request timeout (default: 15000)
  --proxy=<url>       Proxy URL (http:// or socks5://)
  --browser=<name>    auto|chromium|chrome|firefox|edge (default: auto)
Crawl:
  --crawl-depth=<n>   Max crawl depth (default: 2)
  --crawl-max-pages=<n>  Max pages to crawl (default: 50)
  --checkpoint        Enable checkpoint saves during crawl
  --throttle=<ms>     Per-domain crawl delay (default: 0 = disabled)
Stealth:
  --solve-cf          Solve Cloudflare Turnstile challenges
  --block-webrtc      Disable WebRTC to prevent IP leaks
  --canvas-noise      Inject canvas fingerprint noise
  --google-search     Spoof Google referer header
  --no-rotate-ua      Disable per-request UA rotation
  --header="K: V"     Custom HTTP header (repeatable)`,
    extract: `pagehaul extract <url> [options] — Multi-field CSS extraction

Fetch:
  --tier=<tier>       ultralight|light|balanced|heavy|auto (default: auto)
  --timeout=<ms>      Request timeout (default: 15000)
  --proxy=<url>       Proxy URL (http:// or socks5://)
  --browser=<name>    auto|chromium|chrome|firefox|edge (default: auto)
Extract:
  --extract=<spec>    Field spec (e.g. "title=h1|text,price=span.price")
Output:
  --format=<fmt>      markdown|html|json (default: json)
Stealth:
  --solve-cf          Solve Cloudflare Turnstile challenges
  --block-webrtc      Disable WebRTC to prevent IP leaks
  --canvas-noise      Inject canvas fingerprint noise
  --google-search     Spoof Google referer header
  --no-rotate-ua      Disable per-request UA rotation
  --header="K: V"     Custom HTTP header (repeatable)`,
    map: `pagehaul map <url> — Fetch sitemap URLs`,
    serve: `pagehaul serve [options] — Start HTTP server (default: 127.0.0.1:7717)

  --host=<addr>       Server bind address (default: 127.0.0.1)
  --port=<n>          Server port (default: 7717)

Endpoints:
  GET /health         Health check
  GET /scrape         Scrape a URL (?url=&tier=&format=)
  GET /crawl          BFS deep crawl (?url=&depth=&maxPages=)
  GET /extract        Structured extraction (?url=&extract=)
  GET /map             Fetch sitemap.xml URLs (?url=)
  GET /metrics        Prometheus metrics`,
    doctor: `pagehaul doctor — Check environment and diagnose issues

Checks: Node.js version, config file, browser availability,
        network connectivity, RAM, SSRF protection`,
    config: `pagehaul config [options] — Show resolved configuration

  --raw         Show raw config file contents
  --path        Show config file path only`,
    completion: `pagehaul completion <shell> — Generate shell completions

Supported shells: bash, zsh, fish

Output the completion script to stdout. Redirect to install:
  pagehaul completion bash >> ~/.bashrc
  pagehaul completion zsh > ~/.zfunc/_pagehaul
  pagehaul completion fish > ~/.config/fish/completions/pagehaul.fish`,
    init: `pagehaul init — Create a default configuration file

Creates scrape.config.json in the current directory with
sensible defaults. Most users don't need to run this —
pagehaul works out of the box.`,
  };
  console.log(lines[subcommand] || `Unknown subcommand: ${subcommand}`);
}

function printHelp() {
  console.log(`pagehaul v${VERSION} — The scraper that auto-escalates. 10 deps, MIT, fits on your phone.

Usage: pagehaul <subcommand> [options]

Subcommands:
  scrape <url>     Scrape a single URL (default)
  crawl <url>      BFS deep crawl
  extract <url>    Multi-field CSS extraction
  map <url>        Fetch sitemap URLs
  serve            Start HTTP server

Run 'pagehaul <subcommand> --help' for subcommand-specific options.

Other:
  --verbose           Show tier selection and timing info
  --quiet             Suppress non-error output
  --no-cache          Skip 5-min disk cache
  --version, -v       Show version number
  --help, -h          Show this help

Examples:
  pagehaul scrape https://example.com                    # Auto-tier, Markdown
  pagehaul scrape https://example.com --tier=ultralight  # Force lightest tier
  pagehaul crawl https://example.com --crawl-depth=3     # Deep crawl
  pagehaul extract https://example.com --extract='title=h1|text'
  pagehaul map https://example.com/sitemap.xml           # Sitemap URLs
  pagehaul serve --port=8080                             # HTTP server

Docs: https://github.com/light-0x01/pagehaul`);
}

export { parseArgs, printHelp, printSubcommandHelp, SUBCOMMANDS, DEPRECATED_FLAGS };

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
    'proxy-list',
    'proxy-strategy',
    'session',
    'metadata',
    'no-cache',
    'no-rate-limit',
    'verbose',
    'quiet',
    'wait-until',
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
    'selector',
    'screenshot',
    'no-cache',
    'no-rate-limit',
    'verbose',
    'quiet',
    'wait-until',
  ],
  map: ['proxy', 'timeout', 'check-robots', 'verbose', 'quiet'],
  serve: ['host', 'port'],
  doctor: [],
  config: ['raw', 'path'],
  completion: [],
  init: [],
};
