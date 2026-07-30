# pagehaul

> **Web scraper that runs on a $5 VPS or Android phone — no cloud API, no account, no data leaves your machine.**

<p align="center">
  <a href="https://www.npmjs.com/package/pagehaul"><img src="https://img.shields.io/npm/v/pagehaul.svg" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/pagehaul"><img src="https://img.shields.io/npm/dm/pagehaul.svg" alt="npm downloads"></a>
  <a href="https://packagephobia.com/result?p=pagehaul"><img src="https://packagephobia.com/badge?p=pagehaul" alt="install size"></a>
  <a href="https://github.com/pandabuild/pagehaul/stargazers"><img src="https://img.shields.io/github/stars/pandabuild/pagehaul?style=social" alt="GitHub stars"></a>
</p>
<p align="center">
  <a href="https://github.com/pandabuild/pagehaul/actions/workflows/ci.yml"><img src="https://github.com/pandabuild/pagehaul/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://codecov.io/gh/pandabuild/pagehaul"><img src="https://codecov.io/gh/pandabuild/pagehaul/branch/main/graph/badge.svg" alt="code coverage"></a>
  <a href="https://securityscorecards.dev"><img src="https://api.scorecard.dev/projects/github.com/pandabuild/pagehaul/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D20.11.0-brightgreen.svg" alt="Node.js"></a>
</p>
<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License: MIT"></a>
</p>

```bash
curl -fsSL https://raw.githubusercontent.com/pandabuild/pagehaul/main/install-verified.sh | bash
```

This downloads `install.sh`, verifies its SHA-256 checksum, then runs it. Prevents supply chain tampering.

<details>
<summary>Manual install (without integrity check)</summary>

```bash
curl -fsSL https://raw.githubusercontent.com/pandabuild/pagehaul/main/install.sh | bash
```

</details>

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

## Quick Start

```bash
# One-line install (VPS, laptop, or phone)
curl -fsSL https://raw.githubusercontent.com/pandabuild/pagehaul/main/install-verified.sh | bash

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
```

---

## How It Works

pagehaul uses a 4-tier system. Each tier trades resource usage for capability:

| Tier | Method | RAM | Time | Best For |
|------|--------|-----|------|----------|
| `ultralight` | impit (TLS fingerprint HTTP) | ~30-50MB | <3s | 70% of pages — static + many JS-heavy |
| `light` | Native fetch() | ~10MB | <2s | Simple static HTML |
| `balanced` | Chromium + patchright stealth | ~200-350MB | 8-15s | JS-rendered pages, Cloudflare sites |
| `heavy` | Chromium full (networkidle) | ~300-450MB | 15-45s | Complex SPAs, auth pages |
| `auto` | Escalates ultralight → heavy | Variable | Variable | Default — best for most cases |

Auto mode tries each tier in order and stops at the first one that passes the quality gate (text density ≥ 40, no login wall, no CAPTCHA).

---

## Configuration

pagehaul loads `scrape.config.json` from your current directory, or `~/.scrape/config.json` as a global default. CLI flags always override config file values.

```bash
# Copy the example to your project
cp scrape.config.json.example scrape.config.json

# Or set up a global default
mkdir -p ~/.scrape && cp scrape.config.json.example ~/.scrape/config.json
```

| Key | Default | Description |
|-----|---------|-------------|
| `tier` | `"auto"` | Default tier: `ultralight`, `light`, `balanced`, `heavy`, `auto` |
| `format` | `"markdown"` | Output format: `markdown`, `html`, `json` |
| `timeout` | `null` | Request timeout in ms (null = 15000 default) |
| `waitUntil` | `null` | Browser wait strategy: `load`, `domcontentloaded`, `networkidle` |
| `proxy` | `null` | Proxy URL: `http://host:port` or `socks5://host:port` |
| `concurrency` | `1` | Max parallel scrapes in batch mode |
| `tierCap` | `null` | Maximum tier for auto mode (e.g., `"balanced"` skips heavy) |
| `noCache` | `false` | Disable disk cache |
| `noRateLimit` | `false` | Disable rate limiting between scrapes |
| `verbose` | `false` | Verbose output |
| `quiet` | `false` | Suppress non-error output |
| `headers` | `[]` | Default headers for all requests |
| `browser` | `"auto"` | Browser choice: `auto`, `chromium`, `chrome`, `firefox`, `edge` |

CLI flags always take precedence:
```bash
pagehaul scrape https://example.com --tier=light --format=json  # overrides config
```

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
curl -fsSL https://raw.githubusercontent.com/pandabuild/pagehaul/main/install.sh | bash
pagehaul serve
```
Fits on a 2.7GB RAM VPS ($5/mo on most providers). The MCP server + HTTP API let AI agents fetch any page.

**On Android / Termux:**
```bash
# Install F-Droid Termux (canonical distribution)
# Then run:
pkg update -y && pkg install -y nodejs
curl -fsSL https://raw.githubusercontent.com/pandabuild/pagehaul/main/install.sh | bash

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
- Chromium (recommended — stealth evasion support)
- Google Chrome (stealth evasion support)
- Firefox (lighter alternative, ~150-250MB)
- Microsoft Edge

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

| Feature | Description |
|---------|-------------|
| **4-tier auto-escalation** | impit (TLS fingerprint HTTP) → fetch() → Chromium+stealth → Chromium full. Stops at first success |
| **TLS-compatible HTTP** | impit TLS fingerprinting + patchright (Playwright fork with stealth) |
| **UA rotation** | 40 real Chrome/Firefox/Edge user agents, random per request |
| **CAPTCHA detection** | Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic CAPTCHA |
| **Proxy rotation** | Round-robin from file or env var, per-URL in batch mode |
| **Custom headers** | `--header` flag (repeatable) for auth tokens, API keys, etc. |
| **Screenshot capture** | `--screenshot` saves full-page PNG for debugging rendered output |
| **Context isolation** | Incognito browser contexts prevent cookie/state leakage between scrapes |
| **Readability extraction** | Mozilla Readability strips nav, ads, sidebars, comments |
| **Markdown output** | turndown converts HTML to clean Markdown for LLM consumption |
| **JSON output** | Structured output with title, excerpt, content, links, metadata |
| **SSRF protection** | Blocks private IPs, validates post-redirect URLs |
| **Login wall detection** | Detects "sign in to continue", "members only", captcha pages |
| **Content scoring** | Text density heuristic (0-100) for quality assessment |
| **Disk cache** | 5-minute TTL, LRU eviction at 100 entries |
| **Rate limiting** | Configurable pacing between scrapes |
| **Error classification** | SSL non-retryable, rate limit backoff, OOM bail |
| **Token budget** | `SCRAPER_MAX_TOKENS` env var truncates markdown output |
| **Link footer** | Deduplicated, resolved URLs appended to markdown |
| **Batch mode** | Process URL lists from a file (continues past failures) |
| **Memory capped** | Node heap limited to 512MB for ~2.7GB RAM devices |
| **Browser auto-detection** | Finds Chrome, Chromium, Firefox, Edge on Linux/macOS |
| **--browser flag** | Explicitly choose browser: `auto|chromium|chrome|firefox|edge` |
| **robots.txt** | Opt-in compliance via `--check-robots`, sitemap fetch via `--sitemap` |
| **Deep crawl** | BFS crawl via `--crawl` — configurable depth, page limit, same-domain scoping |
| **Structured extraction** | Multi-field CSS extraction via `--extract` — field=selector\|attr format |
| **MCP server** | Model Context Protocol over stdio — 4 tools: scrape, crawl, extract, map |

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
│   │   ├── format.mjs          # Output (Readability, Turndown, link footer)
│   │   ├── retry.mjs           # Error handling (classification, rate limit)
│   │   ├── ua.mjs              # UA rotation (40 real browser user agents)
│   │   ├── captcha.mjs         # CAPTCHA detection (reCAPTCHA, hCaptcha, Turnstile)
│   │   ├── config.mjs          # Config file loading (scrape.config.json)
│   │   ├── robots.mjs          # Robots.txt compliance + sitemap parsing
│   │   ├── proxy.mjs           # Proxy list loading + round-robin rotation
│   │   ├── crawl.mjs           # BFS deep crawl engine
│   │   ├── extract.mjs         # Structured CSS extraction
│   │   └── mcp.mjs             # MCP server (stdio, 4 tools)
│   ├── tests/
│   │   ├── scrape.test.mjs       # Core unit tests (SSRF, quality, format, CLI, UA, proxy, robots, CAPTCHA)
│   │   ├── serve.test.mjs        # Server tests (query parsing, CORS, SSRF)
│   │   ├── engine.test.mjs       # Tier engine (autoEscalate, quality gates, CAPTCHA/login/SPA)
│   │   ├── retry.test.mjs        # Retry + rate limit (error classification, backoff, timing)
│   │   ├── cache.test.mjs        # Cache (read/write, TTL, LRU eviction)
│   │   ├── format.test.mjs       # Output (markdown/html/json, selector, front matter, link dedup)
│   │   ├── robots-extra.test.mjs # Sitemap fetch (XML parsing, error handling)
│   │   ├── detect.test.mjs       # Browser detection (PATH, macOS, env overrides)
│   │   ├── mcp.test.mjs          # MCP server (tools/list, tools/call, errors)
│   │   ├── crawl.test.mjs        # BFS crawl engine (depth, dedup, SSRF)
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

## Cloud — Coming Soon

**The power of pagehaul, zero setup.**

Proxy rotation, JavaScript rendering, and structured data extraction — all via a simple API. No browser install, no proxy config, no maintenance.

| Feature | CLI (Free) | Cloud API (Paid) |
|---------|------------|------------------|
| HTTP scraping | ✅ | ✅ |
| Markdown / HTML / JSON output | ✅ | ✅ |
| 4-tier auto-escalation | ✅ | ✅ |
| MCP server | ✅ | ✅ |
| **Proxy rotation** | ✅ `--proxy-list` | ✅ Included |
| **Hosted browser rendering** | ❌ | ✅ No local Chromium needed |
| **Structured data extraction** | ❌ | ✅ Schema-based |
| **Webhook callbacks** | ❌ | ✅ |
| **Usage dashboard** | ❌ | ✅ |

> The CLI will always be free and open source (MIT). The cloud API is an optional hosted service for users who want server-side infrastructure without managing it.

<p align="center">
  <a href="https://pagehaul.dev/cloud">
    <img src="https://img.shields.io/badge/Join_the_Waitlist-0d1117?style=for-the-badge&logo=github&labelColor=0d1117&color=58a6ff&label=Join+the+Waitlist" alt="Join the Waitlist" />
  </a>
</p>

---

## Links

- **Pagehaul Cloud**: [pagehaul.dev/cloud](https://pagehaul.dev/cloud) — Join the waitlist
- **Android App** (coming soon): Native app with the same engine — no Termux needed.
- **GitHub Issues**: [Report bugs](https://github.com/pandabuild/pagehaul/issues)
- **Discussions**: [Ask questions](https://github.com/pandabuild/pagehaul/discussions)
