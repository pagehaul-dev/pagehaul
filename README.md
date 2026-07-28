# pagehaul

[![CI](https://github.com/light-0x01/pagehaul/actions/workflows/ci.yml/badge.svg)](https://github.com/light-0x01/pagehaul/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/pagehaul.svg)](https://www.npmjs.com/package/pagehaul)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![Downloads](https://img.shields.io/npm/dm/pagehaul)](https://www.npmjs.com/package/pagehaul)
[![Coverage](https://codecov.io/gh/light-0x01/pagehaul/branch/main/graph/badge.svg)](https://codecov.io/gh/light-0x01/pagehaul)

> **Lightweight web scraper for AI agents and servers. Runs on Linux, macOS, and Android (Termux).**

7 runtime dependencies, ~10-50MB idle RAM, MIT license. 4-tier auto-escalation from HTTP to browser, as needed.

```bash
curl -fsSL https://raw.githubusercontent.com/light-0x01/pagehaul/main/install-verified.sh | bash
```

This downloads `install.sh`, verifies its SHA-256 checksum, then runs it. Prevents supply chain tampering.

<details>
<summary>Manual install (without integrity check)</summary>

```bash
curl -fsSL https://raw.githubusercontent.com/light-0x01/pagehaul/main/install.sh | bash
```

</details>

### npm

```bash
npm install -g pagehaul
```

Or try it directly with npx (no install needed):

```bash
npx pagehaul scrape https://example.com
```

Then:

```bash
pagehaul scrape https://example.com --tier=auto --format=markdown
```

<details>
<summary>Example output</summary>

```markdown
# Example Domain

This domain is for use in illustrative examples in documents. You may use this
domain in literature without prior coordination or asking for permission.

More information... [https://www.iana.org/domains/example](https://www.iana.org/domains/example)
```

</details>

**New here?** See the [QUICKSTART.md](QUICKSTART.md) — your first scrape in 30 seconds.

---

## Why pagehaul

|                       | pagehaul                                           |
| --------------------- | -------------------------------------------------- |
| **Minimum RAM**       | 2.7 GB (includes OS)                               |
| **Dependencies**      | 7 npm packages                                     |
| **License**           | MIT                                                |
| **Scraping tiers**    | 4-tier auto-escalation (HTTP → browser, as needed) |
| **Agent integration** | MCP server + HTTP API                              |
| **Deploy targets**    | Linux, macOS, Termux/Android                       |

- **7 runtime dependencies** — installs in seconds
- **~10-50MB idle** — HTTP tiers handle most pages, no browser needed
- **Runs anywhere** — $5 VPS, laptop, or Termux/Android
- **Clean Markdown output** — LLM-ready Markdown vs raw HTML
- **MIT license** — no copyleft restrictions
- **Private** — no API keys, no subscriptions, no data leaves your machine

---

## Comparison

| Feature | pagehaul | Firecrawl | Scrapling | Crawlee |
| ------- | -------- | --------- | --------- | ------- |
| **Runtime** | Node.js | Cloud API / self-host | Python | Node.js |
| **Min RAM** | 2.7 GB | Cloud / 4 GB self-host | ~500 MB | ~1 GB |
| **Dependencies** | 7 | 4–5 (SDK) | 6–11 | 14 (`@crawlee/*`) |
| **Proxy support** | ✅ Built-in + env vars | ✅ Cloud only / DIY self-host | ✅ Built-in rotator | ✅ Built-in rotation |
| **License** | MIT | AGPL-3.0 (core) | BSD-3-Clause | Apache-2.0 |
| **Browser tiers** | ✅ Chromium + stealth | ✅ Cloud browser | ✅ Playwright | ✅ Playwright |
| **MCP server** | ✅ Built-in | ❌ | ❌ | ❌ |
| **Runs on phone** | ✅ Termux | ❌ | ❌ | ❌ |
| **Offline capable** | ✅ | ❌ | ✅ | ✅ |
| **Price** | Free forever | Freemium (1K credits/mo) | Free | Free |

**Key difference:** pagehaul is the only scraper that runs on a $5 VPS or Android phone with a built-in MCP server — no cloud API required, no account needed, no data leaves your machine.

---

## Quick Start

```bash
# One-line install (VPS, laptop, or phone)
curl -fsSL https://raw.githubusercontent.com/light-0x01/pagehaul/main/install-verified.sh | bash

# Scrape a page (auto-detect tier, Markdown output)
pagehaul scrape https://httpbin.org/html

# Specify tier and format
pagehaul scrape https://example.com --tier=ultralight --format=json

# Save to file
pagehaul scrape https://example.com --out=page.md

# Deep crawl a site (BFS, outputs JSONL)
pagehaul crawl https://example.com --crawl-depth=3 --crawl-max-pages=100

# Extract structured data (CSS selectors)
pagehaul extract https://example.com --extract='title=h1|text,price=.price|text'

# Process a list of URLs
pagehaul scrape --batch urls.txt

# Rotate proxies in batch mode
pagehaul scrape --batch urls.txt --proxy-list=proxies.txt

# Choose a specific browser
pagehaul scrape https://example.com --browser=firefox

# Screenshot the rendered page (Chromium tiers)
pagehaul scrape https://example.com --screenshot

# Check your environment
pagehaul doctor

# Show resolved configuration
pagehaul config

# Generate shell completions
pagehaul completion bash >> ~/.bashrc
pagehaul completion zsh > ~/.zfunc/_pagehaul
pagehaul completion fish > ~/.config/fish/completions/pagehaul.fish

# Create a default config file
pagehaul init
```

---

## How It Works

pagehaul uses a 4-tier system. Each tier trades resource usage for capability:

| Tier            | Method                               | RAM        | Time     | Best For                              |
| --------------- | ------------------------------------ | ---------- | -------- | ------------------------------------- |
| ⚡ `ultralight` | impit (TLS fingerprint HTTP)         | ~30-50MB   | <3s      | 70% of pages — static + many JS-heavy |
| 🟢 `light`      | Native fetch()                       | ~10MB      | <2s      | Simple static HTML                    |
| 🟡 `balanced`   | Chromium + patchright stealth        | ~200-350MB | 8-15s    | JS-rendered pages, Cloudflare sites   |
| 🔴 `heavy`      | Chromium full (networkidle)          | ~300-450MB | 15-45s   | Complex SPAs, auth pages              |
| 🔄 `auto`       | Escalates ultralight → heavy         | Variable   | Variable | Default — best for most cases         |

Auto mode tries each tier in order and stops at the first one that passes the quality gate (text density ≥ 40, no login wall, no CAPTCHA).

---

## API Reference

Import from `pagehaul` for programmatic use (16 exports):

```js
import {
  scrapeUrl,
  crawl,
  autoEscalate,
  formatOutput,
  fetchAndExtract,
  extractStructured,
  parseExtractSpec,
  validateUrl,
  redactUrl,
  stripUrlCredentials,
  validatePath,
  clearDnsCache,
  fetchSitemap,
  detectWaf,
  getRetryCount,
  VERSION,
} from "pagehaul";
```

### scrapeUrl

```js
await scrapeUrl(url, tier, format, { selector? })
```

Scrape a single URL through the tier engine. Returns formatted output (markdown, HTML, or JSON).

| Param      | Type     | Description                                           |
| ---------- | -------- | ----------------------------------------------------- |
| `url`      | `string` | Target URL                                            |
| `tier`     | `string` | `ultralight`, `light`, `balanced`, `heavy`, or `auto` |
| `format`   | `string` | `markdown`, `html`, or `json`                         |
| `selector` | `string` | Optional CSS selector for JSON extraction             |

### crawl

```js
for await (const result of crawl(seedUrl, opts)) { ... }
```

BFS crawl starting from `seedUrl`. Yields `{ url, html, format }` per page.

| Param                 | Type       | Default      | Description                     |
| --------------------- | ---------- | ------------ | ------------------------------- |
| `seedUrl`             | `string`   | —            | Starting URL                    |
| `opts.depth`          | `number`   | `1`          | Max link depth                  |
| `opts.maxPages`       | `number`   | `10`         | Max pages to crawl              |
| `opts.allowedDomains` | `string[]` | `[hostname]` | Restrict crawl to these domains |
| `opts.tier`           | `string`   | `auto`       | Fetch tier per page             |
| `opts.format`         | `string`   | `markdown`   | Output format                   |

### autoEscalate

```js
const html = await autoEscalate(url, options, { log?, maxTierIdx? })
```

Try tiers in order (ultralight → heavy), stop at first that passes the quality gate. Returns raw HTML.

### fetchAndExtract

```js
const data = await fetchAndExtract(url, spec, { timeout? })
```

Fetch URL via HTTP tiers + extract structured fields. Returns `{ fields, meta }`.

### extractStructured / parseExtractSpec

```js
const plan = parseExtractSpec("title=h1|text, price=.price|text");
const data = extractStructured(html, "title=h1|text", url);
```

Parse a spec string into field definitions, then extract from HTML via CSS selectors.

### formatOutput

```js
const output = formatOutput(html, url, format, { selector?, showMetadata? })
```

Convert raw HTML to `markdown`, `html`, or `json` output.

### validateUrl / redactUrl / clearDnsCache

```js
const ok = await validateUrl(url); // SSRF-safe URL check
const safe = redactUrl(url); // Strip tokens/creds for logging
clearDnsCache(); // Reset cached DNS lookups
```

### fetchSitemap

```js
const urls = await fetchSitemap(url);
```

Fetch and parse `robots.txt` sitemap entries. Returns array of discovered URLs.

### getRetryCount / VERSION

```js
const retries = getRetryCount("balanced"); // Returns 1 for browser tiers, 2 for HTTP
console.log(VERSION); // '1.6.0'
```

---

## Configuration

pagehaul loads `scrape.config.json` from your current directory, or `~/.scrape/config.json` as a global default. CLI flags always override config file values.

```bash
# Copy the example to your project
cp scrape.config.json.example scrape.config.json

# Or set up a global default
mkdir -p ~/.scrape && cp scrape.config.json.example ~/.scrape/config.json
```

| Key           | Default      | Description                                                      |
| ------------- | ------------ | ---------------------------------------------------------------- |
| `tier`        | `"auto"`     | Default tier: `ultralight`, `light`, `balanced`, `heavy`, `auto` |
| `format`      | `"markdown"` | Output format: `markdown`, `html`, `json`                        |
| `timeout`     | `null`       | Request timeout in ms (null = 15000 default)                     |
| `waitUntil`   | `null`       | Browser wait strategy: `load`, `domcontentloaded`, `networkidle` |
| `proxy`       | `null`       | Proxy URL: `http://host:port` or `socks5://host:port`            |
| `concurrency` | `1`          | Max parallel scrapes in batch mode                               |
| `tierCap`     | `null`       | Maximum tier for auto mode (e.g., `"balanced"` skips heavy)      |
| `noCache`     | `false`      | Disable disk cache                                               |
| `noRateLimit` | `false`      | Disable rate limiting between scrapes                            |
| `verbose`     | `false`      | Verbose output                                                   |
| `quiet`       | `false`      | Suppress non-error output                                        |
| `headers`     | `[]`         | Default headers for all requests                                 |
| `browser`     | `"auto"`     | Browser choice: `auto`, `chromium`, `chrome`, `firefox`, `edge`  |

### Example Configuration

Create `scrape.config.json` in your project root:

```json
{
  "tier": "auto",
  "format": "markdown",
  "timeout": null,
  "waitUntil": null,
  "proxy": null,
  "concurrency": 1,
  "tierCap": null,
  "noCache": false,
  "noRateLimit": false,
  "verbose": false,
  "quiet": false,
  "headers": [],
  "browser": "auto"
}
```

See [`scrape.config.json.example`](src/scrape.config.json.example) for all available options.

CLI flags always take precedence:

```bash
pagehaul scrape https://example.com --tier=light --format=json  # overrides config
```

---

## Proxy Support

pagehaul is proxy-ready out of the box. HTTP tiers use your system proxy automatically — no config needed if your environment already has `HTTP_PROXY` set.

### Environment Variables

pagehaul reads standard proxy env vars (lowercase and UPPERCASE both work):

| Variable | Example |
| -------- | ------- |
| `HTTP_PROXY` | `http://user:pass@proxy.example.com:8080` |
| `HTTPS_PROXY` | `http://proxy.example.com:8080` |
| `ALL_PROXY` | `socks5://localhost:1080` |
| `NO_PROXY` | `localhost,127.0.0.1,.internal.corp` |

**NO_PROXY matching:** Bare entries (e.g. `example.com`) match the host and its subdomains. Leading-dot entries (e.g. `.example.com`) match subdomains only.

### CLI Flags

```bash
# Single proxy
pagehaul scrape https://example.com --proxy=http://proxy:8080

# Proxy list (round-robin rotation)
pagehaul scrape --batch urls.txt --proxy-list=proxies.txt

# Rotation strategies
pagehaul scrape --batch urls.txt --proxy-list=proxies.txt --proxy-strategy=random
```

**Precedence:** `--proxy` flag → `HTTP_PROXY` env → config file `proxy` key → no proxy (direct).

### Supported Protocols

| Protocol | Tier Support | Notes |
| -------- | ------------ | ----- |
| `http://` | All tiers | Full support |
| `https://` | All tiers | Full support |
| `socks5://` | Light tier | Via undici ProxyAgent |

---

## Output Formats

```bash
--format=markdown   # Clean Markdown via readability + turndown (DEFAULT)
--format=html       # Cleaned HTML (scripts, styles, nav removed)
--format=json       # Structured: title, excerpt, content, links, metadata
```

---

## For AI Agents (Claude Code / Codex / Cline)

**Option 1: MCP server (recommended)** — native tool integration for Claude, Cline, Codex, and Windsurf

MCP (Model Context Protocol) is the open standard for connecting AI agents to tools. Add one line to your MCP config and your agent can scrape, crawl, extract structured data, and map sitemaps — no HTTP server, no process management, no curl syntax.

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "node",
      "args": ["/home/user/scrape/src/lib/mcp.mjs"]
    }
  }
}
```

The MCP server provides 4 tools: `scrape`, `crawl`, `extract`, and `map`.

| Tool      | Description                                    | Key Parameters                                        |
| --------- | ---------------------------------------------- | ----------------------------------------------------- |
| `scrape`  | Fetch a URL and return Markdown, HTML, or JSON | `url`, `tier`, `format`, `selector`                   |
| `crawl`   | BFS crawl from a seed URL (JSONL output)       | `url`, `depth`, `maxPages`, `delay`, `tier`, `format` |
| `extract` | Extract structured data via CSS selectors      | `url`, `extract` (field=selector\|attr)               |
| `map`     | Discover URLs from sitemap.xml                 | `url`                                                 |

**Option 2: HTTP server** — for custom integrations and non-MCP agents

```bash
# Start the server (runs in background)
pagehaul serve &

# Agent calls the server via HTTP
curl "http://localhost:7717/scrape?url=https://example.com"
curl "http://localhost:7717/scrape?url=https://example.com&tier=light&format=json"
curl "http://localhost:7717/scrape?url=https://example.com&selector=article"
curl "http://localhost:7717/crawl?url=https://example.com&depth=3&maxPages=100"
curl "http://localhost:7717/extract?url=https://example.com&extract=title=h1|text,price=.price|text"
```

**Option 3: Terminal call** — for scripts and automation

```bash
terminal("pagehaul scrape https://example.com --tier=auto --format=markdown", timeout=60)
```

---

## Deploy Anywhere

pagehaul runs on anything with Node.js — a $5 VPS, your laptop, or an Android phone.

**On Linux VPS:**

```bash
curl -fsSL https://raw.githubusercontent.com/light-0x01/pagehaul/main/install.sh | bash
pagehaul serve
```

Fits on a 2.7GB RAM VPS ($5/mo on most providers). The MCP server + HTTP API let AI agents fetch any page.

**On Android / Termux:**

```bash
# Install F-Droid Termux (canonical distribution)
# Then run:
pkg update -y && pkg install -y nodejs
curl -fsSL https://raw.githubusercontent.com/light-0x01/pagehaul/main/install.sh | bash

# Lite profile recommended for most phones (HTTP-only, ~10-50MB RAM)
# Full profile needs Chromium: pkg install -y x11-repo chromium

# Start scraping
source ~/.bashrc
pagehaul scrape https://example.com
```

HTTP tiers use ~10-50MB RAM, auto-detects your installed browser, memory-capped at 512MB. Zero cloud dependency — works offline on cached content. See [docs/CROSS-DEVICE.md](docs/CROSS-DEVICE.md) for device-specific notes.

---

## Browser Support

pagehaul auto-detects installed browsers at startup:

```bash
[config] Browser: Google Chrome (/usr/bin/google-chrome-stable) 🟡
[config] Stealth: available (patchright)
[config] Tiers: ultralight ⚡ | light 🟢 | balanced 🟡 | heavy 🔴
```

**Supported browsers:**

- 🟡 Chromium (recommended — stealth evasion support)
- 🟡 Google Chrome (stealth evasion support)
- 🟢 Firefox (lighter alternative, ~150-250MB)
- 🟡 Microsoft Edge

**Choose a specific browser:**

```bash
pagehaul scrape https://example.com --browser=firefox
```

**No browser found?**

```
[config] WARNING: No browser found. Balanced/heavy tiers unavailable.
         Install Chromium or set CHROMIUM_PATH in .env
```

---

## Features

| Feature                         | Description                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| **4-tier auto-escalation**      | impit (TLS fingerprint HTTP) → fetch() → Chromium+stealth → Chromium full. Stops at first success |
| **TLS-compatible HTTP**         | impit TLS fingerprinting + patchright-core                                                         |
| **UA rotation**                 | 40 real Chrome/Firefox/Edge user agents, random per request                                       |
| **CAPTCHA detection**           | Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic CAPTCHA                                |
| **Cloudflare Turnstile solver** | `--solve-cf` attempts to solve Cloudflare challenges (browser tiers, best-effort)                 |
| **Proxy rotation**              | Round-robin, random, or weighted strategies via `--proxy-strategy`                                |
| **Custom headers**              | `--header` flag (repeatable) for auth tokens, API keys, etc.                                      |
| **Screenshot capture**          | `--screenshot` saves full-page PNG for debugging rendered output                                  |
| **Context isolation**           | Incognito browser contexts prevent cookie/state leakage between scrapes                           |
| **Persistent sessions**         | `--session=<name>` preserves cookies/login state across scrapes                                   |
| **WebRTC leak prevention**      | `--block-webrtc` disables WebRTC to prevent real IP exposure (browser tiers)                      |
| **Canvas fingerprint noise**    | `--canvas-noise` injects random noise to reduce cross-site fingerprinting                         |
| **Google referer spoofing**     | `--google-search` sends Google referer on HTTP tiers to bypass referer-checking anti-bot          |
| **Ad/tracker blocking**         | `--block-ads` blocks ~300 known ad/tracker domains (HTTP tiers)                                   |
| **Readability extraction**      | Mozilla Readability strips nav, ads, sidebars, comments                                           |
| **Markdown output**             | turndown converts HTML to clean Markdown for LLM consumption                                      |
| **JSON output**                 | Structured output with title, excerpt, content, links, metadata                                   |
| **SSRF protection**             | Blocks private IPs, validates post-redirect URLs                                                  |
| **Login wall detection**        | Detects "sign in to continue", "members only", captcha pages                                      |
| **Content scoring**             | Text density heuristic (0-100) for quality assessment                                             |
| **Disk cache**                  | 5-minute TTL, LRU eviction at 100 entries                                                         |
| **Rate limiting**               | Configurable pacing between scrapes                                                               |
| **Error classification**        | SSL non-retryable, rate limit backoff, OOM bail                                                   |
| **Token budget**                | `SCRAPER_MAX_TOKENS` env var truncates markdown output                                            |
| **Link footer**                 | Deduplicated, resolved URLs appended to markdown                                                  |
| **Batch mode**                  | Process URL lists from a file (continues past failures)                                           |
| **Memory capped**               | Node heap limited to 512MB for ~2.7GB RAM devices                                                 |
| **Browser auto-detection**      | Finds Chrome, Chromium, Firefox, Edge on Linux/macOS                                              |
| **--browser flag**              | Explicitly choose browser: `auto                                                                  | chromium | chrome | firefox | edge` |
| **robots.txt**                  | Opt-in compliance via `--check-robots`, sitemap fetch via `--sitemap`                             |
| **Deep crawl**                  | BFS crawl via `--crawl` — configurable depth, page limit, same-domain scoping                     |
| **Crawl checkpoints**           | `--checkpoint` saves/resumes crawl state across restarts                                          |
| **Mixed-mode routing**          | `--tier-hint` maps domains to max tiers for crawl mixed-mode routing                              |
| **Per-domain throttling**       | `--throttle` and `--max-concurrent` for crawl rate limiting                                       |
| **Structured extraction**       | Multi-field CSS extraction via `--extract` — field=selector\|attr format                          |
| **MCP server**                  | Model Context Protocol over stdio — 4 tools: scrape, crawl, extract, map                          |
| **Shell completions**           | bash, zsh, fish completions via `pagehaul completion <shell>`                                     |
| **Environment diagnostics**     | `pagehaul doctor` — checks Node.js, config, browser, network, RAM, SSRF                           |
| **Config management**           | `pagehaul config` — show resolved config; `pagehaul init` — create defaults                       |
| **ANSI color help**             | Colored `--help` output (respects NO_COLOR.org standard)                                          |

---

## Project Structure

```
pagehaul/
├── install.sh                  # One-line installer (interactive profile + browser selection)
├── .devcontainer/devcontainer.json  # Desktop dev container (Node 24 + Chromium)
├── .node-version               # Pinned Node version
├── scripts/
│   ├── scrape.sh               # Shell wrapper (sources .env, calls scrape.mjs)
│   └── update.sh               # Maintenance + verify
├── src/
│   ├── scrape.mjs              # Entry point: CLI, dispatch, auto-scrape, batch
│   ├── serve.mjs               # HTTP server mode (scrape serve)
│   ├── lib/
│   │   ├── detect.mjs          # Browser detection (auto-detect Chrome/Firefox/Chromium/Edge)
│   │   ├── engine.mjs          # Shared tier engine (auto-escalation, tier selection)
│   │   ├── ssrf.mjs            # SSRF protection (validateUrl, validateFinalUrl)
│   │   ├── quality.mjs         # Content quality (score, login wall, CAPTCHA, quality gate)
│   │   ├── cache.mjs           # Disk cache (LRU, 100 entries, 5min TTL)
│   │   ├── fetch.mjs           # All 4 tiers (impit, fetch, Chromium/Firefox)
│   │   ├── browser.mjs         # Browser automation (Playwright launcher, page setup, navigation)
│   │   ├── browser-pool.mjs    # Browser pool for batch mode (reuses Chromium with incognito contexts)
│   │   ├── format.mjs          # Output (Readability, Turndown, link footer)
│   │   ├── retry.mjs           # Error handling (classification, rate limit)
│   │   ├── ua.mjs              # UA rotation (40 real browser user agents)
│   │   ├── captcha.mjs         # CAPTCHA detection (reCAPTCHA, hCaptcha, Turnstile)
│   │   ├── config.mjs          # Config file loading (scrape.config.json)
│   │   ├── doctor.mjs          # Environment diagnostics (Node, config, browser, network, RAM)
│   │   ├── completions.mjs     # Shell completion generators (bash, zsh, fish)
│   │   ├── args.mjs            # CLI argument parsing (--key=value flags, color help)
│   │   ├── robots.mjs          # Robots.txt compliance + sitemap parsing
│   │   ├── proxy.mjs           # Proxy list loading + round-robin rotation
│   │   ├── crawl.mjs           # BFS deep crawl engine (mixed-mode routing, throttling, checkpoints)
│   │   ├── extract.mjs         # Structured CSS extraction
│   │   ├── checkpoint.mjs      # Checkpoint/resume for long-running crawls
│   │   ├── session.mjs         # Persistent browser sessions (Playwright userDataDir)
│   │   ├── turnstile.mjs       # Cloudflare Turnstile/interstitial solver
│   │   ├── index.mjs           # Programmatic API exports (library entry point)
│   │   ├── version.mjs         # Version constant
│   │   └── mcp.mjs             # MCP server (stdio, 4 tools)
│   ├── tests/
│   │   ├── scrape.test.mjs       # Residual (split into per-module files below)
│   │   ├── ssrf.test.mjs         # SSRF validation, URL redaction
│   │   ├── quality.test.mjs      # Content quality, CAPTCHA detection
│   │   ├── format-extract.test.mjs # HTML cleaning, markdown, metadata, extract
│   │   ├── ua-proxy.test.mjs     # User-agent rotation, proxy list
│   │   ├── args-config.test.mjs  # CLI args, config parsing, path traversal
│   │   ├── cache-robots.test.mjs # Cache keys, URL normalization, robots.txt
│   │   ├── serve.test.mjs        # Server tests (query parsing, CORS, SSRF)
│   │   ├── engine.test.mjs       # Tier engine (autoEscalate, quality gates, CAPTCHA/login/SPA)
│   │   ├── retry.test.mjs        # Retry + rate limit (error classification, backoff, timing)
│   │   ├── cache.test.mjs        # Cache (read/write, TTL, LRU eviction)
│   │   ├── format.test.mjs       # Output (markdown/html/json, selector, front matter, link dedup)
│   │   ├── robots-extra.test.mjs # Sitemap fetch (XML parsing, error handling)
│   │   ├── detect.test.mjs       # Browser detection (PATH, macOS, env overrides)
│   │   ├── mcp.test.mjs          # MCP server (tools/list, tools/call, errors)
│   │   ├── crawl.test.mjs        # BFS crawl engine (depth, dedup, SSRF)
│   │   ├── integration-crawl.test.mjs # Integration: checkpoints, tier routing, throttling, sessions, proxy
│   └── package.json            # Dependencies
├── LICENSE                     # MIT
├── README.md                   # This file
├── QUICKSTART.md               # 10-step first-time user guide
├── TESTING.md                  # Test matrix and procedures
├── SECURITY.md                 # Security considerations
├── CONTRIBUTING.md             # How to contribute
├── CHANGELOG.md                # Version history
└── docs/
    ├── ARCHITECTURE.md         # System design documentation
    ├── FAQ.md                  # Frequently asked questions
    ├── TROUBLESHOOTING.md      # Common issues and fixes
    ├── ADVANCED-USAGE.md       # Custom configurations
    └── CROSS-DEVICE.md         # Device compatibility notes
```

---

## Responsible Use

This tool fetches URLs you provide. Users are responsible for complying with website terms and applicable laws.

---

## License

MIT — see [LICENSE](LICENSE) for full terms.

---

## ☁️ Pagehaul Cloud — Coming Soon

**The power of pagehaul, zero setup.**

Proxy rotation, JavaScript rendering, and structured data extraction — all via a simple API. No browser install, no proxy config, no maintenance.

| Feature                        | CLI (Free) | Cloud API (Paid)            |
| ------------------------------ | ---------- | --------------------------- |
| HTTP scraping                  | ✅         | ✅                          |
| Markdown / HTML / JSON output  | ✅         | ✅                          |
| 4-tier auto-escalation         | ✅         | ✅                          |
| MCP server                     | ✅         | ✅                          |
| **Proxy rotation**             | ❌         | ✅ Included                 |
| **Hosted browser rendering**   | ❌         | ✅ No local Chromium needed |
| **Structured data extraction** | ❌         | ✅ Schema-based             |
| **Webhook callbacks**          | ❌         | ✅                          |
| **Usage dashboard**            | ❌         | ✅                          |

> 💡 **The CLI will always be free and open source (MIT).** The cloud API is an optional hosted service for users who want server-side infrastructure without managing it.

<p align="center">
  <a href="https://pagehaul.dev/cloud">
    <img src="https://img.shields.io/badge/Join_the_Waitlist-0d1117?style=for-the-badge&logo=github&labelColor=0d1117&color=58a6ff&label=Join+the+Waitlist" alt="Join the Waitlist" />
  </a>
</p>

---

## Sponsors

Sponsor pagehaul to keep it free, MIT, and maintained.

| Tier | Perks |
| ---- | ----- |
| ☕ **Coffee** | Name in README |
| 🚀 **Backer** | Name + logo in README |
| ⭐ **Sponsor** | Name + logo + priority issue support |
| 🏢 **Enterprise** | Custom integrations, dedicated support, SLA |

<p align="center">
  <a href="https://github.com/sponsors/light-0x01">
    <img src="https://img.shields.io/badge/Sponsor_on_GitHub-ea4aaa?style=for-the-badge&logo=github-sponsors&logoColor=white" alt="Sponsor pagehaul on GitHub" />
  </a>
</p>

---

## Links

- **Pagehaul Cloud**: [pagehaul.dev/cloud](https://pagehaul.dev/cloud) — Join the waitlist
- **Android App** (coming soon): Native app with the same engine — no Termux needed.
- **GitHub Issues**: [Report bugs](https://github.com/light-0x01/pagehaul/issues)
- **Discussions**: [Ask questions](https://github.com/light-0x01/pagehaul/discussions)
- [Contributing](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
