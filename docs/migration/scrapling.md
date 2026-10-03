# Migrating from scrapling to pagehaul

> **Migration difficulty: Hard** — scrapling has unique features (adaptive tracking, Turnstile solver, TLS impersonation) with no direct pagehaul equivalents.

> **Who this for:** Python developers using scrapling who want SSRF protection, automatic tier escalation, and a tool under active development.
>
> **SEO targets:** scrapling alternative, pagehaul vs scrapling, adaptive web scraper alternative, scrapling Python replacement

## Why Switch?

| Dimension | scrapling | pagehaul |
|-----------|-----------|----------|
| **Language** | Python | Node.js |
| **Stars** | 72k (610% growth) | Growing — early stage |
| **Last release** | v0.4.12 (Jul 2025 — **no 2026 releases**) | Active development |
| **SSRF protection** | Limited (`--allowed-host` flag) | Full (DNS + IP + per-hop redirect) |
| **Tier escalation** | Manual (`get` vs `fetch` vs `stealthy_fetch`) | 4-tier auto (quality-gated) |
| **Markdown output** | None | Default format |
| **MCP server** | 10 tools (add-on) | 6 tools (built-in) |
| **Idle RAM** | Python runtime + browser | 70-120MB idle |
| **License** | BSD-3-Clause | MIT |
| **Maintenance** | Stalled — no 2026 releases | Active |

**scrapling still wins at:** Adaptive element tracking (CSS selectors survive site redesigns via SQLite fingerprints), Cloudflare Turnstile solver, TLS fingerprint impersonation (curl_cffi), Spider framework for distributed crawling, auto ad-blocking (~3,500 domains), prompt injection protection, interactive CLI shell.

## Feature Mapping

| scrapling Feature | pagehaul Equivalent | Notes |
|-------------------|-------------------|-------|
| `Fetcher().get(url)` | `pagehaul scrape <url>` | pagehaul auto-escalates; scrapling's `get` is HTTP-only |
| `Fetcher().fetch(url)` | `--tier=balanced` | Browser rendering |
| `StealthyFetcher().fetch(url)` | `--tier=heavy` | Full browser with anti-detection |
| `Adaptor(url, html)` | `--format=html` then process | No adaptive tracking in pagehaul |
| Smart Element Tracking | CSS selectors (`--extract`) | pagehaul uses fixed selectors; breaks on redesign |
| `url_filter` parameter | `--crawl-depth`, same-domain scoping | Less flexible than scrapling's URL filtering |
| `block_images`/`block_ads` | Readability strips ads; domain blocking needs your own hosts file (`ad-blocklist.mjs` + `PAGEHAUL_BLOCKLIST_FILE`, off by default) | pagehaul strips ads at extraction level; no network-level image blocking |
| `prompt_injection_protection` | `--format=markdown` | pagehaul's Readability strips scripts/ads by design |
| Cloudflare bypass (Turnstile) | `--tier=heavy` + impit | pagehaul's browser tier + `--solve-cf` handles Cloudflare challenges |
| Pause/resume | `--crawl-depth` with checkpoint | pagehaul supports `--checkpoint` for periodic crawl state saves, but not per-URL pause/resume like scrapling's Spider framework |
| `--allowed-host` SSRF | Full SSRF (`ssrf.mjs`) | pagehaul blocks private IPs, cloud metadata, DNS rebinding |

## Installation

**scrapling:**
```bash
pip install scrapling
# Optional: scrapling[all] for browser support
# Requires: Python 3.10+, camoufox (Firefox fork, ~300MB)
# Scrapling installs: camoufox, curl_cffi, parsel, sqlite3
```

**pagehaul:**
```bash
npm install -g pagehaul
# Or from source:
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install && npm link
# 8 runtime deps, ~50MB disk, Node.js 22+
```

## Side-by-Side Code Examples

### Basic HTTP fetch

**scrapling:**
```python
from scrapling import Fetcher

fetcher = Fetcher(auto_match=False)
page = fetcher.get("https://example.com")

print(page.text)           # Raw HTML
print(page.css("h1::text"))  # CSS selector
```

**pagehaul:**
```bash
pagehaul scrape https://example.com
# Clean Markdown output. No Python import needed.
```

### Browser-rendered page

**scrapling:**
```python
from scrapling import Fetcher

fetcher = Fetcher()
page = fetcher.fetch("https://spa.example.com")  # Launches Camoufox
print(page.text)
```

**pagehaul:**
```bash
pagehaul scrape https://spa.example.com
# Auto-tier detects JS dependency, escalates to browser automatically
# No manual choice between get() and fetch()
```

### Structured extraction

**scrapling:**
```python
from scrapling import Fetcher

fetcher = Fetcher(auto_match=False)
page = fetcher.get("https://news.example.com")

articles = []
for el in page.css("article"):
    articles.append({
        "title": el.css("h2::text").get(),
        "summary": el.css("p::text").get(),
        "link": el.css("a::attr(href)").get(),
    })

import json
print(json.dumps(articles, indent=2))
```

**pagehaul:**
```bash
pagehaul extract https://news.example.com \
  --extract='title=article h2|text, summary=article p|text, link=article a|href'
# Structured extraction in one command — no Python script needed
```

### Anti-detection / stealth

**scrapling:**
```python
from scrapling import StealthyFetcher

fetcher = StealthyFetcher()
# Uses Camoufox (custom Firefox) + curl_cffi TLS impersonation
page = fetcher.fetch("https://protected.example.com")
print(page.text)
```

**pagehaul:**
```bash
pagehaul scrape https://protected.example.com --tier=heavy
# Uses patchright-core (Chromium with anti-detection)
# 25/31 on anti-detection benchmarks (same as Camoufox)
# Firefox fallback if Chromium fails
```

### MCP integration

**scrapling:**
```python
# scrapling has 10 MCP tools (add-on, separate install)
# Requires: scrapling-mcp-server package
# Configuration: more complex than pagehaul
```

**pagehaul:**
```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "npx",
      "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"]
    }
  }
}
```

## What You Lose

Be honest — scrapling has unique, high-value features:

1. **Adaptive element tracking** — scrapling's killer feature. CSS selectors that survive site redesigns via SQLite fingerprint matching. pagehaul's fixed selectors break on redesign. This is the #1 maintenance burden for production scrapers, and scrapling solves it.
2. **Cloudflare Turnstile solver** — Built-in bypass for Cloudflare's challenge page. pagehaul's browser tier can handle some Cloudflare sites, but has a Turnstile solver (`--solve-cf`, `turnstile.mjs`) — scrapling's is more battle-tested.
3. **TLS fingerprint impersonation** — curl_cffi impersonates real browser TLS fingerprints at the C level. pagehaul's impit (Rust) does similar HTTP-level impersonation, but scrapling's is more battle-tested.
4. **Auto ad-blocking** — scrapling blocks ~3,500 domains at network level. pagehaul ships no domain list: Readability strips ads at extraction level, and blocking domains from a hosts file you supply (`PAGEHAUL_BLOCKLIST_FILE`) is available but off by default. Different approach, narrower out of the box.
5. **Spider framework** — scrapling's Spider class handles distributed crawling with pause/resume. pagehaul's crawl mode is single-process, supports `--checkpoint` for crawl state saves.
6. **Prompt injection protection** — scrapling sanitizes content to prevent malicious HTML from manipulating LLM agents. pagehaul's content framing provides this via MCP output delimiters, but not at the HTML level.
7. **Python ecosystem** — If your pipeline is pandas/dbt/LLM-based, scrapling integrates natively. pagehaul is Node.js.
8. **Interactive CLI shell** — scrapling's `scrapling-cli` provides an interactive exploration shell. pagehaul is CLI-only (no interactive mode).

## Migration Steps

1. **Audit scrapling usage.** Check for: `Fetcher`, `StealthyFetcher`, `Adaptor`, `Spider`, smart element tracking, `block_images`, `block_ads`.

2. **Replace basic fetch.** `fetcher.get(url)` → `pagehaul scrape <url>`. Output changes from `page.text` (raw HTML) to Markdown by default. Use `--format=html` for raw HTML.

3. **Replace browser fetch.** `fetcher.fetch(url)` → `pagehaul scrape <url>` (auto-tier) or `pagehaul scrape <url> --tier=heavy` (forced browser).

4. **Replace structured extraction.** Map `page.css("selector")` to `--extract='field=selector|attr'`. Test each selector individually.

5. **Handle adaptive tracking loss.** This is the hardest part. If you rely on scrapling's adaptive selectors:
   - Option A: Pin to specific selectors and monitor breakage
   - Option B: Keep scrapling for production scrapers that need adaptive tracking
   - Option C: Implement your own fingerprint-based selector matching

6. **Replace MCP setup.** Remove `scrapling-mcp-server`. Add pagehaul MCP config. Test all 6 tools (scrape/crawl/extract/map/watch/bulk_scrape).

7. **Test anti-detection.** Run your most-protected target URLs through pagehaul's heavy tier. If pagehaul gets blocked but scrapling doesn't, keep scrapling for those targets.

8. **Verify maintenance trajectory.** scrapling has no 2026 releases. pagehaul is actively developed. Factor this into your long-term decision.

## The Honest Recommendation

**Migrate new work to pagehaul. Keep scrapling for adaptive tracking.**

scrapling's adaptive element tracking is genuinely valuable and pagehaul doesn't have an equivalent. For production scrapers that need to survive site redesigns, keep scrapling. For new scraping tasks, quick extraction, and AI agent integration, use pagehaul. The tools are complementary: pagehaul for speed and simplicity, scrapling for resilience and stealth.
