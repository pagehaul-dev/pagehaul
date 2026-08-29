# pagehaul — MCP Scraping Toolkit for AI Agents

> Lightweight web scraper with 4-tier auto-escalation. SSRF-protected. Zero cloud dependency. MIT license.

## Tool Selection Guide

| Tool | Use when | Returns |
|------|----------|---------|
| **scrape** | You need content from a single URL | Markdown, HTML, or JSON |
| **crawl** | You need to discover pages from a seed URL | Array of pages with depth + links |
| **extract** | You need structured data from known fields | Field values with source attribution |
| **map** | You need sitemap URLs for a domain | Array of URLs |

## scrape — Primary Tool

Scrape a URL. Auto-escalates through 4 tiers if the page is blocked or empty.

```json
{
  "url": "https://example.com/article",
  "tier": "auto",
  "format": "markdown",
  "selector": "article"
}
```

### Parameters

| Parameter | Required | Default | Description |
|-----------|----------|---------|-------------|
| `url` | ✅ | — | Target URL (`http://` or `https://`) |
| `tier` | ❌ | `auto` | `auto` / `ultralight` / `light` / `balanced` / `heavy` |
| `format` | ❌ | `markdown` | `markdown` / `html` / `json` |
| `selector` | ❌ | — | CSS selector to scope extraction (e.g. `article`, `.content`) |

### Tier Guide

| Tier | Method | When to use | RAM |
|------|--------|-------------|-----|
| `ultralight` | impit + anti-detection | Static pages, fastest | ~20MB |
| `light` | Native fetch + cookie jar | Simple pages, no JS rendering | ~10MB |
| `balanced` | Headless Chromium (shell) | SPAs, JS-heavy pages | ~200MB |
| `heavy` | Headless Chromium (full) | Anti-bot sites, Cloudflare | ~250MB |

**`auto` (recommended):** Tries `ultralight` → `light` → `balanced` → `heavy`. Skips tiers that fail quality checks. Stops at first tier that produces real content.

### Output (Markdown format)

```markdown
<content_fetch url="https://example.com/article" curl="true">
# Article Title

Article content in clean Markdown...
</content_fetch>
```

Content is wrapped in delimiters for safe injection into LLM prompts (anti-prompt-injection).

### Output (JSON format)

```json
{
  "content": { "title": "...", "text": "...", "links": [...] },
  "_meta": {
    "tier": "light",
    "format": "json",
    "waf": { "detected": false, "vendor": null, "confidence": 0 }
  }
}
```

> **`_meta` fields:** `tier` (which tier fetched the page), `format` (output format used), `waf` (WAF detection result). `contentLength` and `elapsed` (ms) are also available in the `_meta` object.

## crawl — Best-First Discovery

Crawl from a seed URL using best-first search. Returns pages as they're discovered (streaming JSONL).

```json
{
  "url": "https://example.com",
  "maxDepth": 2,
  "maxPages": 50,
  "delay": 1000,
  "checkRobots": true
}
```

### Parameters

| Parameter | Required | Default | Description |
|-----------|----------|---------|-------------|
| `url` | ✅ | — | Seed URL |
| `maxDepth` | ❌ | `2` | Maximum link-follow depth |
| `maxPages` | ❌ | `50` | Maximum pages to fetch |
| `delay` | ❌ | `1000` | Delay between requests (ms) |
| `checkRobots` | ❌ | `false` | Respect robots.txt |
| `checkpoint` | ❌ | `false` | Save state for resume |
| `tierHint` | ❌ | — | `{"domain.com": "balanced"}` per-domain tier override |
| `throttle` | ❌ | `0` | Per-domain delay (ms) |
| `maxConcurrent` | ❌ | `3` | Max parallel requests (capped at 10) |

### Output

Each page is a JSON object in the response array:
```json
{
  "url": "https://example.com/page",
  "depth": 1,
  "links": ["https://example.com/page2"]
}
```
> **Note:** Crawl results contain `url`, `depth`, and `links` only — raw HTML is stripped from output (security hardening, HIGH-4). When `--format` is explicitly set (`markdown` or `json`), a `content` field with the formatted output is included alongside `links`. (`--format=html` is not supported for crawl.) Use `pagehaul scrape` or the MCP `scrape` tool for Markdown/JSON of a single page.

## extract — Structured Data

Extract specific fields from a URL using CSS selectors.

```json
{
  "url": "https://example.com/product",
  "spec": "title=h1|text,price=.price|text,image=img.product|src"
}
```

### Parameters

| Parameter | Required | Default | Description |
|-----------|----------|---------|-------------|
| `url` | ✅ | — | Target URL |
| `spec` | ✅ | — | `field=selector\|attr` pairs, comma-separated |
| `preset` | ❌ | — | `article` / `product` / `metadata` (overrides `spec`) |

### Presets

| Preset | Extracts |
|--------|----------|
| `article` | title, author, date, body, image |
| `product` | title, price, description, image, rating |
| `metadata` | title, description, og:image, canonical, json-ld |

### Output

```json
{
  "fields": {
    "title": { "value": "Product Name", "selector": "h1", "offset": -1 },
    "price": { "value": "$29.99", "selector": ".price", "offset": -1 }
  },
  "meta": { "url": "https://example.com/product", "fieldCount": 2 }
}
```

## map — Sitemap Discovery

Get all URLs from a domain's sitemap.xml.

```json
{ "url": "https://example.com" }
```

Returns a flat array of URL strings. Auto-detects sitemap location.

## Error Handling

| Error Code | Meaning | Retry? |
|------------|---------|--------|
| `SSRF_BLOCKED` | URL blocked by SSRF protection (private IP, etc.) | No — fix URL |
| `INVALID_URL` | Malformed URL | No — fix URL |
| `INVALID_TIER` | Unknown tier name | No — use valid tier |
| `TIER_EXCEEDED` | All tiers exhausted, no content | Try `heavy` explicitly |

MCP errors return `{ isError: true, content: [{ text: "CODE: message" }] }`.

## Token Budget

| Tool | Typical tokens | Notes |
|------|---------------|-------|
| `scrape` (markdown) | 500–5,000 | Depends on page size |
| `scrape` (json) | 200–2,000 | Structured = fewer tokens |
| `crawl` (per page) | 100–500 | Streaming, not batched |
| `extract` | 50–500 | Field values only |
| `map` | 100–1,000 | URL list |

**Tip:** Use `scrape` with `format: "json"` + `selector` for minimal token usage. Use `extract` with `preset` for structured data without full-page content.

## Common Patterns

### Quick page content
```json
{ "url": "...", "tier": "auto", "format": "markdown" }
```

### Extract specific data
```json
{ "url": "...", "spec": "title=h1|text" }
```

### Crawl a blog
```json
{ "url": "https://blog.example.com", "maxDepth": 2, "maxPages": 20, "checkRobots": true }
```

### SPA with known slow tier
```json
{ "url": "https://spa.example.com", "tier": "balanced" }
```

### Anti-bot site
```json
{ "url": "https://protected.example.com", "tier": "heavy" }
```
