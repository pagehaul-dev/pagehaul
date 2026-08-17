# Migrating from Firecrawl to pagehaul

> **Migration difficulty: Medium** — Firecrawl is an API-first SaaS; pagehaul replaces the API but not the dashboard or managed infrastructure.

> **Who this is for:** Teams paying for Firecrawl's SaaS API who want to cut costs, own their data, or run scraping locally without cloud dependency.
>
> **SEO targets:** Firecrawl alternative, pagehaul vs Firecrawl, self-hosted web scraping API, Firecrawl open source alternative

## Why Switch?

| Dimension | Firecrawl | pagehaul |
|-----------|-----------|----------|
| **License** | AGPL-3.0 (server) | MIT |
| **Pricing** | Free 500 credits → $16-599/mo | Free forever |
| **Data location** | Cloud (API) or self-hosted | Local — never leaves your machine |
| **API keys** | Required | None |
| **Idle RAM (self-hosted)** | 200-500MB | 10-50MB (HTTP tiers) |
| **MCP tools** | 11 | 4 |
| **SSRF protection** | None (CVE-2025-57818) | Full |
| **Tier escalation** | None (manual) | 4-tier auto |
| **Anti-bot success** | 33.69% (Proxyway benchmark, last place) | impit + patchright |

**Firecrawl still wins at:** 11 MCP tools (most comprehensive), monitoring/webhook endpoint, autonomous agent mode, managed proxy/anti-bot infrastructure, 158k★ community, polished SaaS dashboard, batch processing, LLM extraction with JSON schemas.

## Feature Mapping

| Firecrawl Feature | pagehaul Equivalent | Notes |
|-------------------|-------------------|-------|
| `/scrape` endpoint | `pagehaul scrape <url>` | pagehaul uses auto-tier; Firecrawl always sends to cloud |
| `/crawl` endpoint | `pagehaul crawl <url>` | Both BFS. pagehaul outputs JSONL. |
| `/map` endpoint | `pagehaul map <url>` | Both discover sitemap URLs. |
| `/extract` (LLM) | Agent processes MCP output | No built-in LLM extraction |
| `/search` | Not available | Firecrawl's search is API-only |
| `/monitor` | Not available | pagehaul has no watch/monitor mode |
| `/batch` | `pagehaul --batch=<file>` | pagehaul reads URL list from file |
| `markdown` format | `--format=markdown` | Equivalent |
| `json` format (structured) | `--format=json` | pagehaul JSON is raw HTML; structured via `--extract` |
| `waitFor` selector | `--tier=balanced` or `heavy` | pagehaul auto-detects JS needs via quality gate |
| `proxy` option | `--proxy=<url>` or `--proxy-list=<file>` | Both support HTTP/SOCKS5 |

## Installation

**Firecrawl (self-hosted):**
```bash
git clone https://github.com/mendableai/firecrawl.git
cd firecrawl
cp .env.example .env  # Add OPENAI_API_KEY for LLM features
docker compose up -d
# Requires: Docker, 4GB+ RAM, API keys for LLM features
# Cloud alternative: sign up at firecrawl.dev, get API key
```

**pagehaul:**
```bash
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install-verified.sh | bash
# Or from source:
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install && npm link
# Requires: Node.js 20+, 2.7GB RAM minimum (including OS)
```

## Side-by-Side Code Examples

### Scrape a page to Markdown

**Firecrawl (API):**
```javascript
import FirecrawlApp from '@mendable/firecrawl-js'

const app = new FirecrawlApp({ apiKey: 'fc-your-key' })

const result = await app.scrapeUrl('https://example.com', {
  formats: ['markdown'],
})
console.log(result.markdown)
```

**pagehaul:**
```bash
pagehaul scrape https://example.com
# No API key. No cloud. Output to stdout.
```

### Crawl a site

**Firecrawl (API):**
```javascript
const crawlResult = await app.crawlUrl('https://docs.example.com', {
  limit: 10,
  scrapeOptions: { formats: ['markdown'] },
})
// Paginated results via API
```

**pagehaul:**
```bash
pagehaul crawl https://docs.example.com --crawl-max-pages=10
# JSONL output — one JSON object per crawled page
```

### Structured extraction

**Firecrawl (API):**
```javascript
const result = await app.scrapeUrl('https://shop.example.com', {
  formats: ['json'],
  extract: {
    schema: {
      products: [{
        name: 'string',
        price: 'number',
        url: 'string'
      }]
    }
  }
})
// Returns structured data via LLM extraction
```

**pagehaul:**
```bash
# CSS selector extraction (no LLM required)
pagehaul extract https://shop.example.com \
  --extract='name=h2.product-title|text, price=span.price|text, url=a.product-link|href'

# For LLM extraction: pipe pagehaul output to your agent
pagehaul scrape https://shop.example.com | your-llm-extractor
```

### MCP server config

**Firecrawl:**
```json
{
  "mcpServers": {
    "firecrawl": {
      "command": "npx",
      "args": ["-y", "firecrawl-mcp-server"],
      "env": { "FIRECRAWL_API_KEY": "fc-..." }
    }
  }
}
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

No API key needed.

## What You Lose

Be honest — Firecrawl has features pagehaul doesn't:

1. **11 MCP tools vs 4** — Firecrawl's MCP server includes search, monitor, batch, extract, and more. pagehaul covers scrape/crawl/extract/map only.
2. **Monitor/webhook endpoint** — Firecrawl watches URLs for changes and notifies via webhooks. pagehaul has no monitoring capability.
3. **Autonomous agent mode** — Firecrawl's `firecrawl_agent` does multi-step research autonomously. pagehaul delegates this to the consuming agent.
4. **LLM extraction** — Firecrawl's `/extract` sends content to an LLM with a JSON schema. pagehaul uses CSS selectors only (or relies on the agent's LLM).
5. **Managed infrastructure** — Firecrawl's cloud handles proxy rotation, anti-bot, and scaling. Self-hosting pagehaul means managing your own infrastructure.
6. **158k★ community** — Firecrawl has 5x the community, more tutorials, integrations, and Stack Overflow answers.
7. **Enterprise features** — Firecrawl offers team management, usage analytics, SLAs. pagehaul is a CLI tool.

## Migration Steps

1. **Audit API calls.** Grep your codebase for `firecrawl`, `FIRECRAWL_API_KEY`, `/scrape`, `/crawl`, `/extract` to map your usage.

2. **Replace `/scrape` calls.** If you're using Firecrawl's cloud API, replace with `pagehaul scrape` or the HTTP server: `pagehaul serve` then `curl localhost:7717/scrape?url=...`.

3. **Replace `/crawl` calls.** Map to `pagehaul crawl --crawl-depth=N --crawl-max-pages=M`. Output changes from paginated API to JSONL stream.

4. **Replace `/extract` (LLM extraction).** This is the hardest part. Options:
   - Keep Firecrawl for LLM extraction only (hybrid approach)
   - Use pagehaul for fetch → pipe to your own LLM extraction pipeline
   - Use pagehaul's CSS `--extract` for known selectors

5. **Replace `/map` calls.** Direct 1:1 mapping: `pagehaul map <url>`.

6. **Remove API key dependency.** Delete `FIRECRAWL_API_KEY` from your env. pagehaul needs no keys.

7. **Test cost savings.** Firecrawl charges per credit (scrape = 1 credit, crawl = 1 credit/page). On a $83/mo plan (10k credits), scraping 10k pages/month costs $83. pagehaul: $0/month.

8. **Handle monitoring gap.** If you use Firecrawl's `/monitor`, you need an alternative: cron job + `pagehaul scrape` + diff check, or a third-party monitoring tool.
