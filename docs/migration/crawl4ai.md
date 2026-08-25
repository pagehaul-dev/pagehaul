# Migrating from crawl4ai to pagehaul

> **Migration difficulty: Easy** — crawl4ai and pagehaul have similar mental models; most basic workflows map 1:1.

> **Who this is for:** Python developers using crawl4ai who want lower resource usage, SSRF protection, and a tool that doesn't always launch a browser.
>
> **SEO targets:** pagehaul vs crawl4ai, crawl4ai alternative, lightweight Python web scraper replacement

## Why Switch?

| Dimension | crawl4ai | pagehaul |
|-----------|----------|----------|
| **Language** | Python | Node.js |
| **Runtime deps** | 33+ | 8 |
| **Idle RAM** | 200-400MB (always launches browser) | 10-50MB (HTTP tiers) |
| **SSRF protection** | None (no DNS/IP validation for private networks) | Full (DNS + IP + per-hop redirect) |
| **Tier escalation** | None — always headless | 4-tier auto (HTTP → browser, quality-gated) |
| **MCP server** | Community (3 tools, separate install) | Built-in (4 tools, one config line) |
| **License** | Apache-2.0 | MIT |
| **Maintenance** | Stalled — no 2026 releases | Active development |

**crawl4ai still wins at:** LLM-based extraction (OpenAI/Anthropic integration), Fit Markdown (heuristic noise filtering), BM25 content ranking, Python ecosystem (Django/Flask integration), browser pooling for large crawls.

## Feature Mapping

| crawl4ai Feature | pagehaul Equivalent | Notes |
|------------------|-------------------|-------|
| `arun()` fetch | `pagehaul scrape <url>` | Auto-tier starts HTTP, escalates only on quality failure |
| `BrowserConfig()` | `--tier=balanced` or `--tier=heavy` | pagehaul chooses browser automatically |
| `LlmExtractionConfig` | Agent processes MCP output | No built-in LLM — the AI agent IS the extraction pipeline |
| `fit_markdown()` | `--format=markdown` | pagehaul uses Readability algorithm; less noise filtering than crawl4ai's heuristic |
| `CrawlerRunConfig(extract_links=)` | `pagehaul crawl <url>` | Best-first crawl with depth/limit controls |
| CSS/XPath selectors | `--extract='field=selector|attr'` | Multi-field structured extraction |
| `session_id` | `--session=<name>` | Cookie persistence with TTL auto-cleanup |
| Docker deployment | `npm install -g pagehaul` or `curl \| bash` | No Docker needed for most use cases |

## Installation

**crawl4ai:**
```bash
pip install crawl4ai
playwright install  # downloads Chromium
crawl4ai-setup     # configures browser pool
# Typical install: 200-400MB disk, Python 3.10+, pip dependency tree
```

**pagehaul:**
```bash
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install-verified.sh | bash
# Or from source:
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install && npm link
# Typical install: ~50MB disk, Node.js 20+
```

## Side-by-Side Code Examples

### Basic scrape to Markdown

**crawl4ai:**
```python
import asyncio
from crawl4ai import AsyncWebCrawler, BrowserConfig, CrawlerRunConfig

async def main():
    browser_config = BrowserConfig(headless=True)
    run_config = CrawlerRunConfig(extract_links=False)
    
    async with AsyncWebCrawler(config=browser_config) as crawler:
        result = await crawler.arun(
            url="https://example.com",
            config=run_config,
        )
        print(result.markdown)

asyncio.run(main())
```

**pagehaul:**
```bash
pagehaul scrape https://example.com
# That's it. Auto-tier decides if a browser is needed.
# Output: clean Markdown to stdout
```

Or programmatically:
```javascript
import { scrapeUrl } from 'pagehaul/src/lib/scrape.mjs'
const result = await scrapeUrl('https://example.com', 'auto', 'markdown')
console.log(result)
```

### Structured extraction

**crawl4ai:**
```python
from crawl4ai import AsyncWebCrawler, LlmExtractionConfig

async def extract_with_llm(crawler):
    config = LlmExtractionConfig(
        schema={"name": "products", "properties": {
            "price": {"type": "string"},
            "title": {"type": "string"}
        }},
        provider="openai",
        api_key=os.environ["OPENAI_API_KEY"]
    )
    result = await crawler.arun(url="https://shop.example.com", config=config)
    return result.extracted_content
```

**pagehaul:**
```bash
pagehaul extract https://shop.example.com \
  --extract='title=h2|text, price=span.price|text'
# No LLM needed — CSS selectors extract structured data directly
# For LLM extraction: feed pagehaul's output to your agent's own LLM
```

### Crawl with depth limit

**crawl4ai:**
```python
config = CrawlerRunConfig(
    deep_crawl=True,
    max_depth=2,
    max_pages=10,
)
result = await crawler.arun(url="https://docs.example.com", config=config)
```

**pagehaul:**
```bash
pagehaul crawl https://docs.example.com --crawl-depth=2 --crawl-max-pages=10
# JSONL output, one JSON object per line
```

## What You Lose

Be honest — crawl4ai has features pagehaul doesn't:

1. **LLM-based extraction** — crawl4ai can send HTML to GPT/Claude for structured data extraction. pagehaul's architecture delegates this to the AI agent consuming MCP output. If you want standalone LLM extraction (no agent), crawl4ai is better.
2. **Fit Markdown** — crawl4ai's `fit_markdown()` applies heuristic noise filtering that produces cleaner output for LLM consumption. pagehaul uses standard Readability, which is good but less aggressive.
3. **BM25 ranking** — crawl4ai can rank crawled pages by search relevance. pagehaul has no content ranking.
4. **Browser pooling** — crawl4ai maintains a pool of browser instances for high-throughput crawling. pagehaul launches browsers on demand (slower startup, less memory).
5. **Python ecosystem** — if your pipeline is Python (Django, FastAPI, data science), crawl4ai integrates natively. pagehaul is Node.js.

## Migration Steps

1. **Audit your crawl4ai usage.** Grep for `AsyncWebCrawler`, `BrowserConfig`, `LlmExtractionConfig` to see which features you actually use.

2. **If you only use basic fetch + markdown:** Replace with `pagehaul scrape <url>`. Done.

3. **If you use CSS/XPath selectors:** Map to pagehaul's `--extract='field=selector|attr'` syntax. Example: `response.css('h2::text')` → `--extract='title=h2|text'`.

4. **If you use LLM extraction:** Keep crawl4ai for that step, or restructure: use pagehaul for fetching → feed Markdown to your LLM pipeline. The agent-as-extractor pattern.

5. **If you use deep crawling:** Map to `pagehaul crawl --crawl-depth=N --crawl-max-pages=M`. Note: pagehaul's crawl uses best-first priority scoring (keyword overlap, path depth, domain authority).

6. **Test on 5-10 representative URLs.** Compare output quality. pagehaul's HTTP tiers will be faster; browser-tier output should be comparable.

7. **Update your CI/CD.** Replace Python + pip + playwright install with Node.js + npm. Consider pagehaul's Docker lite image (~80MB) for containerized environments.
