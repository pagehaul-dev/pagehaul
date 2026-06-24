# pagehaul

> **Lightweight web scraper CLI — runs anywhere, even on your phone**

Scrape any website from your terminal. Outputs clean Markdown for LLMs. 8 dependencies. Zero infrastructure. Free and private.

```bash
curl -fsSL https://raw.githubusercontent.com/YOURNAME/pagehaul/main/install.sh | bash
```

Then:
```bash
pagehaul https://example.com --tier=auto --format=markdown
```

**New here?** See the [QUICKSTART.md](QUICKSTART.md) — 10 steps from zero to your first scrape.

---

## Why pagehaul

- **Cross-platform** — Linux, macOS, Termux/Android. One command to install.
- **8 dependencies** vs 33-50+ for alternatives
- **0MB idle** — HTTP tiers handle 70% of pages, no browser needed
- **Free & private** — no API keys, no subscriptions, no data leaves your machine
- **Clean Markdown output** — LLM-ready, 5-10x token savings vs raw HTML
- **HTTP server mode** — agents call `GET http://localhost:7717/scrape?url=...`

---

## Quick Start

```bash
# One-line install
curl -fsSL https://raw.githubusercontent.com/YOURNAME/pagehaul/main/install.sh | bash

# Scrape a page (auto-detect tier, Markdown output)
pagehaul https://httpbin.org/html

# Specify tier and format
pagehaul https://example.com --tier=ultralight --format=json

# Save to file
pagehaul https://example.com --out=page.md

# Process a list of URLs
pagehaul --batch urls.txt

# Rotate proxies in batch mode
pagehaul --batch urls.txt --proxy-list=proxies.txt

# Choose a specific browser
pagehaul https://example.com --browser=firefox

# Screenshot the rendered page (Chromium tiers)
pagehaul https://example.com --screenshot
```

---

## How It Works

pagehaul uses a 4-tier system. Each tier trades resource usage for capability:

| Tier | Method | RAM | Time | Best For |
|------|--------|-----|------|----------|
| ⚡ `ultralight` | got-scraping (anti-detection HTTP) | ~30MB | <3s | 70% of pages — static + many JS-heavy |
| 🟢 `light` | Native fetch() | ~0MB | <2s | Simple static HTML |
| 🟡 `balanced` | Chromium + puppeteer-extra stealth | ~200MB | 8-15s | JS-rendered pages, Cloudflare sites |
| 🔴 `heavy` | Chromium full (networkidle) | ~350MB | 15-45s | Complex SPAs, auth pages |
| 🔄 `auto` | Escalates ultralight → heavy | Variable | Variable | Default — best for most cases |

Auto mode tries each tier in order and stops at the first one that passes the quality gate (text density ≥ 40, no login wall, no CAPTCHA).

---

## Output Formats

```bash
--format=markdown   # Clean Markdown via readability + turndown (DEFAULT)
--format=html       # Cleaned HTML (scripts, styles, nav removed)
--format=json       # Structured: title, excerpt, content, links, metadata
```

---

## For AI Agents (Hermes / Claude Code / Codex)

**Option 1: HTTP server (recommended for agents)**
```bash
# Start the server (runs in background)
pagehaul serve &

# Agent calls the server via HTTP — no CLI syntax needed
curl "http://localhost:7717/scrape?url=https://example.com"
curl "http://localhost:7717/scrape?url=https://example.com&tier=light&format=json"
curl "http://localhost:7717/scrape?url=https://example.com&selector=article"
```

**Option 2: Terminal call (direct CLI)**
```bash
# In your agent, call the scraper via terminal:
terminal("pagehaul https://example.com --tier=auto --format=markdown", timeout=60)

# Or save and read:
terminal("scrape https://example.com --out=/tmp/page.md", timeout=30)
read_file("/tmp/page.md")
```

---

## On Android / Termux

Running AI agents on your phone? pagehaul gives them web access. Hermes, Claude Code, Codex — call `scrape serve` and your agents can read any page. No cloud, no API keys, no rate limits.

```bash
# Install in Termux
curl -fsSL https://raw.githubusercontent.com/YOURNAME/pagehaul/main/install.sh | bash

# Start scraping — works on devices with as little as 2.7GB RAM
pagehaul https://example.com
```

**Why Termux users love pagehaul:**
- HTTP-only tiers use ~5MB RAM — your phone stays usable
- Zero cloud dependency — works offline on cached content
- Auto-detects your installed browser (Chrome, Firefox) or installs Chromium
- Memory-capped at 512MB — won't OOM kill your other apps

---

## Browser Support

pagehaul auto-detects installed browsers at startup:

```bash
[config] Browser: Google Chrome (/usr/bin/google-chrome-stable) 🟡
[config] Stealth: available (puppeteer-extra)
[config] Tiers: ultralight ⚡ | light 🟢 | balanced 🟡 | heavy 🔴
```

**Supported browsers:**
- 🟡 Chromium (recommended — stealth plugin support)
- 🟡 Google Chrome (stealth plugin support)
- 🟢 Firefox (lighter alternative, ~150-250MB)
- 🟡 Microsoft Edge

**Choose a specific browser:**
```bash
pagehaul https://example.com --browser=firefox
```

**No browser found?**
```
[config] WARNING: No browser found. Balanced/heavy tiers unavailable.
         Install Chromium or set CHROMIUM_PATH in .env
```

---

## pagehaul vs crawl4ai vs firecrawl

| | pagehaul | crawl4ai | firecrawl |
|---|---|---|---|
| **Dependencies** | 8 npm packages | 33 Python packages | 50+ npm + Docker |
| **Install size** | 5-60 MB | 1.4 GB (Docker) | 3-4 GB (5 containers) |
| **Min RAM** | 2.7 GB | 4 GB | 8 GB |
| **Idle RAM** | 0 MB (HTTP tiers) | 300 MB | 500 MB |
| **Browser strategy** | On-demand, auto-escalate | Always-on pool | Always-on pool |
| **External services** | None | Redis | Redis + RabbitMQ + PostgreSQL |
| **Mobile support** | ✅ Android/Termux | ❌ | ❌ |
| **License** | MIT | Apache-2.0 | AGPL-3.0 |

---

## Features

| Feature | Description |
|---------|-------------|
| **4-tier auto-escalation** | got-scraping → fetch() → Chromium+stealth → Chromium full. Stops at first success |
| **Anti-detection** | got-scraping TLS/header randomization + puppeteer-extra stealth plugin |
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

---

## Project Structure

```
pagehaul/
├── install.sh                  # One-line installer (interactive profile + browser selection)
├── .devcontainer/devcontainer.json  # Desktop dev container (Node 24 + Chromium)
├── .node-version               # Pinned Node version
├── scripts/
│   ├── scrape.sh               # Shell wrapper (sources .env, calls scrape.mjs)
│   ├── patch-playwright.sh     # Android platform fix re-application
│   └── update.sh               # Maintenance + re-patch + verify
├── src/
│   ├── scrape.mjs              # Entry point: CLI, dispatch, auto-scrape, batch
│   ├── serve.mjs               # HTTP server mode (scrape serve)
│   ├── lib/
│   │   ├── detect.mjs          # Browser detection (auto-detect Chrome/Firefox/Chromium/Edge)
│   │   ├── engine.mjs          # Shared tier engine (auto-escalation, tier selection)
│   │   ├── ssrf.mjs            # SSRF protection (validateUrl, validateFinalUrl)
│   │   ├── quality.mjs         # Content quality (score, login wall, CAPTCHA, quality gate)
│   │   ├── cache.mjs           # Disk cache (LRU, 100 entries, 5min TTL)
│   │   ├── fetch.mjs           # All 4 tiers (got-scraping, fetch, Chromium/Firefox)
│   │   ├── format.mjs          # Output (Readability, Turndown, link footer)
│   │   ├── retry.mjs           # Error handling (classification, rate limit)
│   │   ├── ua.mjs              # UA rotation (40 real browser user agents)
│   │   ├── captcha.mjs         # CAPTCHA detection (reCAPTCHA, hCaptcha, Turnstile)
│   │   ├── config.mjs          # Config file loading (scrape.config.json)
│   │   ├── robots.mjs          # Robots.txt compliance + sitemap parsing
│   │   └── proxy.mjs           # Proxy list loading + round-robin rotation
│   ├── tests/
│   │   ├── scrape.test.mjs       # Core unit tests (SSRF, quality, format, CLI, UA, proxy, robots, CAPTCHA)
│   │   ├── serve.test.mjs        # Server tests (query parsing, CORS, SSRF)
│   │   ├── engine.test.mjs       # Tier engine (autoEscalate, quality gates, CAPTCHA/login/SPA)
│   │   ├── retry.test.mjs        # Retry + rate limit (error classification, backoff, timing)
│   │   ├── cache.test.mjs        # Cache (read/write, TTL, LRU eviction)
│   │   ├── format.test.mjs       # Output (markdown/html/json, selector, front matter, link dedup)
│   │   ├── robots-extra.test.mjs # Sitemap fetch (XML parsing, error handling)
│   │   ├── detect.test.mjs       # Browser detection (PATH, macOS, env overrides)
│   │   └── setup-mocks.mjs       # Shared mock declarations for engine tests
│   └── package.json            # Dependencies
├── LICENSE                     # MIT
├── README.md                   # This file
├── QUICKSTART.md               # 10-step first-time user guide
├── TESTING.md                  # Test matrix and procedures
├── SECURITY.md                 # Security considerations
├── ARCHITECTURE.md             # System design documentation
├── CONTRIBUTING.md             # How to contribute
├── CHANGELOG.md                # Version history
├── FAQ.md                      # Frequently asked questions
└── docs/
    ├── TROUBLESHOOTING.md      # Common issues and fixes
    ├── ADVANCED-USAGE.md       # Custom configurations
    └── CROSS-DEVICE.md         # Device compatibility notes
```

---

## License

MIT — do whatever you want with it.

---

## Links

- **Android App** (coming soon): Native app with the same engine — no Termux needed. Play Store link when available.
- **GitHub Issues**: [Report bugs](https://github.com/YOURNAME/pagehaul/issues)
- **Discussions**: [Ask questions](https://github.com/YOURNAME/pagehaul/discussions)
