<!-- GENERATED from README.md — do not edit. Edit the root file, then run: node scripts/sync-shipped-docs.mjs -->
# pagehaul — Open-Source Node.js Web Scraper with MCP Server for LLM Agents

<p align="center">
  <img src="https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/assets/cover/pagehaul-readme-cover.svg" alt="pagehaul — lightweight web scraper CLI" style="width:100%;max-width:1400px;height:auto;" loading="lazy">
</p>

**8 dependencies. Under ~110MB for the HTTP tiers, 2.7GB when you need a browser. ~2,364 tests. One scraper.**

Scrape from a $5 VPS, laptop, or your phone — no cloud, no API keys, no Docker. pagehaul is a lightweight web scraping CLI for Node.js that auto-escalates from plain HTTP to headless browser only when a page's content fails a quality gate — you never configure, tune, or babysit. Output is clean Markdown, HTML, or JSON, ready for LLM pipelines.

**Zero cloud. No Docker required. Zero API keys. SSRF-safe by default.** The self-hosted web scraper that runs on the machine you already own.

**[Install](#-install)** · **[See how it compares →](#how-pagehaul-compares)**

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

**[Install](#-install)** · **[Quick Start](#quick-start)** · **[Features](#-features)** · **[Why pagehaul?](#why-pagehaul)** · **[Comparison](#how-pagehaul-compares)** · **[How Auto-Tier Works](#-how-auto-tier-works)** · **[For AI Agents](#-web-scraper-for-ai-agents)** · **[Security](#-security--ssrf-protection)** · **[FAQ](#-faq)** · **[Sponsors](#-sponsors)**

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

Scraping shouldn't require a cloud account, an API key, or a dependency tree you have to audit. Today you pick between a paid SaaS (your data on their servers, a bill that grows with usage) and a framework that costs an afternoon to wire up. pagehaul is the third option: one install, 8 dependencies, no Docker, no API key — a self-hosted web scraper that runs on hardware you already own.

**The developer frustrations pagehaul solves:**

- "I just need clean Markdown from one URL — why do I need Docker, a heavy dependency tree, and an API key?"
- "My scraper broke because the target site added Cloudflare Turnstile."
- "I'm paying $50/month for a scraping API when the data never leaves my VPS."
- "I need to feed web content to my LLM but raw HTML is 10x the tokens."
- "I need a web scraper without an API key that runs on my $5 VPS."

> **⚠️ Why now:** SSRF in AI tooling is not hypothetical. CVE-2026-33626 (CVSS 7.5) is an SSRF in LMDeploy's vision module, where `load_image()` fetched arbitrary URLs without validating internal IPs — a proof of concept was published at disclosure. pagehaul is built so an agent pointed at a URL can't be turned against your own network — most alternatives don't ship this protection.

**Why teams choose pagehaul:**

- **Most pages never need a browser.** 4-tier auto-escalation starts at plain HTTP (~70MB) and escalates only when quality gates fail — headless browser automation without the configuration. Saves RAM, speeds up bulk scraping.
- **Runs anywhere.** $5 VPS, laptop, Android/Termux. The HTTP tiers need under ~110MB; 2.7GB is what the browser tiers want with the OS included.
- **MCP built in.** One config line — no Docker, no extra server. An MCP server for Claude Code and Cursor that feeds clean web content to any AI agent.
- **Security first.** SSRF-safe URL fetching for untrusted input — per-hop redirect validation, private IP blocking, built for AI agents from day one.
- **Clean output by default.** Markdown, HTML, JSON, or citation format. Readability extraction — token-efficient output your LLM can actually use.

Built as a self-hosted web scraper for AI agents, privacy-sensitive scraping, and resource-constrained environments. Your data never leaves your device.

**[Get started →](#-install)** · **[See how it compares →](#how-pagehaul-compares)**

---

## How pagehaul compares

Most scraping setups pick a mode and stay in it. A plain HTTP client is fast and cheap but returns an
empty shell on any JavaScript-heavy page; a headless browser renders everything but costs ~300MB and
seconds per page, on every page. pagehaul starts at plain HTTP and escalates one tier only when the
extracted content fails a quality gate — `autoEscalate` in `src/lib/tier-decision.mjs`, scored by
`assessFinalOutput`. That is the whole design; the rest is plumbing.

| Fact | Value | Enforced by |
|---|---|---|
| Runtime dependencies | 8 | `package.json` `dependencies` |
| Tiers, cheapest first | `ultralight` → `light` → `balanced` → `heavy` | `src/lib/constants.mjs` `TIER_ORDER` |
| Tiers that launch a browser | the last two only | same |
| MCP tools | 6 — `scrape`, `crawl`, `extract`, `map`, `watch`, `bulk_scrape` | `src/lib/mcp.mjs` |
| TLS fingerprints | 21 | `src/lib/tls-fingerprint.mjs` |
| Output formats | `markdown` (default), `html`, `json`, `jsonl`, `citation` | `src/lib/constants.mjs` `VALID_FORMATS` |
| Token reduction | 65-82% vs raw HTML, median 73% (citation + Readability, 5-page corpus) | `benchmark/corpus/README.md` |
| License | MIT | `LICENSE` |

The token figure is the one worth distrusting, so here is where it comes from. It was measured over a
five-page corpus recorded in `benchmark/corpus/README.md`, and "tokens" there means characters ÷ 4 — an
approximation, not a tokenizer count. `src/tests/shipped-docs-parity.test.mjs` fails the suite if the
number above drifts from the corpus file, so it is a number a test defends rather than a number a
marketing page repeats.

If you want a hosted crawling API with a billing relationship and someone else paging at 3am, use one.
pagehaul is the opposite trade: you run it, the data stays on your machine, and there is no account.

**[Get started →](#-install)** · **[See how it compares →](#how-pagehaul-compares)**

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

Measured in-session on `benchmark/.fresh-audit/2026-11-19/` (N=5 runs per page per tier, run 1 discarded as warm-up; median of runs 2-5) against fixture pages served at http://127.0.0.1:17717 by `benchmark/fixture-server.mjs` (127.0.0.1 only, stdlib only). Same fixture set, same driver pattern, N=5 per page for Crawl4AI, Scrapy, Crawlee — every cell reports N, min, and max. Firecrawl self-hosted verified keyless via `USE_DB_AUTHENTICATION=false` but not running on this box (see GAPs below), so its cells read "not measured" — a gap, not a zero.

Browser tier RAM includes Node.js only — Chromium subprocess adds ~200-350MB. `auto` mode escalates ultralight → heavy, stops at first tier that passes the quality gate.

### Speed per page (median wall ms; N = effective/total)

| Page | pagehaul ultralight | pagehaul light | pagehaul balanced | Crawl4AI | Scrapy | Crawlee | Firecrawl (self-hosted) |
|---|---|---|---|---|---|---|---|
| static | 541 ms (n=4/5, 531–558) | 556.5 ms (n=4/5, 534–575) | 1,440.5 ms (n=4/5, 1,326–1,594) | 2,550.5 ms (n=4/5, 2,519–2,592) | 299.5 ms (n=4/5, 292–372) | 427 ms (n=4/5, 396–455) | not measured |
| article | 607.5 ms (n=4/5, 600–746) | 571.5 ms (n=4/5, 541–615) | 1,553 ms (n=4/5, 1,394–1,637) | 2,591 ms (n=4/5, 2,519–2,918) | 304 ms (n=4/5, 295–346) | 451.5 ms (n=4/5, 444–561) | not measured |
| spa | 1,420.5 ms (n=4/5, 1,265–1,482) | 1,066 ms (n=4/5, 1,030–1,133) | 2,185.5 ms (n=4/5, 2,151–2,244) | 2,568.5 ms (n=4/5, 2,513–2,692) | 308.5 ms (n=4/5, 298–317) | 480 ms (n=4/5, 436–512) | not measured |
| docs | 609 ms (n=4/5, 577–625) | 509.5 ms (n=4/5, 492–556) | 1,546 ms (n=4/5, 1,502–1,585) | 2,652 ms (n=4/5, 2,589–2,774) | 307.5 ms (n=4/5, 299–319) | 434 ms (n=4/5, 412–454) | not measured |
| challenge | 652 ms (n=4/5, 624–679) | 595 ms (n=4/5, 582–611) | 1,210 ms (n=4/5, 1,159–1,301) | 3,012 ms (n=4/5, 2,664–4,320) | 330.5 ms (n=4/5, 325–341) | 471.5 ms (n=4/5, 445–504) | not measured |
| waf | 303.5 ms (n=4/5, 290–406) | 344.5 ms (n=4/5, 332–410) | 1,229.5 ms (n=4/5, 1,179–1,240) | 2,841.5 ms (n=4/5, 2,780–2,877) | 326.5 ms (n=4/5, 320–383) | 571.5 ms (n=4/5, 543–673) | not measured |
| spa-heavy | 1,333.5 ms (n=4/5, 1,284–1,350) | 1,290.5 ms (n=4/5, 1,241–1,334) | 2,424 ms (n=4/5, 2,359–2,496) | 2,903.5 ms (n=4/5, 2,704–3,055) | 329.5 ms (n=4/5, 309–341) | 487.5 ms (n=4/5, 450–494) | not measured |
| redirect-chain_1 | 635.5 ms (n=4/5, 623–649) | 575.5 ms (n=4/5, 574–590) | 1,616.5 ms (n=4/5, 1,576–1,697) | 2,681.5 ms (n=4/5, 2,667–2,774) | 346.5 ms (n=4/5, 337–391) | 465.5 ms (n=4/5, 453–494) | not measured |
| large | 1,730 ms (n=4/5, 1,675–1,781) | 1,361.5 ms (n=4/5, 1,331–1,573) | 3,192.5 ms (n=4/5, 3,086–3,385) | 4,029.5 ms (n=4/5, 3,637–5,855) | 367 ms (n=4/5, 345–401) | 515 ms (n=4/5, 455–635) | not measured |

### Peak tree RSS (median MB; N = effective/total)

| Page | ultralight | light | balanced |
|---|---|---|---|
| static | 94 MB (n=4, 92–97) | 103 MB (n=4, 102–104) | 595 MB (n=4, 590–608) |
| article | 93 MB (n=4, 93–99) | 102 MB (n=4, 99–104) | 596 MB (n=4, 583–617) |
| spa | 139 MB (n=4, 135–141) | 149 MB (n=4, 142–154) | 588 MB (n=4, 584–598) |
| docs | 93 MB (n=4, 91–98) | 98 MB (n=4, 95–99) | 593 MB (n=4, 589–613) |
| challenge | 93 MB (n=4, 91–94) | 99 MB (n=4, 94–100) | 593 MB (n=4, 576–596) |
| waf | 77 MB (n=4, 66–78) | 79 MB (n=4, 77–84) | 586 MB (n=4, 581–602) |
| spa-heavy | 139 MB (n=4, 138–144) | 149 MB (n=4, 138–156) | 597 MB (n=4, 588–606) |
| redirect-chain_1 | 96 MB (n=4, 90–97) | 99 MB (n=4, 96–100) | 589 MB (n=4, 584–598) |
| large | 219 MB (n=4, 203–232) | 268 MB (n=4, 262–274) | 693 MB (n=4, 669–718) |

### Crawl throughput — docs tree /docs/ (pages/s, tier=ultralight)

- Pages crawled per run: median 6 (n=2/3)
- Wall time per crawl: median 10,120 ms (10,021–10,219 ms)
- Throughput: **0.59 pages/s** (median of per-run pages ÷ wall s)
- Crawl4AI / Scrapy / Crawlee crawl throughput: not measured on this box.

### Quality & failure modes (completion rate, content extracted, top failure)

| Tool | Page | Completion | Content (markdown chars, median) | Top failure mode |
|---|---|---|---|---|
| pagehaul | static | 100% | 626 | — |
| pagehaul | article | 100% | 1,645 | — |
| pagehaul | spa | 100% | 63 | — |
| pagehaul | docs | 100% | 340 | — |
| pagehaul | challenge | 100% | 327 | — |
| pagehaul | waf | 0% | 0 | exit_code=2 |
| pagehaul | spa-heavy | 100% | 42 | — |
| pagehaul | redirect-chain_1 | 100% | 67 | — |
| pagehaul | large | 100% | 500,061 | — |
| crawl4ai | static | 100% | 563 | — |
| crawl4ai | article | 100% | 2,156 | — |
| crawl4ai | spa | 100% | 435 | — |
| crawl4ai | docs | 100% | 475 | — |
| crawl4ai | challenge | 100% | 311 | — |
| crawl4ai | waf | 0% | 194 | exit_code=? |
| crawl4ai | spa-heavy | 100% | 45,718 | — |
| crawl4ai | redirect-chain_1 | 100% | 67 | — |
| crawl4ai | large | 100% | 2,000,046 | — |
| scrapy | static | 100% | 434 | — |
| scrapy | article | 100% | 1,887 | — |
| scrapy | spa | 100% | 1,485 | — |
| scrapy | docs | 100% | 239 | — |
| scrapy | challenge | 100% | 536 | — |
| scrapy | waf | 0% | 0 | no item returned (spider yielded nothing) |
| scrapy | spa-heavy | 100% | 2,692 | — |
| scrapy | redirect-chain_1 | 100% | 64 | — |
| scrapy | large | 100% | 2,000,034 | — |
| crawlee | static | 100% | 486 | — |
| crawlee | article | 100% | 1,935 | — |
| crawlee | spa | 100% | 1,529 | — |
| crawlee | docs | 100% | 284 | — |
| crawlee | challenge | 100% | 859 | — |
| crawlee | waf | 100% | 0 | — |
| crawlee | spa-heavy | 100% | 2,791 | — |
| crawlee | redirect-chain_1 | 100% | 64 | — |
| crawlee | large | 100% | 0 | — |

- Completion: runs returning usable content (ok=true) ÷ effective runs (warm-up run 1 discarded).
- Content: median markdown length extracted; 0 means the tool saw no usable content (challenge unsolved, WAF blocked, etc.).
- Top failure mode: most frequent error string among failed runs; `—` when all runs succeeded or nothing was measured.

### Summary of what the numbers defend

**pagehaul wins where it should:** on the HTTP tiers pagehaul beats Crawl4AI on every page (ultralight 541–1,730 ms vs Crawl4AI 2,550–4,030 ms) because Crawl4AI launches a browser for everything. pagehaul also crawls at 0.59 pages/s measured end-to-end.

**pagehaul loses where the architecture demands it:** Scrapy and Crawlee are plain-HTTP crawlers — no SSRF validation, no per-hop redirect checks, no quality gate, no browser fallback. They return in ~300–370 ms on every page because they never touch a browser and never validate. pagehaul's SSRF-by-default path (every URL through DNS + IP classification + private-IP blocking + NUL-byte defense, see [Security & SSRF Protection](#security--ssrf-protection)) plus its Readability quality gate add overhead that raw HTTP clients don't pay. That overhead is the security product, not a bug.

**Where competitors fail honestly:** crawlee reports 100% completion with 0 extracted chars on `waf` and `large` — it returns ok=true with an empty body on a 403 page, and can't extract from plain text. crawl4ai returns 194 chars (partial WAF page) with exit failure on `waf`. scrapy returns nothing on `waf`. pagehaul is the only tool that exits non-zero on `waf` (exit_code=2) — it tells you the page was blocked instead of handing you an empty shell.

**Not measured, not claimed:** Firecrawl self-hosted status is verified keyless (`USE_DB_AUTHENTICATION=false`, port 3002, podman-compose compatible) but the stack could not run on this guest (self-hosted Playwright/Chromium + 6 backing services exceeds the MemAvailable ≥ 1800 MB idle gate). Crawl4AI/Scrapy/Crawlee crawl throughput was not measured on this box. The "70–120 MB idle RAM" headline was not re-verified this run. These are gaps — see `benchmark/.fresh-audit/2026-11-19/REPORT.md` for the full GAP list.

Scope caveat: fixtures are small, same-origin, localhost pages. Numbers defend comparisons on this fixture set only — not the live web, proxies, or WAFs. Single-tenant guest, no concurrent users.

| Metric | Value |
|---|---|
| **Runtime dependencies** | 8 |
| **Idle RAM** | ~70-120MB (headline not re-verified in this audit run; per-scrape peaks above) |
| **Minimum RAM** | Under ~110MB for HTTP tiers; 2.7GB (including OS) for browser tiers |
| **Tests** | ~2,364 |
| **Token savings** | 65-82% vs raw HTML, median 73% (citation + Readability, 5-page corpus) |
| **License** | MIT |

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

**How does this compare to Firecrawl, Crawl4AI, Scrapy, Crawlee?**
They're not all the same category. Firecrawl is a SaaS — its self-hosted stack is verified keyless (`USE_DB_AUTHENTICATION=false`, port 3002, podman-compose compatible) but not measured here (the self-hosted Playwright/Chromium + 6 backing services exceeds this box's idle-memory gate, see GAPs in `benchmark/.fresh-audit/2026-11-19/REPORT.md`). Crawl4AI, Scrapy, and Crawlee are open-source libraries you self-host, no API key, no SaaS tiers — they're category-mates for pagehaul, not a billing relationship.

pagehaul runs where you already run things — one `npm install`, no account, no API key, no per-request bill — and it escalates to a headless browser only when a page actually needs one, so the cheap path stays cheap. The cost is that you own the infrastructure: no managed proxy pool, no hosted queue, no SLA. See [How pagehaul compares](#how-pagehaul-compares) for the facts this page stands behind, each with the file that enforces it.

**Why is pagehaul slower than Scrapy/Crawlee on static pages?**
By design. Scrapy and Crawlee are plain-HTTP crawlers: no SSRF validation, no per-hop redirect checks, no quality gate, no browser fallback. They return in ~300–370 ms on every page because they never touch a browser and never validate a URL. pagehaul runs every URL through SSRF protection (DNS + IP classification, private-IP blocking, NUL-byte defense, per-hop redirect validation) plus a Readability quality gate before it returns anything. That overhead is the security product — pages you scrape with pagehaul can't be turned against your own network — not a bug. On the HTTP tiers pagehaul still beats Crawl4AI (which launches a browser for everything) on every page measured. Full data: `benchmark/.fresh-audit/2026-11-19/`.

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
| [docs/recipes/README.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/recipes/README.md)                   | 🍳 Usage recipe gallery (10 examples)                            |
| [docs/ERROR-CODES.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ERROR-CODES.md)                         | 🔢 Error code reference                                          |
| [docs/INCIDENT-CHECKLIST.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/INCIDENT-CHECKLIST.md)           | 🚨 Incident response checklist                                   |
| [SKILL.md](SKILL.md)                                               | 🤖 MCP agent onboarding guide                                    |
| [TESTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/TESTING.md)                                           | 🏗️ Test matrix and procedures                                    |
| [docs/ARCHITECTURE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ARCHITECTURE.md)                       | 📐 Architecture overview and module map                          |
| [docs/FAQ.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/FAQ.md)                                         | ❓ Frequently asked questions                                    |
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

Pull from GHCR or build locally. The `-e PAGEHAUL_HOST=0.0.0.0` is what makes the published port
reachable — without it the server binds container loopback and the mapping is inert. It also means the
container is reachable from outside, so set `PAGEHAUL_API_KEY` when that port is exposed beyond the machine.

```bash
# HTTP-only (~60MB distroless image) — ultralight + light tiers, multi-arch (amd64/arm64)
podman build -f Dockerfile.lite -t pagehaul:lite .
podman run --rm -p 7718:7717 -e PAGEHAUL_HOST=0.0.0.0 pagehaul:lite

# Full (~450MB image) — all 4 tiers with Chromium, multi-arch (amd64/arm64)
podman build -f Dockerfile.full -t pagehaul:full .
podman run --rm -p 7717:7717 -e PAGEHAUL_HOST=0.0.0.0 pagehaul:full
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
