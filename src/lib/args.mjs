// SPDX-License-Identifier: MIT
import { VERSION } from './version.mjs';

/**
 * Parse CLI arguments into a structured options object.
 * Positional first arg (non-flag) becomes url. All --key=value pairs are parsed.
 * Boolean flags (no =value) become true.
 * @param {string[]} args - process.argv.slice(2)
 * @returns {Object} Parsed options with url, tier, format, timeout, etc.
 */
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
]);

function parseArgs(args) {
  const url = args[0] && !args[0].startsWith('--') ? args[0] : null;
  const remaining = url ? args.slice(1) : args;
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
  return { url, ...out };
}

function printHelp() {
  console.log(`pagehaul v${VERSION} — The scraper that auto-escalates. 8 deps, MIT, fits on your phone.

Usage: pagehaul <url> [options]

Fetch:
  --tier=<tier>       ultralight|light|balanced|heavy|auto (default: auto)
  --timeout=<ms>      Request timeout (default: 15000)
  --proxy=<url>       Proxy URL (http:// or socks5://)
  --browser=<name>    auto|chromium|chrome|firefox|edge (default: auto)
Output:
  --format=<fmt>      markdown|html|json (default: markdown)
  --out=<file>        Save output to file
  --selector=<css>    Scope extraction to CSS selector
  --extract=<spec>    Multi-field extraction (e.g. "title=h1|text")
  --screenshot[=dir]  Save full-page PNG (Chromium tiers)
Crawl:
  --crawl             BFS deep crawl mode (JSONL to stdout)
  --crawl-depth=<n>   Max crawl depth (default: 2)
  --crawl-max-pages=<n>  Max pages to crawl (default: 50)
  --checkpoint        Enable checkpoint saves during crawl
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
  --session=<name>    Persistent browser session
  --throttle=<ms>     Per-domain crawl delay (default: 2000ms)
Server:
  --serve             Start HTTP server (default: 127.0.0.1:7717)
  --host=<addr>       Server bind address (default: 127.0.0.1)
  --port=<n>          Server port (default: 7717)
Other:
  --verbose           Show tier selection and timing info
  --quiet             Suppress non-error output
  --no-cache          Skip 5-min disk cache
  --version, -v       Show version number
  --help, -h          Show this help
Examples:
  pagehaul https://example.com                           # Auto-tier, Markdown
  pagehaul https://example.com --tier=ultralight         # Force lightest tier
  pagehaul https://example.com --format=json             # JSON output
  pagehaul https://example.com --extract='title=h1|text' # CSS extraction
  pagehaul https://example.com --crawl --crawl-depth=3   # Deep crawl
Docs: https://github.com/light-0x01/pagehaul`);
}

export { parseArgs, printHelp };
