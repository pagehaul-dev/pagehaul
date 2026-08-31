# pagehaul — Lightweight Web Scraper CLI with MCP Server for AI Agents

> **Self-hosted web scraper for AI agents, developer tools, and automations — auto-escalates to the lightest fetch strategy that works.**

**pagehaul** is a lightweight, self-hosted web scraper CLI with a built-in MCP server. It fetches any URL, renders JavaScript when needed, and outputs clean Markdown, HTML, or JSON — designed for AI agents and developers who need reliable web data without the infrastructure overhead. Four-tier auto-escalation means you never pick a fetch method; pagehaul starts with pure HTTP and escalates only when the content requires it.

MCP Server · Auto-escalation · SSRF protection · 8 deps · MIT license

<p align="center">
  <a href="https://github.com/pagehaul-dev/pagehaul/stargazers"><img src="https://img.shields.io/github/stars/pagehaul-dev/pagehaul?style=social" alt="pagehaul GitHub stars"></a>
</p>
<p align="center">
  <a href="https://github.com/pagehaul-dev/pagehaul/actions/workflows/ci.yml"><img src="https://github.com/pagehaul-dev/pagehaul/actions/workflows/ci.yml/badge.svg" alt="pagehaul CI build status"></a>
  <a href="https://codecov.io/gh/pagehaul-dev/pagehaul"><img src="https://codecov.io/gh/pagehaul-dev/pagehaul/branch/main/graph/badge.svg" alt="pagehaul code coverage"></a>
  <a href="https://securityscorecards.dev"><img src="https://api.scorecard.dev/projects/github.com/pagehaul-dev/pagehaul/badge" alt="pagehaul OpenSSF Scorecard"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D20.11.0-brightgreen.svg" alt="pagehaul requires Node.js 20.11+"></a>
</p>
<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="pagehaul License: MIT"></a>
</p>

> **⚠️ v0.1.0 — First npm release.** pagehaul is actively developed and API-stable. Install via `npm install -g pagehaul` or from source. Contributions and bug reports welcome.

---

## Install

```bash
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src
npm install
```

Or use the one-line installer (with SHA-256 integrity check):

```bash
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install-verified.sh | bash
```

<details>
<summary>Manual install (without integrity check)</summary>

```bash
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install.sh | bash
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

> **npm:** `npm install -g pagehaul` — available in v0.1.0.

**New here?** See the [QUICKSTART.md](https://github.com/pagehaul-dev/pagehaul/blob/main/QUICKSTART.md) — your first scrape in 30 seconds.

---

## Quick Start

```bash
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

## For AI Agents

**MCP (recommended)** — one line in your MCP config:

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "node",
      "args": ["/path/to/pagehaul/src/lib/mcp.mjs"]
    }
  }
}
```

The MCP server provides 4 tools: `scrape`, `crawl`, `extract`, and `map`.

**HTTP server** — for custom integrations:

```bash
pagehaul serve &
curl "http://localhost:7717/scrape?url=https://example.com"
```

---

## How Auto-Tier Works

```
ultralight ──→ light ──→ balanced ──→ heavy
   HTTP          HTTP      headless     full browser
~100-120MB   ~100-120MB  ~200-350MB   ~300-450MB
   <300ms       <300ms     8-15s        15-45s
```

`auto` mode starts at ultralight and escalates only when the quality gate fails. Most pages resolve at the HTTP tier — no browser needed.

| Tier | RAM | Latency | Best For |
|------|-----|---------|----------|
| `ultralight` | ~100-120MB | <300ms | Most pages — static + many JS-heavy |
| `light` | ~100-120MB | <300ms | Simple static HTML |
| `balanced` | ~200-350MB | 8-15s | JS-rendered pages, Cloudflare sites |
| `heavy` | ~300-450MB | 15-45s | Complex SPAs, auth pages |

---

## Features

| Feature | Description |
|---------|-------------|
| **4-tier auto-escalation** | impit (TLS fingerprint HTTP) → fetch() → Chromium+stealth → Chromium full. Stops at first success |
| **TLS-compatible HTTP** | impit TLS fingerprinting + patchright (Playwright fork with stealth) |
| **UA rotation** | 40 real Chrome/Firefox/Edge user agents, random per request |
| **CAPTCHA detection** | Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic CAPTCHA |
| **Proxy rotation** | 4 strategies: adaptive (EMA latency), round-robin, weighted, random. HTTP and SOCKS5 |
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
| **--browser flag** | Explicitly choose browser: `auto\|chromium\|chrome\|firefox\|edge` |
| **robots.txt** | Opt-in compliance via `--check-robots`, sitemap discovery via `map` subcommand |
| **Deep crawl** | BFS crawl via `--crawl` — configurable depth, page limit, same-domain scoping |
| **Structured extraction** | Multi-field CSS extraction via `--extract` — field=selector\|attr format |
| **MCP server** | Model Context Protocol over stdio — 4 tools: scrape, crawl, extract, map |
| **Token savings** | 58-71% fewer tokens vs raw HTML via citation format + Readability + ad-blocklist |
| **Shell completions** | Bash, Zsh, Fish tab completion via `pagehaul completion` |
| **WAF detection** | Detects Cloudflare, Akamai, AWS WAF, Imperva, DataDome, PerimeterX, F5, Sucuri, Barracuda |
| **Ad-blocklist** | 16k domains (Peter Lowe + Dan Pollock). O(depth) suffix matching. Disable: `PAGEHAUL_AD_BLOCK_DISABLE=1` |
| **Session persistence** | `--session` preserves cookies/login state. TTL auto-cleanup, LRU eviction |
| **HTTP caching** | Conditional revalidation via ETag and Last-Modified headers |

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

---

## Deploy Anywhere

pagehaul runs on anything with Node.js — a $5 VPS, your laptop, or an Android phone.

**On Linux VPS:**
```bash
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install
pagehaul serve
```
Fits on a 2.7GB RAM VPS ($5/mo on most providers). The MCP server + HTTP API let AI agents fetch any page.

**On Android / Termux:**
```bash
# Install F-Droid Termux (canonical distribution)
# Then run:
pkg update -y && pkg install -y nodejs
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install.sh | bash

# HTTP-only tiers (ultralight/light) use ~100-120MB RAM — best for phones
# Full tiers need Chromium: pkg install -y x11-repo chromium

# Start scraping
source ~/.bashrc
pagehaul scrape https://example.com
```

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

**No browser found?**
```
[config] WARNING: No browser found. Balanced/heavy tiers unavailable.
         Install Chromium or set CHROMIUM_PATH in .env
```

---

## Security

pagehaul is designed for untrusted URLs. Every request passes through SSRF protection:

- **DNS + IP classification** — blocks private IPs, link-local, cloud metadata endpoints
- **Per-hop redirect validation** — re-validates every redirect hop
- **Timing-safe auth** — Bearer token comparison uses `crypto.timingSafeEqual`
- **Input validation** — all URLs, paths, and extract specs validated at system boundaries
- **URL redaction** — credentials and tokens stripped from all logs
- **No eval** — zero dynamic code execution

See [SECURITY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/SECURITY.md) for the full threat model.

---

## Documentation

| Doc | Description |
|-----|-------------|
| [QUICKSTART.md](https://github.com/pagehaul-dev/pagehaul/blob/main/QUICKSTART.md) | First scrape in 30 seconds |
| [docs/API.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/API.md) | Programmatic API reference |
| [docs/CONFIGURATION.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/CONFIGURATION.md) | Config file options and precedence |
| [docs/PROXY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/PROXY.md) | Proxy setup and rotation |
| [docs/BROWSERS.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/BROWSERS.md) | Browser detection and selection |
| [docs/DEPLOY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/DEPLOY.md) | Deploy on VPS, laptop, or Android |
| [docs/TROUBLESHOOTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/TROUBLESHOOTING.md) | Error codes and common issues |
| [SECURITY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/SECURITY.md) | Threat model and mitigations |
| [TESTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/TESTING.md) | Test matrix and procedures |
| [CHANGELOG.md](https://github.com/pagehaul-dev/pagehaul/blob/main/CHANGELOG.md) | Version history and changes |
| [docs/MCP.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/MCP.md) | MCP server setup for AI agents |
| [docs/ARCHITECTURE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ARCHITECTURE.md) | Architecture overview and module map |
| [docs/FAQ.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/FAQ.md) | Frequently asked questions |

---

## 🐳 Containers

Pull from GHCR or build locally:

```bash
# HTTP-only (~80MB image) — ultralight + light tiers
podman build -f Dockerfile.lite -t pagehaul:lite .
podman run --rm -p 7718:7717 pagehaul:lite

# Full (~450MB image) — all 4 tiers with Chromium
podman build -f Dockerfile.full -t pagehaul:full .
podman run --rm -p 7717:7717 pagehaul:full
```

> **Docker users:** All commands work with Docker too — replace `podman` with `docker` directly, or `alias docker=podman`.

---

## Roadmap

See [GitHub Projects](https://github.com/pagehaul-dev/pagehaul/projects) for current roadmap and progress.

---

## Project Structure

```
pagehaul/
├── install.sh                  # One-line installer (interactive profile + browser selection)
├── src/
│   ├── scrape.mjs              # Entry point: CLI, dispatch, auto-scrape, batch
│   ├── serve.mjs               # HTTP server mode (pagehaul serve)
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
│   └── package.json
├── LICENSE                     # MIT
├── README.md                   # Project README
├── QUICKSTART.md               # First-time user guide
└── docs/
    ├── ARCHITECTURE.md         # System design documentation
    ├── FAQ.md                  # Frequently asked questions
    └── TROUBLESHOOTING.md      # Common issues and fixes
```

---

## Responsible Use

This tool fetches URLs you provide. Users are responsible for complying with website terms and applicable laws.

---

## Contributing

See [CONTRIBUTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/CONTRIBUTING.md) for dev setup, PR checklist, and architecture overview.

---

## License

MIT — see [LICENSE](LICENSE) for full terms.

---

<p align="center">
  Built by <a href="https://github.com/pagehaul-dev">pagehaul-dev</a> · <a href="LICENSE">MIT License</a> · <a href="https://github.com/pagehaul-dev/pagehaul/issues">Report a bug</a>
</p>
