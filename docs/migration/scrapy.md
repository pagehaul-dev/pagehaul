# Migrating from Scrapy to pagehaul

> **Migration difficulty: Hard** — Scrapy's middleware/pipeline architecture, distributed crawling, and ecosystem have no direct pagehaul equivalents.

> **Who this for:** Python teams using Scrapy for web scraping who want less setup overhead, MCP integration for AI agents, and don't need Scrapy's full middleware/pipeline architecture.
>
> **SEO targets:** Scrapy alternative, pagehaul vs Scrapy, lightweight web scraper Python alternative, Scrapy replacement CLI

## Why Switch?

| Dimension | Scrapy | pagehaul |
|-----------|--------|----------|
| **Language** | Python | Node.js |
| **Architecture** | Framework (spiders, middleware, pipelines) | CLI tool (single binary pipeline) |
| **Setup time** | Minutes (project scaffolding, settings, deps) | Seconds (single install command) |
| **JS rendering** | Plugin only (scrapy-playwright, ~200MB+) | Built-in, auto-tiered |
| **SSRF protection** | Weak (file:// blocking only) | Full (DNS + IP + per-hop redirect) |
| **MCP server** | None | Built-in (6 tools) |
| **Markdown output** | None (raw HTML or custom pipeline) | Default output format |
| **Idle RAM** | ~100MB (Scrapy shell) | 70-120MB idle |
| **License** | BSD-3-Clause | MIT |
| **Learning curve** | Steep (Twisted, async patterns, settings.py) | Flat (one command) |

**Scrapy still wins at:** Massive ecosystem (Scrapy Cloud, Scrapyd, Splash), 15+ years of battle-tested middleware, distributed crawling (Scrapy Cluster), feed exports (JSON/CSV/XML), pipeline architecture for data processing, robots.txt compliance, retry/throttle/dedup middleware, and the Python data science ecosystem integration.

## Feature Mapping

| Scrapy Feature | pagehaul Equivalent | Notes |
|----------------|-------------------|-------|
| `scrapy crawl <spider>` | `pagehaul crawl <url>` | pagehaul uses best-first crawl, not custom spiders |
| `scrapy parse` / shell | `pagehaul scrape <url>` | Interactive exploration vs CLI fetch |
| CSS selectors (`response.css()`) | `--extract='field=selector|attr'` | Both use CSS selectors |
| XPath (`response.xpath()`) | CSS selectors only | pagehaul doesn't support XPath |
| `scrapy.Item` + pipelines | `--format=json` → your pipeline | No built-in data transformation |
| `scrapy-playwright` (JS) | `--tier=balanced` or `heavy` | Auto-detection vs manual plugin config |
| `scrapy.cfg` + `settings.py` | `scrape.config.json` or CLI flags | Simpler config, fewer options |
| `FEED_EXPORT` settings | `--out=<file>` | One output, not multiple formats simultaneously |
| Scrapy Shell (`scrapy shell`) | `pagehaul scrape <url> --format=html` | Interactive vs automated |
| `scrapy.Item` loaders | `--extract='field=selector|attr'` | Structured extraction without Item class |
| Middleware stack | Not available | pagehaul has no middleware extensibility |
| `scrapy crawl -a param=value` | CLI flags or config file | Simpler parameter passing |

## Installation

**Scrapy:**
```bash
pip install scrapy
# Or with JS support:
pip install scrapy scrapy-playwright
playwright install chromium

# Typical project setup:
scrapy startproject myproject
cd myproject
# Edit settings.py, create spiders/, configure pipelines
# Dependencies: Twisted, lxml, pyOpenSSL, + your middleware stack
```

**pagehaul:**
```bash
npm install -g pagehaul
# Or from source:
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install && npm link
# Done. No project scaffolding needed.
```

## Side-by-Side Code Examples

### Scrape a page's content

**Scrapy:**
```python
# myproject/spiders/example.py
import scrapy

class ExampleSpider(scrapy.Spider):
    name = 'example'
    start_urls = ['https://example.com']

    def parse(self, response):
        yield {
            'title': response.css('h1::text').get(),
            'content': response.css('article p::text').getall(),
            'url': response.url,
        }

# Run: scrapy crawl example -o output.json
```

**pagehaul:**
```bash
pagehaul scrape https://example.com
# Or for structured data:
pagehaul extract https://example.com --extract='title=h1|text, content=article p|text'
```

### Crawl with depth limit

**Scrapy:**
```python
class DocsSpider(scrapy.Spider):
    name = 'docs'
    start_urls = ['https://docs.example.com']
    custom_settings = {
        'DEPTH_LIMIT': 2,
        'CLOSESPIDER_PAGECOUNT': 10,
        'CLOSESPIDER_ITEMCOUNT': 0,
    }

    def parse(self, response):
        yield {
            'url': response.url,
            'title': response.css('h1::text').get(),
            'text': response.css('body ::text').getall(),
        }
        # Follow links
        for link in response.css('a::attr(href)').getall():
            yield response.follow(link, callback=self.parse)
```

**pagehaul:**
```bash
pagehaul crawl https://docs.example.com --crawl-depth=2 --crawl-max-pages=10
# SSRF protection, same-domain scoping, JSONL output
# No spider class, no settings, no Twisted reactor
```

### Batch processing

**Scrapy:**
```python
# urls.txt — one URL per line
# scrapy.cfg needs Feed export settings
# Or use scrapy parse for single URL:
# scrapy parse https://example.com --callback parse
```

**pagehaul:**
```bash
# urls.txt — one URL per line; --out is a DIRECTORY in batch mode (one file per URL)
pagehaul --batch=urls.txt --out=results/
```

### MCP server (AI agent integration)

**Scrapy:**
```python
# No MCP server. Scrapy is a scraping framework, not an agent tool.
# Integration requires custom code:
# 1. Write a Scrapy spider
# 2. Run it, output to file
# 3. Feed file to your AI agent
# No standard MCP bridge exists.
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
```bash
# Your AI agent now has scrape/crawl/extract/map tools
# No custom code needed
```

## What You Lose

Be honest — Scrapy is a more mature, extensible framework:

1. **Middleware stack** — Scrapy's request/response middleware pipeline is infinitely extensible (user-agent rotation, cookie handling, authentication, caching). pagehaul has no middleware system.
2. **Pipeline architecture** — Scrapy pipelines clean, validate, and store data (JSON, CSV, databases). pagehaul outputs raw formats.
3. **Distributed crawling** — Scrapy Cluster + Scrapyd distributes crawls across machines. pagehaul is single-machine.
4. **Scrapy Cloud** — Managed scraping infrastructure (Zyte). pagehaul is self-hosted only.
5. **Feed exports** — Scrapy simultaneously outputs JSON, CSV, XML, S3, FTP. pagehaul outputs one format at a time.
6. **Python ecosystem** — If your data pipeline is pandas/dbt/Airflow, Scrapy integrates natively. pagehaul is Node.js.
7. **15+ years of middleware** — User-agent rotation, cookie management, authentication, caching — all battle-tested. pagehaul has basic proxy rotation only.
8. **XPath support** — Scrapy supports CSS + XPath. pagehaul supports CSS only.
9. **robots.txt** — Scrapy respects robots.txt by default. pagehaul's crawl mode has basic compliance.

## Migration Steps

1. **Scope your Scrapy project.** List all spiders, middlewares, pipelines, and extensions. Most projects use 20% of Scrapy's features.

2. **If you only use basic spiders (parse + yield):** Replace with `pagehaul scrape <url>` or `pagehaul extract --extract='...'`. Done.

3. **If you use pipelines:** Keep your existing pipeline code but replace the spider with pagehaul as the data source. pagehaul outputs JSON → your pipeline processes it.

4. **If you use middleware:** Audit which middlewares you actually use:
   - User-agent rotation → `--proxy-list` on `scrape`; `crawl` takes a single `--proxy`
   - Cookie middleware → `--session=<name>` persists cookies on `scrape`; `crawl` has no session seam
   - Authentication → pagehaul has no Basic/Digest auth. It replays a credential you already have (`--header` on `scrape` only, and custom headers do not reach tier 0 — see [Authenticated scraping](../recipes/auth-scraping.md))
   - Custom middleware → You'll need to reimplement or keep Scrapy for these

5. **If you use distributed crawling:** pagehaul doesn't replace this. Keep Scrapy + Scrapyd for distributed jobs. Use pagehaul for single-machine scraping.

6. **Replace the run command.** `scrapy crawl spider -o output.json` → `pagehaul crawl <url> --out=output.jsonl`.

7. **Test output quality.** Compare pagehaul's Markdown/JSON against Scrapy's spider output. pagehaul's Readability extraction often produces cleaner content than Scrapy's raw text extraction.

8. **Adopt incrementally.** The pragmatic migration: use pagehaul for new scraping tasks, keep Scrapy for existing complex spiders. Migrate spiders one at a time as they need maintenance.

## The Honest Recommendation

**Don't migrate fully.** Scrapy and pagehaul serve different purposes:

- **Scrapy** = full-featured scraping framework for complex, production-grade crawling pipelines
- **pagehaul** = lightweight CLI for quick scraping, MCP integration, and AI agent workflows

The best pattern: use pagehaul for ad-hoc scraping and AI agent integration, keep Scrapy for production pipelines that need middleware, distributed crawling, or pipeline processing. They're complementary, not competitors.
