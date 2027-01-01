# pagehaul FAQ — Web Scraper, Crawler & MCP Server

## General

### What is pagehaul?
A 4-tier web scraper & crawler CLI with built-in MCP server for AI agents. It runs anywhere — Linux, macOS, Android/Termux, and Windows. Windows is CI-tested, best-effort — not official 1.0 support. It fetches any URL, renders JavaScript if needed, and outputs clean Markdown, HTML, or JSON. 8 runtime dependencies. Zero infrastructure. Free and open source (MIT).

### Why not just use curl or wget?
`curl` and `wget` don't render JavaScript. Over 60% of modern websites require JS execution to display content. Our scraper automatically escalates from HTTP to full browser rendering as needed.

### Why not crawl4ai?
crawl4ai is great but heavier — 34+ runtime dependencies vs pagehaul's 8, requires Python and pip, and needs more RAM. pagehaul installs in seconds, uses ~57MB idle RAM (cold import, measured 2026-11-24), and runs on a phone with 2.7GB RAM. No API keys, no cloud services, no accounts. See the README performance section for benchmarks.

### Do I need an API key?
No. The CLI is free and open source — no API keys, no subscriptions, no accounts. It runs entirely on your device.

### Is pagehaul free?
Yes. pagehaul is free and open source under the MIT license — no paid tier, no API keys, no cloud bill, and no usage limit. It runs entirely on your machine; nothing you scrape is sent to a hosted service. See [LICENSE](../LICENSE) for the full license text.

### Is this legal?
Web scraping legality depends on the target website's terms of service and your jurisdiction. This tool is a developer utility — what you do with it is your responsibility. We do not endorse scraping copyrighted content or bypassing paywalls.

## Installation

### Do I need Chromium?
Not necessarily. pagehaul auto-detects any installed browser — Chromium, Chrome, Firefox, or Edge. If you have a browser installed, pagehaul finds it on the first browser-tier scrape. Chromium is only needed for the "balanced" and "heavy" tiers (JS rendering). Firefox is a lighter alternative (Chromium's balanced tier measured ~587MB; Firefox not separately measured). The "ultralight" and "light" tiers don't need any browser at all.

### Can I choose which browser to use?
Yes. Use `--browser=auto|chromium|chrome|firefox|edge` or export `PAGEHAUL_BROWSER=firefox` in your environment. Default is `auto` — pagehaul picks the best available browser.

### npm install fails
Try:
```bash
pkg install -y nodejs
npm cache clean --force
npm install -g pagehaul
```
If it still fails, check your internet connection and disk space (>500MB free).

### Do I need root?
No. Termux runs in userspace. No root required.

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
LLMs consume Markdown much more efficiently than raw HTML. On the benchmark corpus, Markdown output is 69-82% smaller than raw HTML (median 72%) and citation format 65-82% (median 73%); JSON output saves 39-70% (median 65%). Figures are tracked in benchmark/corpus/README.md and defended by shipped-docs-parity.test.mjs.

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
- `ultralight` tier: minimal battery impact (~94MB RAM, <1s per page)
- `light` tier: negligible impact (~92MB RAM, <1s per page)
- `balanced`/`heavy` tiers: ~587MB (balanced) / ~598MB (heavy) peak tree RSS with Chromium (measured 2026-11-23); latency figures exclude network RTT — ~2s end-to-end on the localhost mock server. Firefox not separately measured.
For extended use, stick to `ultralight`. It handles most pages.

### What about RAM on my 2.7GB device?
- `ultralight` and `light`: safe — ~92-94MB RAM
- `balanced` with Firefox: not separately measured — Chromium's balanced tier is ~587MB.
- `balanced` with Chromium: risky (~587MB). Works if other apps aren't running.
- `heavy` with Chromium: risky (~598MB). Only use for pages that absolutely need it.
No heap cap is applied by default. On low-RAM devices prefer `--tier=ultralight`. Chromium itself runs with a 256MB V8 heap flag. Optionally export `NODE_OPTIONS=--max-old-space-size=512` in your shell — nothing reads it for you. Use `--browser=firefox` on low-end devices.

### Can I run this on a tablet?
Yes. Works on any Android device with Termux. Performance depends on RAM.

## Troubleshooting

### "Unsupported platform: android"
This error no longer occurs with patchright-core, which includes built-in Android platform support. If you see this on an older installation, update to the latest version:
```bash
npm install -g pagehaul@latest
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
Reinstall the latest version:
```bash
npm install -g pagehaul@latest
```
This updates all dependencies. No update script is needed.

## Security

### Is it safe to run npm modules from the internet?
We pin specific versions and audit dependencies before releases. See SECURITY.md for the full threat model.

### Does this send my data anywhere?
No outbound telemetry. Local OTLP JSONL logs and in-memory histograms only — nothing is sent to a third party. By default the only network traffic is the URLs you explicitly provide. Two features make a request of their own, and both are off unless you switch them on: `PAGEHAUL_DNS_OVER_HTTPS=1` (resolves DNS over HTTPS through the configured resolver) and `doctor --online` (probes a target to test reachability). Session, checkpoint, and watch-hash data at rest is unencrypted on disk under `~/.pagehaul/`.

### Can other apps access my scraped data?
There is no disk cache — the cache is a per-process in-memory Map (5-minute TTL, HTTP tiers only). Scraped data never touches disk and vanishes when the process exits.

## HTTP Server

### How do I run the server?
```bash
pagehaul serve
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
crawl4ai is a Python library with heavier dependencies (34 runtime deps). pagehaul is a single CLI with 8 runtime dependencies, runs on a phone with 2.7GB RAM, and has ~92-94MB HTTP-tier footprint (57-66MB idle). crawl4ai requires Python and pip; pagehaul runs in any terminal with Node.js. Note: pagehaul is v0.2.12. See the roadmap. <!-- x-release-please-version -->


### How does this compare to ScrapingBee?
ScrapingBee costs $49/mo for 5,000 API calls. pagehaul is free and unlimited. ScrapingBee works on any device. pagehaul keeps data local with no latency (localhost). Note: pagehaul is v0.2.12. See the roadmap. <!-- x-release-please-version -->

### How does this compare to running Playwright on a server?
Servers have more RAM, faster CPUs, and no battery limits. A server Playwright setup can handle 100+ concurrent scrapes. This handles 1-10. But a server costs $5-50/mo, needs setup, and your data leaves your control. This is free, zero-setup, and private.