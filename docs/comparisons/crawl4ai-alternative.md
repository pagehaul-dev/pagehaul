# pagehaul vs Crawl4AI: 8 Dependencies vs 34, Node.js vs Python

Crawl4AI is the leading Python web scraper for AI agents — but it requires 34 dependencies, 4GB+ RAM, and a Python environment. pagehaul gives you the same capabilities (browser automation, stealth mode, LLM extraction, MCP server) in 8 npm dependencies that runs on a $5 VPS.

## The Problem with Crawl4AI

Crawl4AI is feature-rich, but it comes with trade-offs that matter when you're deploying to real infrastructure:

- **Heavy dependency tree.** 34 packages include Playwright, BeautifulSoup, lxml, and dozens of transitive deps. Each one is a potential vulnerability, a build failure, or a version conflict.
- **4GB+ RAM minimum.** The README warns about this; the browser pool alone consumes more RAM than pagehaul's entire memory budget (2.7GB).
- **Python environment complexity.** Crawl4AI requires Python 3.10+, pip, and often system-level dependencies (`libssl`, `libffi`). Node.js is already installed on most servers.
- **MCP requires manual setup.** You need `pip install crawl4ai` + `pip install mcp`, then write a custom `mcp_server.py` script. pagehaul's MCP is built-in — `pagehaul serve` and it's running.
- **No SSRF protection.** Crawl4AI will fetch any URL you give it, including `http://169.254.169.254/` (cloud metadata) and internal network addresses.

## What pagehaul Gives You

### 8 Dependencies, Not 34

```bash
# Install and run — no environment setup
npm install -g pagehaul
pagehaul scrape https://example.com
```

pagehaul's entire dependency tree:

| Dependency             | Purpose                                          |
| ---------------------- | ------------------------------------------------ |
| `@mozilla/readability` | Content extraction (same as Firefox Reader View) |
| `cheerio`              | Fast HTML parsing                                |
| `dompurify`            | XSS sanitization                                 |
| `happy-dom`            | DOM implementation for Node.js                   |
| `impit`                | HTTP with TLS fingerprint impersonation          |
| `patchright-core`      | Anti-detection Chromium automation               |
| `turndown`             | HTML → Markdown conversion                       |
| `undici`               | Fast HTTP client                                 |

Compare to Crawl4AI's 34 dependencies including Playwright, BeautifulSoup, lxml, and more.

### $5 VPS Compatible

pagehaul runs on 2.7GB RAM total — including the Node.js runtime, the browser, and the scraper. Crawl4AI needs 4GB+ just for the browser pool. On a $5/month VPS (1GB RAM), Crawl4AI doesn't even start. pagehaul's ultralight and light tiers use zero browser RAM — they're pure HTTP:

```bash
# This uses ~0 extra RAM — no browser launched
pagehaul scrape https://example.com --tier=ultralight

# Force browser when needed
pagehaul scrape https://example.com --tier=balanced
```

### Built-in MCP Server

Crawl4AI requires a separate pip install for MCP. pagehaul's MCP is built-in:

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "pagehaul-mcp",
      "args": []
    }
  }
}
```

Six tools available: `scrape`, `crawl`, `extract`, `map`, `watch`, `bulk_scrape`. All over stdio, zero config.

### LLM Extraction

pagehaul supports both CSS-based and LLM-powered extraction — including schema-guaranteed JSON output:

```bash
# CSS extraction (fast, free)
pagehaul extract https://example.com --extract='title=h1|text,price=.price|text'

# LLM extraction with prompt
pagehaul extract https://example.com \
  --extract='data=body|llm:Extract all product names and prices' \
  --llm-extract

# Schema-guaranteed JSON (structured output)
pagehaul extract https://example.com \
  --extract='data=body|json:{"type":"object","properties":{"name":{"type":"string"}}}' \
  --llm-extract
```

Configure via environment variables — works with OpenAI, Anthropic, Ollama, or any OpenAI-compatible API:

```bash
export PAGEHAUL_LLM_KEY="sk-..."
export PAGEHAUL_LLM_URL="https://api.openai.com/v1/chat/completions"
```

### TLS Fingerprint Rotation

Crawl4AI uses Playwright's default TLS fingerprint — the same JA3 hash every time. Anti-bot systems can flag this immediately. pagehaul rotates through 5 Chrome TLS fingerprints (JA3/JA4) via `impit`:

```bash
# Automatic TLS fingerprint rotation (no config needed)
pagehaul scrape https://example.com --tier=ultralight
```

### SSRF Protection

pagehaul blocks every URL through DNS resolution + CIDR blocking + per-hop redirect validation. Crawl4AI has no SSRF protection:

```bash
# These are all blocked automatically
pagehaul scrape http://169.254.169.254/latest/meta-data  # ❌ Blocked
pagehaul scrape http://localhost:6379/                    # ❌ Blocked
pagehaul scrape http://[::1]/                             # ❌ Blocked
```

## Migration: Crawl4AI → pagehaul

### Scraping

```python
# Crawl4AI
from crawl4ai import AsyncWebCrawler

async with AsyncWebCrawler() as crawler:
    result = await crawler.arun(url="https://example.com")
    print(result.markdown)
```

```bash
# pagehaul equivalent
pagehaul scrape https://example.com --format=markdown
```

### LLM Extraction

```python
# Crawl4AI
from crawl4ai import LLMExtractionStrategy

strategy = LLMExtractionStrategy(
    schema={"title": "string", "price": "number"},
    instruction="Extract product info"
)
result = await crawler.arun(url="https://example.com", extraction_strategy=strategy)
```

```bash
# pagehaul equivalent
pagehaul extract https://example.com \
  --extract='data=body|json:{"type":"object","properties":{"title":{"type":"string"},"price":{"type":"number"}}}' \
  --llm-extract
```

### Batch Scraping

```python
# Crawl4AI
urls = ["https://example.com", "https://example.org"]
async with AsyncWebCrawler() as crawler:
    results = await crawler.arun_many(urls)
```

```bash
# pagehaul equivalent
echo "https://example.com
https://example.org" > urls.txt
pagehaul scrape --batch=urls.txt
```

## Who Should Choose Which

**Choose Crawl4AI if:**

- You're already in a Python ecosystem and want to stay there
- You need deep Crawl4AI-specific features (CSS filtering, JS execution, wait conditions)
- You need `LXMLWebScrapingStrategy` for HTML parsing without a browser
- Your infrastructure has 4GB+ RAM available per instance
- You want the largest Python web scraping community

**Choose pagehaul if:**

- You need to run on a $5 VPS or limited RAM environment
- You want Node.js — no Python environment to manage
- You need SSRF protection for scraping untrusted URLs
- You want MCP server built-in (no separate install)
- You want TLS fingerprint rotation to avoid bot detection
- You want 4-tier auto-escalation (try HTTP first, escalate to browser only if needed)
- You need citation-format output optimized for LLM context windows

**Both are good for:**

- LLM-powered extraction (schema and prompt-based)
- Stealth mode / anti-bot bypass
- Structured data extraction from HTML
- Integration with AI agents (MCP)

## Comparison

| Feature                      | pagehaul             | Crawl4AI            |
| ---------------------------- | -------------------- | ------------------- |
| **Language**                 | Node.js              | Python              |
| **License**                  | MIT                  | Apache-2.0          |
| **Dependencies**             | 8                    | 34                  |
| **RAM usage**                | 70-120MB idle        | 300MB+ idle         |
| **Min RAM**                  | 2.7GB                | 4GB+                |
| **$5 VPS**                   | ✅ Yes               | ❌ Too heavy        |
| **SSRF protection**          | ✅ Built-in          | ❌ None             |
| **MCP server**               | ✅ Built-in          | ✅ Separate install |
| **LLM extraction**           | ✅ CLI + HTTP + MCP  | ✅ Python API       |
| **TLS fingerprint rotation** | ✅ 5 Chrome profiles | ❌ Default only     |
| **4-tier auto-escalation**   | ✅ ultralight→heavy  | ❌ Browser-only     |
| **Citation format**          | ✅ Token-efficient   | ❌                  |
| **Stealth mode**             | ✅ Built-in          | ✅ Via Crawl4AI     |
| **Batch scraping**           | ✅ --batch flag      | ✅ arun_many()      |
| **Checkpoint/resume**        | ✅ --checkpoint flag | ✅ Checkpointing    |

## Related

- [pagehaul: Self-Hosted Firecrawl Alternative](./firecrawl-alternative.md)
- [pagehaul Comparison Table](../../README.md#how-does-pagehaul-compare--self-hosted-firecrawl--crawl4ai-alternative)
