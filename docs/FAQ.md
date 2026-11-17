# pagehaul FAQ — Web Scraper & MCP Server

## General

### What is pagehaul?
A 4-tier web scraper CLI with built-in MCP server for AI agents. It runs anywhere — Linux, macOS, Android/Termux. It fetches any URL, renders JavaScript if needed, and outputs clean Markdown, HTML, or JSON. 8 runtime dependencies. Zero infrastructure. Free and open source (MIT).

### Why not just use curl or wget?
`curl` and `wget` don't render JavaScript. Over 60% of modern websites require JS execution to display content. Our scraper automatically escalates from HTTP to full browser rendering as needed.

### Why not crawl4ai or firecrawl?
crawl4ai and firecrawl are great but heavier. pagehaul has 8 runtime dependencies vs 34+ (crawl4ai) or 76+ (Firecrawl self-hosted server), installs in seconds, uses ~70-120MB idle RAM, and runs on a phone with 2.7GB RAM. No API keys, no cloud services, no accounts. See the README performance section for benchmarks.

### Do I need an API key?
No. The CLI is free and open source — no API keys, no subscriptions, no accounts. It runs entirely on your device. A hosted cloud API is planned as an optional paid service.

### Is this legal?
Web scraping legality depends on the target website's terms of service and your jurisdiction. This tool is a developer utility — what you do with it is your responsibility. We do not endorse scraping copyrighted content or bypassing paywalls.

## Installation

### Do I need Chromium?
Not necessarily. pagehaul auto-detects any installed browser — Chromium, Chrome, Firefox, or Edge. If you have a browser installed, the installer will detect it and offer to use it. Chromium is only needed for the "balanced" and "heavy" tiers (JS rendering). Firefox is a lighter alternative (~150-250MB vs Chromium's ~200-350MB). The "ultralight" and "light" tiers don't need any browser at all.

### Can I choose which browser to use?
Yes. Use `--browser=auto|chromium|chrome|firefox|edge` or export `PAGEHAUL_BROWSER=firefox` in your environment. Default is `auto` — pagehaul picks the best available browser.

### The install script fails on npm install
Try:
```bash
pkg install -y nodejs
npm cache clean --force
cd ~/scrape && npm install
```
If it still fails, check your internet connection and disk space (>500MB free).

### Do I need root?
No. Termux runs in userspace. No root required. The installer only uses sudo for `apt install chromium-browser` on non-Termux systems, and prompts before doing so.

## Usage

### Which tier should I use?
**Use `--tier=auto` (default).** It tries each tier in order and stops at the first that returns good content. This is always the fastest option.

| If you know the page type | Use |
|---|---|
| Static HTML blog post | `--tier=ultralight` or `--tier=light` |
| News site with server-rendered content | `--tier=ultralight` |
| React/Vue app | `--tier=balanced` |
| Cloudflare-protected or login page | `--tier=heavy` |

### Why is Markdown the default output format?
LLMs consume Markdown much more efficiently than raw HTML. Markdown is 5-10x smaller than the equivalent HTML, saving tokens and reducing costs. You can still get raw HTML with `--format=html`.

### How do I process 100 URLs?
Create a text file with one URL per line:
```bash
echo "https://example.com" > urls.txt
echo "https://httpbin.org/html" >> urls.txt
pagehaul scrape --batch=urls.txt --tier=auto --format=markdown
```
Each URL is rate-limited (1.5s between requests) to avoid being blocked.

## Performance

### Will this drain my battery?
- `ultralight` tier: minimal battery impact (~30MB RAM, <3s per page)
- `light` tier: negligible impact (~0MB RAM, <2s per page)
- `balanced`/`heavy` tiers: moderate impact (~150-350MB RAM depending on browser, 15-45s). Firefox (~150-250MB) is lighter than Chromium (~200-350MB).
For extended use, stick to `ultralight`. It handles most pages.

### What about RAM on my 2.7GB device?
- `ultralight` and `light`: safe — ~70-120MB RAM
- `balanced` with Firefox: better option (~150MB). Preferred on low-end devices.
- `balanced` with Chromium: somewhat risky (~200MB). Works if other apps aren't running.
- `heavy` with Chromium: risky (~350MB). Only use for pages that absolutely need it.
The script caps Node heap at 512MB to prevent OOM crashes. Use `--browser=firefox` on low-end devices.

### Can I run this on a tablet?
Yes. Works on any Android device with Termux. Performance depends on RAM.

## Troubleshooting

### "Unsupported platform: android"
This error no longer occurs with patchright-core, which includes built-in Android platform support. If you see this on an older installation, update to the latest version:
```bash
cd ~/scrape && npm install
```

### "Chromium not found" or "No browser found"
pagehaul auto-detects browsers. If none are found:
1. **Linux**: Install a browser: `sudo apt install chromium-browser` or `sudo apt install firefox`
2. **macOS**: Chrome or Firefox should already be installed at `/Applications/`
3. **Android/Termux**: `pkg install chromium -y`
You can also set `CHROMIUM_PATH=/path/to/browser` in your environment.

### The output is just "Loading..."
The page is an SPA that renders content entirely in the browser. Use `--tier=balanced` or `--tier=heavy` to force browser rendering.

### npm update broke everything
Run the update script:
```bash
~/scrape/update.sh
```
This updates dependencies, verifies browsers, and cleans the cache.

## Security

### Is it safe to run npm modules from the internet?
We pin specific versions and audit dependencies before releases. See SECURITY.md for the full threat model.

### Does this send my data anywhere?
No telemetry, no analytics, no data collection. By default the only network traffic is the URLs you explicitly provide. Three features make a request of their own, and all three are off unless you switch them on: `--solve-cf` (posts the challenge to your CAPTCHA token service), `PAGEHAUL_DNS_OVER_HTTPS=1` (resolves DNS over HTTPS through the configured resolver), and `doctor --online` (probes a target to test reachability).

### Can other apps access my scraped data?
There is no disk cache — the cache is a per-process in-memory Map (5-minute TTL, HTTP tiers only). Scraped data never touches disk and vanishes when the process exits.

## HTTP Server

### How do I run the server?
```bash
pagehaul serve
# or
node src/scrape.mjs serve
# or
node src/serve.mjs
```
The server starts on port 7717 by default. Change it with `--port=8888` or `PAGEHAUL_PORT=8888`.

### How do agents connect to the server?
Any AI tool that can make HTTP requests can call:
```
GET http://localhost:7717/scrape?url=<url>&tier=auto&format=markdown
```
This returns JSON: `{"ok":true,"tier":"ultralight","format":"markdown","content":"..."}`.
See `docs/ADVANCED-USAGE.md` for Hermes, Claude Code, and OpenAI integration examples.

### Is the server secure?
The server binds to loopback only, and on that binding it needs no authentication. Binding a non-loopback address (`--host 0.0.0.0`) requires `PAGEHAUL_API_KEY`: `checkAuth()` rejects every functional route with a 401 when the variable is unset or the header does not match. SSRF is blocked (private IPs, localhost) via the same `validateUrl()` used in CLI mode. It's designed for single-user, device-local use, so treat a non-loopback bind as a deployment you have to defend, not as a default. See SECURITY.md for the full threat model.

### Why port 7717?
It's uncommon — not used by Scrapy (6800), Chrome DevTools (9222), or common dev servers (3000/5000/8000/8080). Configurable via `--port` or `PAGEHAUL_PORT` env var.

## Comparison

### How does this compare to crawl4ai?
crawl4ai is a Python library with heavier dependencies (34 runtime deps). pagehaul is a single CLI with 8 runtime dependencies, runs on a phone with 2.7GB RAM, and has ~70-120MB idle footprint. crawl4ai requires Python and pip; pagehaul runs in any terminal with Node.js. Note: pagehaul is v0.2.0. See the roadmap.

### How does this compare to firecrawl?
Firecrawl is a cloud-hosted service with API rate limits and pricing tiers. pagehaul runs locally, has no rate limits, and keeps your data on your device. Firecrawl requires an API key and a network connection to their servers. Note: pagehaul is v0.2.0. See the roadmap.

### How does this compare to ScrapingBee?
ScrapingBee costs $49/mo for 5,000 API calls. pagehaul is free and unlimited. ScrapingBee works on any device. pagehaul keeps data local with no latency (localhost). Note: pagehaul is v0.2.0. See the roadmap.

### How does this compare to running Playwright on a server?
Servers have more RAM, faster CPUs, and no battery limits. A server Playwright setup can handle 100+ concurrent scrapes. This handles 1-10. But a server costs $5-50/mo, needs setup, and your data leaves your control. This is free, zero-setup, and private.