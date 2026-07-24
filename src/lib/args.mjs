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

${color.bold('Fetch:')}
  ${color.cyan('--tier=<tier>')}       ultralight|light|balanced|heavy|auto ${color.dim('(default: auto)')}
  ${color.cyan('--timeout=<ms>')}      Request timeout ${color.dim('(default: 15000)')}
  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
  ${color.cyan('--browser=<name>')}    auto|chromium|chrome|firefox|edge ${color.dim('(default: auto)')}
${color.bold('Output:')}
  ${color.cyan('--format=<fmt>')}      markdown|html|json ${color.dim('(default: markdown)')}
  ${color.cyan('--out=<file>')}        Save output to file
  ${color.cyan('--selector=<css>')}    Scope extraction to CSS selector
  ${color.cyan('--screenshot[=dir]')}  Save full-page PNG (Chromium tiers)
${color.bold('Stealth:')}
  ${color.cyan('--solve-cf')}          Solve Cloudflare Turnstile challenges
  ${color.cyan('--block-webrtc')}      Disable WebRTC to prevent IP leaks
  ${color.cyan('--canvas-noise')}      Inject canvas fingerprint noise
  ${color.cyan('--google-search')}     Spoof Google referer header
  ${color.cyan('--no-rotate-ua')}      Disable per-request UA rotation
  ${color.cyan('--header="K: V"')}     Custom HTTP header (repeatable)
${color.bold('Advanced:')}
  ${color.cyan('--batch=<file>')}      Process URL list (one per line)
  ${color.cyan('--proxy-list=<f>')}    Rotate proxies from file (one per line)
  ${color.cyan('--proxy-strategy=s')}  round-robin|random|weighted ${color.dim('(default: round-robin)')}
  ${color.cyan('--session=<name>')}    Persistent browser session`,
    crawl: `pagehaul crawl <url> [options] — BFS deep crawl (JSONL to stdout)

${color.bold('Fetch:')}
  ${color.cyan('--tier=<tier>')}       ultralight|light|balanced|heavy|auto ${color.dim('(default: auto)')}
  ${color.cyan('--timeout=<ms>')}      Request timeout ${color.dim('(default: 15000)')}
  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
  ${color.cyan('--browser=<name>')}    auto|chromium|chrome|firefox|edge ${color.dim('(default: auto)')}
${color.bold('Crawl:')}
  ${color.cyan('--crawl-depth=<n>')}   Max crawl depth ${color.dim('(default: 2)')}
  ${color.cyan('--crawl-max-pages=<n>')}  Max pages to crawl ${color.dim('(default: 50)')}
  ${color.cyan('--checkpoint')}        Enable checkpoint saves during crawl
  ${color.cyan('--throttle=<ms>')}     Per-domain crawl delay ${color.dim('(default: 0 = disabled)')}
${color.bold('Stealth:')}
  ${color.cyan('--solve-cf')}          Solve Cloudflare Turnstile challenges
  ${color.cyan('--block-webrtc')}      Disable WebRTC to prevent IP leaks
  ${color.cyan('--canvas-noise')}      Inject canvas fingerprint noise
  ${color.cyan('--google-search')}     Spoof Google referer header
  ${color.cyan('--no-rotate-ua')}      Disable per-request UA rotation
  ${color.cyan('--header="K: V"')}     Custom HTTP header (repeatable)`,
    extract: `pagehaul extract <url> [options] — Multi-field CSS extraction

${color.bold('Fetch:')}
  ${color.cyan('--tier=<tier>')}       ultralight|light|balanced|heavy|auto ${color.dim('(default: auto)')}
  ${color.cyan('--timeout=<ms>')}      Request timeout ${color.dim('(default: 15000)')}
  ${color.cyan('--proxy=<url>')}       Proxy URL (http:// or socks5://)
  ${color.cyan('--browser=<name>')}    auto|chromium|chrome|firefox|edge ${color.dim('(default: auto)')}
${color.bold('Extract:')}
  ${color.cyan('--extract=<spec>')}    Field spec (e.g. "title=h1|text,price=span.price")
${color.bold('Output:')}
  ${color.cyan('--format=<fmt>')}      markdown|html|json ${color.dim('(default: json)')}
${color.bold('Stealth:')}
  ${color.cyan('--solve-cf')}          Solve Cloudflare Turnstile challenges
  ${color.cyan('--block-webrtc')}      Disable WebRTC to prevent IP leaks
  ${color.cyan('--canvas-noise')}      Inject canvas fingerprint noise
  ${color.cyan('--google-search')}     Spoof Google referer header
  ${color.cyan('--no-rotate-ua')}      Disable per-request UA rotation
  ${color.cyan('--header="K: V"')}     Custom HTTP header (repeatable)`,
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
        network connectivity, RAM, SSRF protection`,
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
  };
  console.log(lines[subcommand] || `Unknown subcommand: ${subcommand}`);
}

function printHelp() {
  console.log(`pagehaul v${VERSION} — The scraper that auto-escalates. 10 deps, MIT, fits on your phone.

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

Docs: https://github.com/light-0x01/pagehaul`);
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
