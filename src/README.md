<!-- GENERATED from README.md — do not edit. Edit the root file, then run: node scripts/sync-shipped-docs.mjs -->
# pagehaul — Open-Source Node.js Web Scraper with MCP Server for LLM Agents

<p align="center">
  <img src="https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/assets/cover/pagehaul-readme-cover.svg" alt="pagehaul — lightweight web scraper CLI" style="width:100%;max-width:1400px;height:auto;" loading="lazy">
</p>

**8 dependencies. 2.7GB. ~2,343 tests. One scraper.**

Scrape from a $5 VPS, laptop, or your phone — no cloud, no API keys, no Docker. pagehaul is a lightweight web scraping CLI for Node.js that auto-escalates from plain HTTP to headless browser only when a page's content fails a quality gate — you never configure, tune, or babysit. Output is clean Markdown, HTML, or JSON, ready for LLM pipelines.

**Zero cloud. No Docker required. Zero API keys. SSRF-safe by default.** The self-hosted web scraper that runs on the machine you already own.

**[Install](#-install)** · **[See how it compares →](#how-does-pagehaul-compare--self-hosted-firecrawl--crawl4ai-alternative)**

**4-tier auto-escalation · Built-in SSRF protection · Built-in MCP server**

<p align="center">
  <a href="https://github.com/pagehaul-dev/pagehaul/stargazers"><img src="https://img.shields.io/github/stars/pagehaul-dev/pagehaul?style=social" alt="GitHub stars"></a>
</p>
<p align="center">
  <a href="https://github.com/pagehaul-dev/pagehaul/actions/workflows/ci.yml"><img src="https://github.com/pagehaul-dev/pagehaul/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://codecov.io/gh/pagehaul-dev/pagehaul"><img src="https://codecov.io/gh/pagehaul-dev/pagehaul/branch/main/graph/badge.svg" alt="Coverage"></a>
  <a href="https://securityscorecards.dev"><img src="https://api.scorecard.dev/projects/github.com/pagehaul-dev/pagehaul/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License"></a>
</p>
<p align="center">
  <a href="https://github.com/pagehaul-dev/pagehaul/forks"><img src="https://img.shields.io/github/forks/pagehaul-dev/pagehaul?style=flat" alt="Forks"></a>
  <a href="https://github.com/pagehaul-dev/pagehaul/commits/main"><img src="https://img.shields.io/github/last-commit/pagehaul-dev/pagehaul?style=flat" alt="Last commit"></a>
  <a href="https://github.com/pagehaul-dev/pagehaul/issues"><img src="https://img.shields.io/github/issues/pagehaul-dev/pagehaul?style=flat" alt="Issues"></a>
</p>

**[Install](#-install)** · **[Quick Start](#quick-start)** · **[Features](#-features)** · **[Why pagehaul?](#why-pagehaul)** · **[Comparison](#how-does-pagehaul-compare--self-hosted-firecrawl--crawl4ai-alternative)** · **[How Auto-Tier Works](#-how-auto-tier-works)** · **[For AI Agents](#-web-scraper-for-ai-agents)** · **[Security](#-security--ssrf-protection)** · **[FAQ](#-faq)** · **[Sponsors](#-sponsors)**

> **Special Sponsor:** [<img src="https://img.shields.io/badge/%40zquare.design-E4405F?style=social&logo=instagram&logoColor=white" alt="Zquare Design">](https://instagram.com/zquare.design) — [cover images & branding](#-sponsors)

---

## 📦 Install

**[Node.js](https://nodejs.org) ≥ 22.12.0 required**

```bash
# Run directly — zero install
npx -y pagehaul scrape https://example.com

# Or install globally
npm install -g pagehaul
```

HTTP tiers (`ultralight`, `light`) work with nothing else installed. The browser tiers (`balanced`, `heavy`) need a browser: run `pagehaul browser-install` once, or point `--browser` at a system Chrome/Firefox.

**MCP server** — add to your Claude Code or Cursor config:

```json
{
  "mcpServers": {
    "pagehaul": { "command": "npx", "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"] }
  }
}
```

**From source** (contributors):

```bash
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install && npm link
```

---

## Quick Start

**MCP server** — add to your Claude Code or Cursor config:

```json
{
  "mcpServers": {
    "pagehaul": { "command": "npx", "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"] }
  }
}
```

```bash
# scrape any page — auto-detects the lightest tier that works
pagehaul scrape https://example.com

# structured extraction
pagehaul extract https://example.com --extract='title=h1|text, links=a|href'

# crawl with depth limit
pagehaul crawl https://example.com --crawl-depth=2 --crawl-max-pages=10
```

---

## ✨ Features

| Feature                              | Details                                                                                                                                        |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scrape any page with one command** | Auto-detects the lightest tier that works. Most pages resolve at plain HTTP — no browser needed.                                               |
| **8 runtime dependencies**           | Minimal footprint. Installs in seconds, no Docker required.                                                                                    |
| **Built-in MCP server**              | JSON-RPC 2.0 over stdio. `scrape`, `crawl`, `extract`, `map`, `watch`, `bulk_scrape` tools. One config line for AI agents. (Verified by `scripts/pack-bin-smoke.mjs`) |
| **SSRF protection**                  | [DNS + IP classification](SECURITY.md), per-hop redirect validation, private IP blocking, NUL byte defense.                                    |
| **Built-in web crawler**             | Best-first crawl with configurable depth, page limit, same-domain scoping, checkpoint/resume.                                                  |
| **Structured extraction**            | Multi-field CSS selectors via `--extract`. field=selector\|attr format.                                                                        |
| **Proxy rotation**                   | 4 strategies: adaptive (EMA latency tracking), round-robin, weighted, random. HTTP/HTTPS on every tier; SOCKS5 on `ultralight` and the browser tiers. |
| **Multiple output formats**          | Markdown (default), HTML, JSON, citation format (`text⟨n⟩` with deduplicated references).                                                      |
| **Cross-platform**                   | Linux, macOS, Android/Termux (2.7GB RAM minimum).                                                                                              |
| **Session persistence**              | `--session` preserves cookies/login state. TTL auto-cleanup, LRU eviction, error-score retirement.                                             |
| 🆕 **Shell completions**             | Bash, Zsh, Fish tab completion via `pagehaul completion`.                                                                                      |
| 🆕 **Structured error codes**        | `SSRF_BLOCKED`, `BROWSER_POOL_EXHAUSTED`, `SESSION_IN_USE` — 77 machine-readable codes for AI agent retry logic.                               |
| 🆕 **WAF detection**                 | Detects Cloudflare, Akamai, AWS WAF, Imperva, DataDome, PerimeterX, F5 BIG-IP, Sucuri, Barracuda. Informational, no false-positive escalation. |
| 🆕 **Quality scoring**               | Content quality score 0–100, SPA detection, login wall detection, CAPTCHA/Turnstile detection. (Verified by `src/tests/quality.test.mjs`)      |
| 🆕 **Doctor diagnostics**            | `pagehaul doctor` — checks Chromium, dependencies, environment health.                                                                         |
| **Optional ad-blocklist**           | Off by default — pagehaul ships no domain list. Point `PAGEHAUL_BLOCKLIST_FILE` at your own hosts file to enable O(depth) suffix matching.  |
| 🆕 **Turnstile solving**             | `--solve-cf` — automatically solves Cloudflare Turnstile challenges on browser-tier pages.                                                     |
| 🆕 **Robots.txt compliance**         | Default-on via `--no-check-robots` to opt out. Sitemap discovery via `map` subcommand. Rules applied per RFC 9309 group semantics (`tests/regression/robots-groups.test.mjs`). |
| 🆕 **HTTP caching**                  | Conditional revalidation via ETag and Last-Modified headers. Reduces bandwidth and respects server cache policies.                             |
| 🆕 **Rate limiting**                 | Built-in retry with adaptive backoff. Configurable per-host delays for crawl politeness.                                                       |
| 🆕 **Prometheus metrics**            | `GET /metrics` on HTTP server — scrape targets, tier escalations, errors, latency histograms.                                                  |
| 🆕 **XHR capture**                   | `--capture-xhr` — captures XHR/fetch responses during browser scraping. 50-response cap, 1MB body limit.                                       |
| 🆕 **UA rotation**                   | User-Agent rotation with fingerprint-matched browser version. Prevents mismatch detection.                                                     |
| 🆕 **Stealth fingerprints**          | Canvas noise, WebGL randomization, AudioContext noise, navigator spoofing via `addInitScript`.                                                 |
| 🆕 **TLS fingerprint rotation**      | 21 JA3/TLS profiles across 5 families (Chrome, Firefox, Safari, iOS, Edge), selected per-request by the strategy advisor — learned from each domain's outcomes, not a fixed rotation. |
| 🆕 **Stealth enhancements**          | `navigator.webdriver` removal, randomized plugins, `chrome.runtime` spoofing, `Permissions.query` override, `navigator.languages` consistency. |
| 🆕 **LLM token budgeting**           | `SCRAPER_MAX_TOKENS` env var caps Markdown and citation output at ~4 characters per token — an approximation, not a count. JSON and HTML ignore this budget. |
| 🆕 **JSON with CSV tables**          | JSON output auto-converts HTML tables to CSV, includes full link graph, metadata, and formula-injection neutralization.                        |
| 🆕 **In-flight request dedup**       | HTTP server deduplicates identical concurrent scrapes — prevents duplicate Chromium launches for shared deployments.                           |
| 🆕 **Adversarial crawl resilience**  | Honors Retry-After headers, auto-abandons failing domains, 200MB/400MB memory guard, per-URL retry reclaim.                                    |
| 🆕 **Watch mode**                    | Single-shot content change detection with hash-based diff. CLI loop, HTTP `/watch`, MCP `watch` tool.                                         |
| 🆕 **Streaming JSONL**               | Crawl outputs newline-delimited JSON for streaming consumers — no wait for full completion.                                                    |
| 🆕 **Docker images**                 | Lite (~60MB distroless, HTTP-only) and full (~450MB, with Chromium) multi-arch images. Podman Compose support. Digest-pinned bases, read-only rootfs with tmpfs bounds.                                            |
| 🆕 **CDP connection**                | Connect to existing Chrome/Chromium via `--cdp-endpoint` for remote debugging or pre-authenticated sessions.                                   |
| 🆕 **DNS-over-HTTPS**                | `PAGEHAUL_DNS_OVER_HTTPS=1` — resolves via Cloudflare DoH to prevent DNS manipulation attacks.                                                |
| 🆕 **Bulk scrape**                   | `bulk_scrape` MCP tool (max 5 URLs, sequential) and `--batch` CLI flag (unbounded list, `--concurrency` up to 4), with per-URL error isolation. |
| 🆕 **Pause/resume**                  | SIGINT saves checkpoint; `--checkpoint` resumes from saved state. Works across CLI restarts.                                                   |
| 🆕 **Expanded TypeScript types**     | Standalone `.d.ts` declarations for all 41 exported symbols including crawl, extract, format, and MCP modules.                               |
| 🆕 **Challenge detection**        | Cookie-gate, client-challenge, and WAF challenge detection with bounded browser-tier retry. Refuses challenge pages instead of returning them as content. |
| 🆕 **Warm-pool health**           | Browser warm-pool liveness probe — dead/zombie browsers detected and relaunched before handout. Prevents silent crash cascades.                              |
| 🆕 **Diagnose command**           | `pagehaul diagnose <url>` — dry-run tier decision, circuit breaker state, warm pool, strategy advisor, runtime + config snapshot (text or JSON output).      |
| 🆕 **Observability & Telemetry**  | W3C trace-context propagation, OTLP JSONL logs, `/health` and `/metrics` endpoints — all URLs redacted in logs and errors by default.                       |

---

## Why pagehaul?

Scraping shouldn't require a cloud account, an API key, or 77 dependencies. Today you pick between a paid SaaS (your data on their servers, a bill that grows with usage) and a framework that costs an afternoon to wire up. pagehaul is the third option: one install, 8 dependencies, no Docker, no API key — a self-hosted web scraper that runs on hardware you already own.

**The developer frustrations pagehaul solves:**

- "I just need clean Markdown from one URL — why do I need Docker, 34 deps, and an API key?"
- "My scraper broke because the target site added Cloudflare Turnstile."
- "I'm paying $50/month for a scraping API when the data never leaves my VPS."
- "I need to feed web content to my LLM but raw HTML is 10x the tokens."
- "I need a web scraper without an API key that runs on my $5 VPS."

**Firecrawl** is a polished SaaS with a managed proxy network — great if you want someone else to handle infrastructure. **Crawl4AI** is a powerful Python framework with deep browser control — ideal for Python-native pipelines. pagehaul fills a different gap: zero cloud dependency, no Docker required, and SSRF protection baked in from the start. Pick it when your data can't leave your machine, when you're on a $5 VPS or a phone, or when you need a web scraper for AI agents with an MCP server that fits in one config line.

> **⚠️ Why now:** SSRF in AI tooling is not hypothetical. CVE-2026-33626 (CVSS 7.5) is an SSRF in LMDeploy's vision module, where `load_image()` fetched arbitrary URLs without validating internal IPs — a proof of concept was published at disclosure. pagehaul is built so an agent pointed at a URL can't be turned against your own network — most alternatives don't ship this protection.

**Why teams choose pagehaul:**

- **Most pages never need a browser.** 4-tier auto-escalation starts at plain HTTP (~70MB) and escalates only when quality gates fail — headless browser automation without the configuration. Saves RAM, speeds up bulk scraping.
- **Runs anywhere.** $5 VPS, laptop, Android/Termux. 2.7GB RAM minimum — scrape from the device in your pocket.
- **MCP built in.** One config line — no Docker, no extra server. An MCP server for Claude Code and Cursor that feeds clean web content to any AI agent.
- **Security first.** SSRF-safe URL fetching for untrusted input — per-hop redirect validation, private IP blocking, built for AI agents from day one.
- **Clean output by default.** Markdown, HTML, JSON, or citation format. Readability extraction — token-efficient output your LLM can actually use.

Built as a self-hosted web scraper for AI agents, privacy-sensitive scraping, and resource-constrained environments. Your data never leaves your device.

**[Get started →](#-install)** · **[See how it compares →](#how-does-pagehaul-compare--self-hosted-firecrawl--crawl4ai-alternative)**

---

## How Does pagehaul Compare? — Self-Hosted Firecrawl / Crawl4AI Alternative

_pagehaul: a self-hosted [Firecrawl](https://firecrawl.dev) / [Crawl4AI](https://github.com/unclecode/crawl4ai) alternative. Last verified: August 2026. Sources: GitHub repos, npm, pyproject.toml, head-to-head benchmark audit._

**→ [pagehaul vs Firecrawl: Self-Hosted Firecrawl Alternative](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/comparisons/firecrawl-alternative.md) · [pagehaul vs Crawl4AI: 8 Dependencies vs 34](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/comparisons/crawl4ai-alternative.md)**

|                          | pagehaul                                                                                         | [Firecrawl](https://firecrawl.dev) | [Crawl4AI](https://github.com/unclecode/crawl4ai) | [scrapling](https://github.com/D4Vinci/Scrapling) | [fastCRW](https://github.com/fastcrw/crw) |
| ------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------- | ------------------------------------------------ | ------------------------------------ |
| **Language**             | Node.js                                                                                          | TypeScript/Python                  | Python                                            | Python                                           | Rust                                 |
| **Runtime deps**         | 8                                                                                                | 76                                 | 34                                                | 6                                                | 0 (binary)                           |
| **Idle RAM**             | ~70-120MB                                                                                        | Cloud / GBs                        | 300MB+                                            | ~200MB+                                          | ~6MB                                 |
| **License**              | MIT                                                                                              | AGPL-3.0                           | Apache-2.0                                        | BSD-3                                            | AGPL-3.0                             |
| **Built-in MCP**         | ✅ [stdio](https://modelcontextprotocol.io), 6 tools — verified against the installed bin (`tests/phase3-mcp-regression.mjs`, `scripts/pack-bin-smoke.mjs`) | ✅ SSE/HTTP                        | Manual server code                                | Add-on                                           | ✅ 6 tools                           |
| **SSRF protection**      | ✅ Full                                                                                          | ❌                                 | ❌                                                | ❌                                               | ✅ Full                              |
| **Built-in crawl**       | ✅ Best-first + priority scoring                                                                 | ✅                                 | ✅                                                | ❌ (manual)                                      | ✅                                   |
| **Output formats**       | Markdown, HTML, JSON, Citation                                                                   | Markdown, HTML                     | Markdown, HTML                                    | Raw HTML, text, dict                             | Markdown, HTML                       |
| **Content extraction**   | Readability + ad-block + pruning                                                                 | Basic                              | Basic                                             | None (raw)                                       | Basic                                |
| **Auto-tier escalation** | ✅ HTTP→browser, quality-gated                                                                   | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **CLI + HTTP + MCP**     | ✅ All three                                                                                     | HTTP + MCP                         | Library only                                      | Library only                                     | CLI + MCP                            |
| **Runs on phone**        | ✅ (Termux)                                                                                      | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **API key needed**       | No                                                                                               | Yes (cloud)                        | No                                                | No                                               | No                                   |
| **Proxy rotation**       | ✅ Adaptive (EMA) + round-robin + weighted + random                                              | Limited                            | ✅ Round-robin / random                           | ❌                                               | N/A                                  |
| **WAF detection**        | ✅ 9 engines (Cloudflare, Akamai, AWS WAF, Imperva, DataDome, PerimeterX, F5, Sucuri, Barracuda) | ❌                                 | ❌                                                | ❌                                               | N/A                                  |
| **Session health**       | ✅ Error scoring + auto-retirement                                                               | ❌                                 | ❌                                                | ❌                                               | N/A                                  |
| **Quality scoring**      | ✅ Score 0–100 + SPA/login/CAPTCHA detection                                                     | ❌                                 | ❌                                                | ❌                                               | N/A                                  |
| **Citation format**      | ✅ Token-efficient `text⟨n⟩` with deduplicated refs                                              | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **Turnstile solving**    | ✅ `--solve-cf`                                                                                  | ❌                                 | ❌                                                | ❌                                               | N/A                                  |
| **Robots.txt**           | ✅ Default-on via `--no-check-robots` to opt out + sitemap via `map`                                               | ✅                                 | ❌                                                | ❌                                               | ❌                                   |
| **HTTP caching**         | ✅ ETag + Last-Modified                                                                          | ❌                                 | ❌                                                | ❌                                               | N/A                                  |
| **Rate limiting**        | ✅ Adaptive backoff                                                                              | ✅                                 | ❌                                                | ❌                                               | N/A                                  |
| **Prometheus /metrics**  | ✅                                                                                               | ❌                                 | ❌                                                | ❌                                               | N/A                                  |
| **XHR capture**          | ✅ `--capture-xhr`                                                                               | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **UA rotation**          | ✅ Fingerprint-matched                                                                           | ❌                                 | ❌                                                | ❌                                               | N/A                                  |
| **Stealth fingerprints** | ✅ Canvas/WebGL/AudioContext                                                                     | ✅                                 | ❌                                                | ❌                                               | N/A                                  |
| **Watch mode**           | ✅ Single-shot change detection + CLI loop                                                       | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **Streaming JSONL**      | ✅ Crawl output streams as newline-delimited JSON                                                | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **Docker images**        | ✅ Lite (~60MB distroless) + Full (~450MB)                                                       | ✅                                 | ✅                                                | ❌                                               | ❌                                   |
| **CDP connection**       | ✅ `--cdp-endpoint` to existing Chrome                                                            | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **DNS-over-HTTPS**       | ✅ `PAGEHAUL_DNS_OVER_HTTPS=1` via Cloudflare                                                    | ❌                                 | ❌                                                | ❌                                               | ❌                                   |
| **Bulk scrape**          | ✅ `bulk_scrape` (max 5), `--batch` (unbounded)                                                  | ❌                                 | ❌                                                | ❌                                               | ❌                                   |

**When to use pagehaul:** Self-hosted web scraper for AI agents, privacy-sensitive data, resource-constrained environments ($5 VPS, Android/Termux), web scraping without API key or Docker. SSRF protection and auto-escalation without cloud dependency. Open-source (MIT), no vendor lock-in. Best choice when you need clean, LLM-ready output from any URL.

**When to use Firecrawl:** You need their managed infrastructure, anti-bot cloud proxy network, or enterprise SLA. Firecrawl is excellent if budget and cloud dependency aren't concerns.

**When to use Crawl4AI:** You're in a Python-first stack and want deep Python integration with custom browser configurations.

**When to use scrapling:** You need TLS fingerprint impersonation (curl_cffi) for anti-detection, or Python-native HTTP scraping where raw speed matters more than content extraction.

**When to use fastCRW:** You need a Rust binary with near-zero footprint and are okay with AGPL licensing.

> **MIT licensed** — ship it in commercial products with no copyleft exposure. Firecrawl and fastCRW are AGPL-3.0.

### "Why not just use fastCRW / Crawl4AI?"

Fair question. **fastCRW** is a great Rust binary with ~6MB RAM — if you're okay with AGPL licensing and don't need proxy rotation, session persistence, or stealth mode. **Crawl4AI** has deep Python browser control — if you're already in a Python pipeline and don't mind 34 runtime deps + Docker for MCP.

pagehaul is the choice when you need: all three interfaces (CLI + HTTP + MCP), no Docker required, zero API keys, SSRF protection, adaptive proxy rotation, stealth fingerprints, session health scoring, Turnstile solving, robots.txt compliance, Prometheus metrics, and clean LLM-ready output — all in 8 npm dependencies that install in seconds on a $5 VPS or a phone.

**[Get started →](#-install)** · **[See how it compares →](#why-pagehaul)**

---

## 🔄 How Auto-Tier Works

```
ultralight ──→ light ──→ balanced ──→ heavy
   HTTP          HTTP      headless     full browser
~100-120MB   ~100-120MB  ~200-350MB   ~300-450MB
   <300ms*      <300ms*     8-15s        15-45s
```

`auto` mode starts at ultralight and escalates only when the quality gate fails. Most pages resolve at the HTTP tier — no browser needed.

> *Latency figures are measured against a local mock server; live network latency varies by target, geography, and connection.
> RAM figures are absolute process RSS (including Node.js runtime ~42MB). Browser-tier numbers include Chromium subprocess.

| Tier         | RAM        | Latency  | Best For                            |
| ------------ | ---------- | -------- | ----------------------------------- |
| `ultralight` | ~100-120MB | <300ms*  | Most pages — static + many JS-heavy |
| `light`      | ~100-120MB | <300ms*  | Simple static HTML                  |
| `balanced`   | ~200-350MB | 8-15s   | JS-rendered pages, Cloudflare sites |
| `heavy`      | ~300-450MB | 15-45s  | Complex SPAs, auth pages            |

---

## 🤖 Web Scraper for AI Agents

See [CLAUDE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/CLAUDE.md) for full agent onboarding guide.

**MCP server for Claude Code / Cursor** — one line in your MCP config:

```json
{
  "mcpServers": {
    "pagehaul": { "command": "npx", "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"] }
  }
}
```

Or from source (for development):

```json
{
  "mcpServers": {
    "pagehaul": { "command": "node", "args": ["/path/to/pagehaul/src/lib/mcp.mjs"] }
  }
}
```

| MCP Tool       | Description                                        | Key Parameters                                        |
| -------------- | -------------------------------------------------- | ----------------------------------------------------- |
| `scrape`       | Fetch a URL, return Markdown/HTML/JSON             | `url`, `tier`, `format`, `selector`                   |
| `crawl`        | Best-first crawl from a seed URL (JSONL output)    | `url`, `maxDepth`, `maxPages`, `delay`, `tier`, `timeout` |
| `extract`      | Extract structured data via CSS selectors          | `url`, `spec` (field=selector\|attr), `preset`        |
| `map`          | Discover URLs from sitemap.xml (robots `Sitemap:` + `/sitemap.xml` probe, per RFC 9309) | `url`                                |
| `watch`        | Single-shot content change detection               | `url`, `selector`                                     |
| `bulk_scrape`  | Scrape multiple URLs (max 5, sequential)           | `urls`, `tier`, `format`                              |

**HTTP server** — for custom integrations:

```bash
pagehaul serve &
curl "http://localhost:7717/scrape?url=https://example.com"
```

---

## ⚡ Performance

Measured on a 2-core VPS (2GB RAM), median of 3 runs with mock server.

Browser tier RAM includes Node.js only — Chromium subprocess adds ~200-350MB. `auto` mode escalates ultralight → heavy, stops at first tier that passes the quality gate.

| Metric                   | Value                                                                   |
| ------------------------ | ----------------------------------------------------------------------- |
| **Runtime dependencies** | 8                                                                       |
| **Idle RAM**             | ~70-120MB                                                               |
| **Minimum RAM**          | 2.7GB (including OS)                                                    |
| **Tests**                | ~2,343                                                                  |
| **Token savings**        | 65-82% vs raw HTML, median 73% (citation + Readability, 5-page corpus) |
| **License**              | MIT                                                                     |

> **Token-efficient web scraping for LLMs:** Citation format (`text⟨n⟩` with deduplicated references) and Readability extraction reduce token count by 65-82% (median 73%) compared to raw HTML scraping. Measured across a 5-page corpus (1.61M chars of raw HTML: two Wikipedia articles, MDN, Node.js and Python docs) with ad-blocking off, which is the default. Tokens estimated at chars ÷ 4; the corpus and exact reproduction commands are in [benchmark/corpus/README.md](https://github.com/pagehaul-dev/pagehaul/blob/main/benchmark/corpus/README.md). See [docs/ARCHITECTURE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ARCHITECTURE.md) for extraction pipeline details.

---

## 🔒 Security & SSRF Protection

pagehaul is built for untrusted URLs. **Every request passes through SSRF protection** before any network call — DNS + IP classification, per-hop redirect validation, NUL byte defense, and 5s DNS caching to prevent rebinding. CVE-2026-33626 (CVSS 7.5) is a live example: an SSRF in LMDeploy's vision module where `load_image()` fetched arbitrary URLs without validating internal IPs, with a proof of concept published at disclosure. pagehaul's SSRF protection is not optional, it's the default. See [SECURITY.md](SECURITY.md) for the full threat model and session trust boundaries.

| Defense                                        | What it does                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [**SSRF protection**](SECURITY.md)             | DNS + IP classification, private IP blocking, cloud metadata endpoint blocking (169.254.169.254) |
| [**Per-hop redirect validation**](SECURITY.md) | Re-validates every redirect hop — no open redirect chains                                        |
| [**NUL byte defense**](SECURITY.md)            | Strips null bytes to prevent path truncation attacks                                             |
| **DNS caching**                                | 5s TTL prevents DNS rebinding during redirect chains                                             |
| **File URI blocking**                          | `file:///etc/passwd` and similar URIs are rejected                                               |
| **Timing-safe auth**                           | Bearer token comparison uses `crypto.timingSafeEqual`                                            |
| **URL redaction**                              | Credentials and tokens stripped from all logs and error messages                                 |
| **No eval**                                    | Zero dynamic code execution anywhere in the codebase                                             |
| **Session isolation**                          | `PAGEHAUL_COOKIE_JAR_ENABLE=0` prevents cross-user cookie leakage                                |
| **Session retirement**                         | Sessions auto-retire on error threshold (default: 3 failures)                                    |
| **Env-only secrets**                           | All secrets via env vars only — never written to disk, never logged, never in config files       |

---

## 📊 Observability & Telemetry

pagehaul emits local-only observability data — nothing is sent over the network.

### Diagnose command

`pagehaul diagnose <url>` simulates the tier decision without making network calls. It reports:

- **Tier Decision** — requested vs resolved tier, escalation path, memory pressure
- **Browser Health** — circuit breaker state, warm pool entries, memory hysteresis
- **Strategy Advisor** — recommended tier, delay, TLS profile, domain intel state
- **Runtime** — Node version, platform, PID, RSS, uptime
- **Config** — max hops, max body size, session TTL, cookie jar, ad block, DoH, SSRF bypass

Output is redacted by default (URLs stripped from logs and errors via `redactUrlsInText`):

```bash
pagehaul diagnose https://example.com                      # text output
pagehaul diagnose https://example.com --format=json        # machine-readable JSON
pagehaul diagnose https://example.com --tier=heavy         # force a max tier for the simulation
```

### HTTP server observability

| Endpoint | Description |
|----------|-------------|
| `GET /health` | Shallow liveness probe (`{"ok":true}`) |
| `GET /health?deep=true` | Deep readiness check (DNS lookup, memory headroom, tier availability) — requires `PAGEHAUL_API_KEY` on non-loopback hosts |
| `GET /metrics` | Prometheus text format — scrape targets, tier escalations, errors, latency histograms |
| `GET /metrics?format=json` | Same metrics as JSON |

### Trace context & logging

- W3C `traceparent` propagation across CLI → HTTP → MCP entry points (`TraceContext.inject`/`extract`)
- OTLP JSONL logs on stdout — all URLs redacted before emission
- In-flight scrape tracking with trace IDs visible in `/metrics`

All URLs in logs and error messages use `redactUrlsInText` from `src/lib/ssrf.mjs` — credentials and tokens in query strings or userinfo are stripped before any log sink.

---

## 💻 CLI Reference

```bash
pagehaul scrape <url>                              # Scrape (auto tier, markdown)
pagehaul crawl <url>                               # Best-first crawl (JSONL output)
pagehaul extract <url> --extract='field=selector|attr'  # Structured extraction
pagehaul serve                                     # HTTP server on :7717
pagehaul doctor                                    # Environment diagnostics
pagehaul config                                    # Show resolved configuration
pagehaul init                                      # Create default config file
pagehaul completion <shell>                        # Shell completions (bash/zsh/fish)
pagehaul session-sweep                             # Clean up expired/excess sessions
pagehaul session-list                              # List session directories
pagehaul diagnose <url>                            # Dry-run tier decision + diagnostics (text or JSON)
```

### Common Flags

| Flag                  | Description                                                          |
| --------------------- | -------------------------------------------------------------------- |
| `--tier=<tier>`       | `ultralight`, `light`, `balanced`, `heavy`, `auto` (default: `auto`) |
| `--format=<fmt>`      | `markdown` (default), `html`, `json`, `citation`, `jsonl` (`jsonl` applies to crawl output) |
| `--browser=<br>`      | `auto`, `chromium`, `chrome`, `firefox`, `edge`                      |
| `--proxy=<url>`       | HTTP/HTTPS on every tier; SOCKS5 on `ultralight` and the browser tiers |
| `--proxy-list=<file>` | Rotate proxies from file (one per line)                              |
| `--batch=<file>`      | Process URLs from file                                               |
| `--out=<file>`        | Write output to file                                                 |
| `--timeout=<ms>`      | Request timeout (default: 15000)                                     |
| `--verbose`           | Show tier escalation and timing                                      |
| `--screenshot`        | Save full-page PNG (browser tiers)                                   |
| `--session=<name>`    | Persistent browser session (cookies/state survive)                   |
| `--session-clear=<n>` | Clear a named session's data before starting                         |
| `--solve-cf`          | Solve Cloudflare Turnstile challenges (browser tiers)                |
| `--capture-xhr`       | Capture XHR/fetch responses during browser scraping                  |
| `--no-check-robots`  | Opt-out of robots.txt + ai.txt compliance (crawl and map)                      |

Full options: `pagehaul --help` | See [CONFIGURATION.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/CONFIGURATION.md) for config file options.

---

## ❓ FAQ

**Do I need a cloud account or API key?**
No. pagehaul runs entirely on your device. There are no API keys, no subscriptions, no accounts. Your data never leaves your machine.

**What's the minimum RAM?**
2.7GB total including OS. The `ultralight` and `light` tiers use under ~110MB. The `balanced` tier uses ~200-350MB. `heavy` uses ~300-450MB — use sparingly on low-RAM devices.

**Can I run this on Android?**
pagehaul runs on Android via Termux. It detects Termux and adds `--no-sandbox` to Chromium's launch flags automatically — do not pass `--no-sandbox` to pagehaul itself (it is not a pagehaul flag and will be rejected as unknown). Not recommended for scraping untrusted sites on mobile.

**How does this compare to Firecrawl or Crawl4AI?**
Firecrawl is a cloud service with API rate limits and pricing tiers. Crawl4AI is a Python library with heavier dependencies (34 runtime deps) and MCP requires writing a custom server script. pagehaul has 8 runtime dependencies, installs in seconds, runs on a phone with 2.7GB RAM, and keeps all data local. No API keys required. See the [comparison table](#how-does-pagehaul-compare--self-hosted-firecrawl--crawl4ai-alternative) for detailed specs.

**Does it handle proxy rotation?**
Yes. pagehaul supports 4 proxy strategies: **adaptive** (EMA latency tracking, prefers fastest), **round-robin** (sequential cycling), **weighted** (proxy weight via URL fragment `#weight=N`), and **random**. Create a text file with one proxy per line (HTTP/HTTPS everywhere; SOCKS5 only on `ultralight` and the browser tiers — the light tier fails closed with `INVALID_PROXY_URL`), pass `--proxy-list=proxies.txt`. Default strategy is round-robin.

More questions? See [docs/FAQ.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/FAQ.md).

---

## 📚 Documentation

| Doc                                                                | Description                                                      |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| [QUICKSTART.md](QUICKSTART.md)                                     | ⚡ First scrape in 30 seconds                                    |
| [docs/ADVANCED-USAGE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ADVANCED-USAGE.md)                   | 🔬 Advanced usage and configuration patterns                     |
| [docs/API.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/API.md)                                         | 📖 Programmatic API reference (14 export statements, 41 named symbols) |
| [docs/CONFIGURATION.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/CONFIGURATION.md)                     | ⚙️ Config file options and precedence                            |
| [docs/PROXY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/PROXY.md)                                     | 🌐 Proxy setup and rotation                                      |
| [docs/BROWSERS.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/BROWSERS.md)                               | 🖥️ Browser detection and selection                               |
| [docs/DEPLOY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/DEPLOY.md)                                   | 🔧 Deploy on VPS, laptop, or Android                             |
| [docs/TROUBLESHOOTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/TROUBLESHOOTING.md)                 | 🛠️ Error codes and common issues                                 |
| [CHANGELOG.md](CHANGELOG.md)                                       | 📋 Version history and changes                                   |
| [docs/MCP.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/MCP.md)                                         | 🤖 MCP server setup for AI agents                                |
| [SECURITY.md](SECURITY.md)                                         | 🛡️ Threat model and mitigations                                  |
| [CODE_OF_CONDUCT.md](https://github.com/pagehaul-dev/pagehaul/blob/main/CODE_OF_CONDUCT.md)                           | 🤝 Community standards                                           |
| [COMPATIBILITY.md](https://github.com/pagehaul-dev/pagehaul/blob/main/COMPATIBILITY.md)                               | 🔄 Backward compatibility policy                                 |
| [docs/UPGRADING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/UPGRADING.md)                             | 📝 v0.2 migration guide                                          |
| [docs/migration/README.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/migration/README.md)               | 🔄 Migration guides from competing tools                         |
| [docs/recipes/README.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/recipes/README.md)                   | 🍳 Usage recipe gallery (10 examples)                            |
| [docs/ERROR-CODES.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ERROR-CODES.md)                         | 🔢 Error code reference                                          |
| [docs/INCIDENT-CHECKLIST.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/INCIDENT-CHECKLIST.md)           | 🚨 Incident response checklist                                   |
| [SKILL.md](SKILL.md)                                               | 🤖 MCP agent onboarding guide                                    |
| [TESTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/TESTING.md)                                           | 🏗️ Test matrix and procedures                                    |
| [docs/ARCHITECTURE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ARCHITECTURE.md)                       | 📐 Architecture overview and module map                          |
| [docs/FAQ.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/FAQ.md)                                         | ❓ Frequently asked questions                                    |
| [docs/comparisons/pagehaul-vs-competitors.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/comparisons/pagehaul-vs-competitors.md) | 🏁 Competitor comparison and positioning                         |
| [docs/CROSS-DEVICE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/CROSS-DEVICE.md)                       | 📱 Android/Termux and multi-device setup                         |

**Agent skill (optional).** `SKILL.md` ships inside the npm package, but agents do not discover it from
`node_modules` — copy it to where your agent looks for skills:

```bash
cp "$(npm root -g)/pagehaul/SKILL.md" ~/.claude/skills/pagehaul/SKILL.md   # user-wide
# or, per project:
mkdir -p .claude/skills/pagehaul && cp "$(npm root -g)/pagehaul/SKILL.md" .claude/skills/pagehaul/SKILL.md
```

---

## 🐳 Containers

> Docker users: all commands work with Docker too — `alias docker=podman` or use `docker` directly.

Pull from GHCR or build locally:

```bash
# HTTP-only (~60MB distroless image) — ultralight + light tiers, multi-arch (amd64/arm64)
podman build -f Dockerfile.lite -t pagehaul:lite .
podman run --rm -p 7718:7717 pagehaul:lite

# Full (~450MB image) — all 4 tiers with Chromium, multi-arch (amd64/arm64)
podman build -f Dockerfile.full -t pagehaul:full .
podman run --rm -p 7717:7717 pagehaul:full
```

**Hardening (both images):**
- Digest-pinned base images for reproducible builds
- Read-only root filesystem with bounded tmpfs (`/home/pagehaul/.pagehaul/sessions:128M`, `/tmp/pagehaul:256M`)
- Non-root user (`nonroot` for lite, `pagehaul` for full)
- `--no-sandbox` mandatory for Chromium in containers
- Multi-arch builds (linux/amd64, linux/arm64) catch arm64 bugs on $5 VPS

Or use Podman Compose: `podman compose up pagehaul-lite` (maps host 7718) or `podman compose up pagehaul-full` (maps host 7717)

---

## 🗺️ Roadmap

- [x] Session persistence for multi-turn crawl state
- [x] Session lifecycle management (TTL, LRU, sweep, list)
- [x] TypeScript type declarations (standalone)
- [x] CLI subcommand migration for cleaner UX
- [x] WAF detection and tier fallback
- [x] Checkpoint/resume for large crawls
- [ ] Cloud API (hosted, optional — CLI remains MIT)

See the [GitHub Projects](https://github.com/pagehaul-dev/pagehaul/projects) board for current progress.

---

## 🤝 Contributing

See [CONTRIBUTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/CONTRIBUTING.md) for dev setup, PR checklist, and architecture overview.

---

## 🙏 Sponsors

### Special Sponsor

<p align="center">
  <a href="https://instagram.com/zquare.design">
    <img src="https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/assets/sponsors/zquare-design.png"
         alt="Zquare Design — Cover image and branding design"
         style="width:100%;max-width:800px;height:auto;" loading="lazy">
  </a>
</p>

<p align="center">
  <em>Sponsored by <a href="https://instagram.com/zquare.design">Zquare Design</a>
  <a href="https://instagram.com/zquare.design"><img src="https://img.shields.io/badge/%40zquare.design-E4405F?style=social&logo=instagram&logoColor=white" alt="Instagram @zquare.design"></a></em>
</p>

### Sponsors

<!-- Future regular sponsors: logo grid goes here -->

<p align="center">
  <em>Want your logo here? <a href="https://github.com/sponsors/pagehaul-dev">Sponsor pagehaul on GitHub</a> — your support keeps it free, dependency-light, and open for everyone.</em>
</p>

## 📄 License

MIT — see [LICENSE](LICENSE) for full terms.

This tool fetches URLs you provide. Users are responsible for complying with website terms and applicable laws.

---

**Enjoying pagehaul? [Give it a star ⭐](https://github.com/pagehaul-dev/pagehaul)** — one click, it's free, and it's how a solo project stays alive.

<p align="center" style="margin-top:28px;display:flex;align-items:center;justify-content:center;gap:0.5em;">
  <img src="https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/assets/logo/pagehaul-logo-light.svg" alt="pagehaul logo" style="width:100%;max-width:48px;height:auto;" loading="lazy">
  <span style="font-size:clamp(0.9rem,3.5vw,1.05rem);font-weight:500;letter-spacing:-0.02em;color:inherit;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">pagehaul • made with ❤️ for the open web</span>
</p>

---

<p align="center">
  <a href="https://github.com/pagehaul-dev"><img src="https://img.shields.io/badge/Built%20by-pagehaul--dev-blue?style=flat" alt="Built by pagehaul-dev"></a>
  <a href="https://github.com/pagehaul-dev/pagehaul/graphs/contributors"><img src="https://img.shields.io/badge/Contributors-👥-green?style=flat" alt="Contributors"></a>
  <a href="https://github.com/sponsors/pagehaul-dev"><img src="https://img.shields.io/badge/Sponsor-💖-pink?style=flat" alt="Sponsor"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-lightgrey?style=flat" alt="MIT License"></a>
  <a href="https://github.com/pagehaul-dev/pagehaul/issues"><img src="https://img.shields.io/badge/Report%20a%20bug-🐛-orange?style=flat" alt="Report a bug"></a>
</p>
