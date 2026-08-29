# API Reference — pagehaul

Import from `pagehaul` for programmatic use (10 export statements (32 named symbols)):

```js
import {
  scrapeUrl,
  crawl,
  autoEscalate,
  formatOutput,
  fetchAndExtract,
  extractStructured,
  parseExtractSpec,
  validateUrl,
  redactUrl,
  stripUrlCredentials,
  validatePath,
  clearDnsCache,
  fetchSitemap,
  detectWaf,
  getRetryCount,
  VERSION,
  PagehaulError,
} from "pagehaul";
```

## scrapeUrl

```js
await scrapeUrl(url, tier, format, { selector? })
```

Scrape a single URL through the tier engine. Returns formatted output (markdown, HTML, or JSON).

| Param      | Type     | Description                                           |
| ---------- | -------- | ----------------------------------------------------- |
| `url`      | `string` | Target URL                                            |
| `tier`     | `string` | `ultralight`, `light`, `balanced`, `heavy`, or `auto` |
| `format`   | `string` | `markdown`, `html`, or `json`                         |
| `selector` | `string` | Optional CSS selector for JSON extraction             |

## crawl

```js
for await (const result of crawl(seedUrl, opts)) { ... }
```

BFS crawl starting from `seedUrl`. Yields `{ url, html, format }` per page.

| Param                 | Type       | Default      | Description                     |
| --------------------- | ---------- | ------------ | ------------------------------- |
| `seedUrl`             | `string`   | —            | Starting URL                    |
| `opts.depth`          | `number`   | `2`          | Max link depth                  |
| `opts.maxPages`       | `number`   | `50`         | Max pages to crawl              |
| `opts.allowedDomains` | `string[]` | `[hostname]` | Restrict crawl to these domains |
| `opts.tier`           | `string`   | `auto`       | Fetch tier per page             |
| `opts.format`         | `string`   | `markdown`   | Output format                   |

## autoEscalate

```js
const html = await autoEscalate(url, options, { log?, maxTierIdx? })
```

Try tiers in order (ultralight → heavy), stop at first that passes the quality gate. Returns raw HTML.

## fetchAndExtract

```js
const data = await fetchAndExtract(url, spec, { timeout? })
```

Fetch URL via HTTP tiers + extract structured fields. Returns `{ fields, meta }`.

## extractStructured / parseExtractSpec

```js
const plan = parseExtractSpec("title=h1|text, price=.price|text");
const data = extractStructured(html, "title=h1|text", url);
```

Parse a spec string into field definitions, then extract from HTML via CSS selectors.

## formatOutput

```js
const output = formatOutput(html, url, format, { selector?, showMetadata? })
```

Convert raw HTML to `markdown`, `html`, or `json` output.

## validateUrl / redactUrl / clearDnsCache

```js
const ok = await validateUrl(url); // SSRF-safe URL check
const safe = redactUrl(url); // Strip tokens/creds for logging
clearDnsCache(); // Reset cached DNS lookups
```

## fetchSitemap

```js
const urls = await fetchSitemap(url);
```

Fetch and parse `robots.txt` sitemap entries. Returns array of discovered URLs.

## getRetryCount / VERSION

```js
const retries = getRetryCount("balanced"); // Returns 1 for browser tiers, 2 for HTTP
console.log(VERSION); // '0.2.0'
```

## Error Handling

All errors use `PagehaulError` with structured error codes:

```js
import { PagehaulError, SSRF_BLOCKED, BROWSER_TIMEOUT } from "pagehaul";

try {
  await scrapeUrl(url, "auto", "markdown");
} catch (e) {
  if (e instanceof PagehaulError) {
    console.error(`[${e.code}] ${e.message}`);
  }
}
```

### Error Codes

| Code | Meaning | Typical Cause |
|------|---------|---------------|
| `SSRF_BLOCKED` | URL blocked by SSRF protection | Target resolves to private/internal IP |
| `INVALID_URL` | Malformed or unsupported URL | Missing protocol, non-http/https scheme |
| `INVALID_TIER` | Unknown tier name | Typo in tier parameter |
| `TIER_EXCEEDED` | All tiers exhausted | Content quality too low for any tier |
| `BROWSER_TIMEOUT` | Navigation timed out | Page too slow or unreachable |
| `BROWSER_CRASH` | Chromium process crashed | OOM, segfault, or renderer crash |
| `BROWSER_UNAVAILABLE` | No browser engine available | Chromium not installed or blocked |
| `CRAWL_ABORTED` | Crawl stopped early | Memory limit, user abort, or robots.txt |
| `FETCH_FAILED` | HTTP fetch failed | Network error, 4xx status, binary content |
| `UPSTREAM_ERROR` | Upstream server error | 5xx status from target |
| `WAF_BLOCKED` | WAF/anti-bot detected | Cloudflare, DataDome, or similar |
| `MEMORY_LIMIT` | Memory budget exceeded | DOM too large, RSS limit hit |
| `EXTRACTION_FAILED` | Structured extraction failed | CSS selector mismatch, invalid spec |
| `PATH_TRAVERSAL` | File path outside safe boundary | Attempted write outside cwd/homedir |
| `MISSING_FIELD` | Required parameter missing | URL or extract spec not provided |
| `FORMAT_INVALID` | Unknown output format | Typo in format parameter |
| `HEADER_INVALID` | HTTP header injection attempt | CRLF in header name or value |
| `BROWSER_POOL_EXHAUSTED` | No warm browser available | Chromium not installed or pool empty |
| `BROWSER_POOL_RESTART_FAILED` | Warm browser restart failed | Out of memory (2.7GB min) |
| `BROWSER_POOL_CRASHED` | Warm browser crashed | Memory exhausted |
| `ROBOTS_BODY_TOO_LARGE` | Robots.txt exceeded size limit | Site misconfigured robots.txt |
| `PROXY_UNKNOWN_STRATEGY` | Unknown proxy rotation strategy | Invalid strategy name |
| `BROWSER_NOT_FOUND` | No browser binary found | Chromium not installed |
| `CRAWL_TIER_HINT_FAILED` | Tier hint fetch failed | Network connectivity issue |
| `SESSION_INVALID_NAME` | Session name has invalid chars | Non-alphanumeric session name |
| `SESSION_SWEEP_DISABLED` | Session sweep is disabled | Sweep not enabled for this command |
| `SESSION_SWEEP_ROOT` | Session sweep blocked as root | Running as root user |
| `SESSION_IN_USE` | Session held by a browser | Browser still using the session |

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md) for detailed resolution steps.

### HTTP Status Codes (Server Mode)

| Status | Meaning | When |
|--------|---------|------|
| `200` | Success | Scrape/crawl/extract/map completed |
| `400` | Bad request | Missing URL, invalid tier/format, SSRF blocked |
| `401` | Unauthorized | Non-loopback request without valid API key |
| `429` | Rate limited | Too many requests (30/min per IP) or too many concurrent operations |
| `500` | Server error | Internal failure (details logged server-side) |
| `502` | Upstream error | Sitemap fetch failed |

## MCP Tool Output Formats

All MCP tool responses are framed with `[BEGIN PAGEHAUL OUTPUT]` / `--END-PAGEHAUL-{UUID}--` delimiters to help LLM agents distinguish tool output from scraped content. Each response uses a random UUID nonce in the end delimiter to prevent malicious page content from injecting fake delimiters.

### `scrape` output

```json
{
  "content": "Scraped markdown/HTML/JSON content",
  "tier": "light",
  "waf": { "detected": false, "vendor": null, "confidence": 0, "evidence": [] }
}
```

### `crawl` output

Array of page results:

```json
[
  {
    "url": "https://example.com/page",
    "depth": 1,
    "links": ["https://example.com/page2"],
    "format": "markdown"
  }
]
```

Note: Crawl enforces a 100-second wall-time deadline. Pages exceeding this limit are skipped with a `$error` field in the NDJSON stream.

### `extract` output

```json
{
  "fields": {
    "title": { "value": "Page Title", "selector": "h1", "offset": 0 }
  },
  "meta": { "url": "https://example.com", "title": "Page Title" }
}
```

### `map` output

```json
["https://example.com/sitemap-page1.xml", "https://example.com/sitemap-page2.xml"]
```
