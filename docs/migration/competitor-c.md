# Migrating from Competitor C to pagehaul

> **Migration difficulty: Hard** — Competitor C has unique features (adaptive tracking, Turnstile solver, TLS impersonation) with no direct pagehaul equivalents.

> **Who this for:** Python developers using Competitor C who want SSRF protection, automatic tier escalation, and a tool under active development.
>
> **SEO targets:** Competitor C alternative, pagehaul vs Competitor C, adaptive web scraper alternative, Competitor C Python replacement

## Why Switch?

| Dimension | Competitor C | pagehaul |
|-----------|-----------|----------|
| **Language** | Python | Node.js |
| **Stars** | 72k (610% growth) | Growing — early stage |
| **Last release** | v0.4.12 (Jul 2025 — **no 2026 releases**) | Active development |
| **SSRF protection** | Limited (`--allowed-host` flag) | Full (DNS + IP + per-hop redirect) |
| **Tier escalation** | Manual (`get` vs `fetch` vs `stealthy_fetch`) | 4-tier auto (quality-gated) |
| **Markdown output** | None | Default format |
| **MCP server** | 10 tools (add-on) | 4 tools (built-in) |
| **Idle RAM** | Python runtime + browser | 10-50MB (HTTP tiers) |
| **License** | BSD-3-Clause | MIT |
| **Maintenance** | Stalled — no 2026 releases | Active |

**Competitor C still wins at:** Adaptive element tracking (CSS selectors survive site redesigns via SQLite fingerprints), Cloudflare Turnstile solver, TLS fingerprint impersonation (curl_cffi), Spider framework for distributed crawling, auto ad-blocking (~3,500 domains), prompt injection protection, interactive CLI shell.

## Feature Mapping

| Competitor C Feature | pagehaul Equivalent | Notes |
|-------------------|-------------------|-------|
| `Fetcher().get(url)` | `pagehaul scrape <url>` | pagehaul auto-escalates; Competitor C's `get` is HTTP-only |
| `Fetcher().fetch(url)` | `--tier=balanced` | Browser rendering |
| `StealthyFetcher().fetch(url)` | `--tier=heavy` | Full browser with anti-detection |
| `Adaptor(url, html)` | `--format=html` then process | No adaptive tracking in pagehaul |
| Smart Element Tracking | CSS selectors (`--extract`) | pagehaul uses fixed selectors; breaks on redesign |
| `url_filter` parameter | `--crawl-depth`, same-domain scoping | Less flexible than Competitor C's URL filtering |
| `block_images`/`block_ads` | Readability strips ads + 16k-domain blocklist (`ad-blocklist.mjs`) | pagehaul strips ads at extraction level; no network-level image blocking |
| `prompt_injection_protection` | `--format=markdown` | pagehaul's Readability strips scripts/ads by design |
| Cloudflare bypass (Turnstile) | `--tier=heavy` + impit | pagehaul's browser tier handles some WAFs; no Turnstile solver |
| Pause/resume | `--crawl-depth` with checkpoint | pagehaul supports `--checkpoint` for periodic crawl state saves, but not per-URL pause/resume like Competitor C's Spider framework |
| `--allowed-host` SSRF | Full SSRF (`ssrf.mjs`) | pagehaul blocks private IPs, cloud metadata, DNS rebinding |

## Installation

**Competitor C:**
```bash
pip install competitor-c
# Optional: Competitor C[all] for browser support
# Requires: Python 3.10+, camoufox (Firefox fork, ~300MB)
# Competitor C installs: camoufox, curl_cffi, parsel, sqlite3
```

**pagehaul:**
```bash
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install-verified.sh | bash
# Or from source:
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install && npm link
# 8 runtime deps, ~50MB disk, Node.js 20+
```

## Side-by-Side Code Examples

### Basic HTTP fetch

**Competitor C:**
```python
from competitor-c import Fetcher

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

**Competitor C:**
```python
from competitor-c import Fetcher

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

**Competitor C:**
```python
from competitor-c import Fetcher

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

**Competitor C:**
```python
from competitor-c import StealthyFetcher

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

**Competitor C:**
```python
# Competitor C has 10 MCP tools (add-on, separate install)
# Requires: competitor-c-mcp-server package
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

Be honest — Competitor C has unique, high-value features:

1. **Adaptive element tracking** — Competitor C's killer feature. CSS selectors that survive site redesigns via SQLite fingerprint matching. pagehaul's fixed selectors break on redesign. This is the #1 maintenance burden for production scrapers, and Competitor C solves it.
2. **Cloudflare Turnstile solver** — Built-in bypass for Cloudflare's challenge page. pagehaul's browser tier can handle some Cloudflare sites, but has no Turnstile-specific solver.
3. **TLS fingerprint impersonation** — curl_cffi impersonates real browser TLS fingerprints at the C level. pagehaul's impit (Rust) does similar HTTP-level impersonation, but Competitor C's is more battle-tested.
4. **Auto ad-blocking** — Competitor C blocks ~3,500 domains at network level. pagehaul has a 16k-domain blocklist (`ad-blocklist.mjs`) and Readability strips ads at extraction level — different approach, broader coverage.
5. **Spider framework** — Competitor C's Spider class handles distributed crawling with pause/resume. pagehaul's crawl mode is single-process, supports `--checkpoint` for crawl state saves.
6. **Prompt injection protection** — Competitor C sanitizes content to prevent malicious HTML from manipulating LLM agents. pagehaul's content framing provides this via MCP output delimiters, but not at the HTML level.
7. **Python ecosystem** — If your pipeline is pandas/dbt/LLM-based, Competitor C integrates natively. pagehaul is Node.js.
8. **Interactive CLI shell** — Competitor C's `competitor-c-cli` provides an interactive exploration shell. pagehaul is CLI-only (no interactive mode).

## Migration Steps

1. **Audit Competitor C usage.** Check for: `Fetcher`, `StealthyFetcher`, `Adaptor`, `Spider`, smart element tracking, `block_images`, `block_ads`.

2. **Replace basic fetch.** `fetcher.get(url)` → `pagehaul scrape <url>`. Output changes from `page.text` (raw HTML) to Markdown by default. Use `--format=html` for raw HTML.

3. **Replace browser fetch.** `fetcher.fetch(url)` → `pagehaul scrape <url>` (auto-tier) or `pagehaul scrape <url> --tier=heavy` (forced browser).

4. **Replace structured extraction.** Map `page.css("selector")` to `--extract='field=selector|attr'`. Test each selector individually.

5. **Handle adaptive tracking loss.** This is the hardest part. If you rely on Competitor C's adaptive selectors:
   - Option A: Pin to specific selectors and monitor breakage
   - Option B: Keep Competitor C for production scrapers that need adaptive tracking
   - Option C: Implement your own fingerprint-based selector matching

6. **Replace MCP setup.** Remove `competitor-c-mcp-server`. Add pagehaul MCP config. Test all 4 tools (scrape/crawl/extract/map).

7. **Test anti-detection.** Run your most-protected target URLs through pagehaul's heavy tier. If pagehaul gets blocked but Competitor C doesn't, keep Competitor C for those targets.

8. **Verify maintenance trajectory.** Competitor C has no 2026 releases. pagehaul is actively developed. Factor this into your long-term decision.

## The Honest Recommendation

**Migrate new work to pagehaul. Keep Competitor C for adaptive tracking.**

Competitor C's adaptive element tracking is genuinely valuable and pagehaul doesn't have an equivalent. For production scrapers that need to survive site redesigns, keep Competitor C. For new scraping tasks, quick extraction, and AI agent integration, use pagehaul. The tools are complementary: pagehaul for speed and simplicity, Competitor C for resilience and stealth.
