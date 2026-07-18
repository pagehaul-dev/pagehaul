// SPDX-License-Identifier: MIT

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
  'block-ads',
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
  --proxy-strategy=<s>      Rotation strategy: round-robin|random|weighted (default: round-robin)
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
  --checkpoint              Enable checkpoint saves during crawl (resume on restart)
  --checkpoint-path=<file>  Explicit checkpoint file path (overrides deterministic path)
  --checkpoint-interval=<n> Checkpoint save frequency (default: 10 pages)
  --session=<name>          Persistent browser session (preserves cookies/login state)
  --session-clear=<name>    Delete a session's stored state and exit
  --block-webrtc            Disable WebRTC to prevent real IP leaks (proxy users)
  --canvas-noise            Inject canvas fingerprint noise (anti-fingerprinting)
  --google-search           Spoof Google referer header (HTTP tiers only)
  --block-ads               Block known ad/tracker domains (HTTP tiers only)
  --solve-cf                Attempt to solve Cloudflare Turnstile/interstitial challenges (browser tiers)
  --tier-hint=<file>        JSON file mapping domains to tiers (e.g. {"example.com":"balanced","*":"ultralight"})
  --throttle=<ms>           Per-domain delay between crawl requests (default: 2000ms, 0 to disable)
  --max-concurrent=<n>      Max parallel crawl requests across domains (default: 3)

Full docs: https://github.com/light-0x01/pagehaul`);
}

export { parseArgs, printHelp };
