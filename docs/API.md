# API Reference — pagehaul

Import from `pagehaul` for programmatic use (14 export statements (41 named symbols)):

```js
import {
  scrapeUrl,
  crawl,
  normalizeCrawlParams,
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
  bulkScrape,
  watchUrl,
  connectCdp,
  resolveViaDoH,
  VERSION,
  PagehaulError,
  SSRF_BLOCKED,
  BULK_LIMIT,
} from "pagehaul";
```

## scrapeUrl

```js
const result = await scrapeUrl(url, tier, format, { selector?, proxy?, captureXhr?, timeout?, _jar?, skipThrottle?, tenantId?, signal?, checkRobots?, tlsProfile?, customHeaders? })
```

Scrape a single URL through the tier engine. Returns an object with formatted content and metadata.

| Param        | Type       | Description                                           |
| ------------ | ---------- | ----------------------------------------------------- |
| `url`        | `string`   | Target URL                                            |
| `tier`       | `string`   | `ultralight`, `light`, `balanced`, `heavy`, or `auto` |
| `format`     | `string`   | `markdown`, `html`, `json`, `citation`, or `jsonl`             |
| `selector`   | `string`   | Optional CSS selector for JSON extraction             |
| `proxy`      | `string`   | Optional proxy URL override                           |
| `captureXhr` | `boolean`  | Capture XHR/fetch responses during browser scrape     |
| `timeout`      | `number`   | Per-request timeout in ms (100ms floor, 120s max) |
| `_jar`         | `Map`      | Per-request cookie jar (MCP multi-user isolation) |
| `skipThrottle` | `boolean`  | Skip crawl politeness throttle (single-scrape paths) |
| `tenantId`     | `string`   | Tenant ID for domain-intel isolation (server mode) |
| `signal`       | `AbortSignal` | Abort signal to cancel in-flight request |
| `checkRobots`  | `boolean`  | Enforce robots.txt/ai.txt compliance check (default: `true`; opt out with `checkRobots: false`) |

**Returns:** `{ content: string, tier: string, waf: object, format: string, contentLength: number, elapsed: number, xhr?: object[] }`

## crawl

```js
for await (const result of crawl(seedUrl, opts)) { ... }
```

Best-first crawl starting from `seedUrl` using a priority-scored frontier (keyword overlap 40%, path depth 30%, domain authority 30%). Yields `{ url, html, depth, links }` per page.

| Param                    | Type       | Default  | Description                              |
| ------------------------ | ---------- | -------- | ---------------------------------------- |
| `seedUrl`                | `string`   | —        | Starting URL                             |
| `opts.maxDepth`          | `number`   | `2`      | Maximum link-follow depth                |
| `opts.maxPages`          | `number`   | `50`     | Maximum pages to fetch                   |
| `opts.delay`             | `number`   | `1000`   | Delay between requests in ms             |
| `opts.sameDomain`        | `boolean`  | `true`   | Stay on same hostname as seed            |
| `opts.checkRobots`       | `boolean`  | `true`   | Respect robots.txt (default on; opt out with `no-check-robots`) |
| `opts.log`               | `Function` | —        | Logger function                          |
| `opts.checkpoint`        | `boolean`  | `false`  | Enable checkpoint saves during crawl     |
| `opts.checkpointPath`    | `string`   | —        | Explicit checkpoint file path            |
| `opts.checkpointInterval`| `number`   | `10`     | Save checkpoint every N pages            |
| `opts.tierHint`          | `object`   | —        | Domain→tier hint map                     |
| `opts.tierHintFile`      | `string`   | —        | Path to tier hint JSON file              |
| `opts.throttle`          | `number`   | `0`      | Per-domain delay between requests (ms)   |
| `opts.maxConcurrent`     | `number`   | `3`      | Max concurrent page fetches              |
| `opts.maxMemoryMB`       | `number`   | —        | Memory limit for the crawl               |
| `opts.tier`              | `string`   | —        | Tier cap for all pages (fail-closed on invalid names) |
| `opts.timeout`           | `number`   | —        | Per-page fetch timeout (100ms floor, 120s max) |

## autoEscalate

```js
const html = await autoEscalate(url, fetchOptions, { log?, maxTierIdx? })
```

Try tiers in order (ultralight → heavy), stop at first that passes the quality gate. Speculatively races light vs balanced when light is slow (>2s). Returns raw HTML.

| Param                | Type       | Default | Description                                |
| -------------------- | ---------- | ------- | ------------------------------------------ |
| `url`                | `string`   | —       | Target URL                                 |
| `fetchOptions`       | `object`   | `{}`    | Options passed to tier fetch functions (`proxy`, `signal`, `captureXhr`, `xhrResults`) |
| `opts.log`           | `Function` | noop    | Logger function                            |
| `opts.maxTierIdx`    | `number`   | `3`     | Maximum tier index to attempt (0-3)        |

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
const output = await formatOutput(html, url, format, { selector?, showMetadata? })
```

Convert raw HTML to `markdown`, `html`, `json`, or `citation` output. Returns a `Promise<string>`.

| Param           | Type       | Description                                    |
| --------------- | ---------- | ---------------------------------------------- |
| `html`          | `string`   | Raw HTML content                               |
| `url`           | `string`   | Source URL (used for relative link resolution) |
| `format`        | `string`   | `markdown`, `html`, `json`, or `citation`      |
| `selector`      | `string`   | Optional CSS selector to scope extraction      |
| `showMetadata`  | `boolean`  | Include YAML front matter in markdown          |

## validateUrl / redactUrl / clearDnsCache

```js
const ok = await validateUrl(url, { checkProtocol? }); // SSRF-safe URL check
const safe = redactUrl(url); // Strip tokens/creds for logging
clearDnsCache(); // Reset cached DNS lookups
```

| Param           | Type      | Default | Description                                    |
| --------------- | --------- | ------- | ---------------------------------------------- |
| `url`           | `string`  | —       | URL to validate                                |
| `checkProtocol` | `boolean` | `true`  | Whether to enforce http/https protocol         |

## fetchSitemap

```js
const urls = await fetchSitemap(url);
```

Fetch and parse `robots.txt` sitemap entries. Returns array of discovered URLs.

## normalizeCrawlParams

```js
const params = normalizeCrawlParams(raw, caps?)
```

Normalize and clamp crawl parameters with NaN/negative guards. Used internally by the HTTP handler and CLI to normalize user input before passing to `crawl()`.

| Param  | Type     | Description                                       |
| ------ | -------- | ------------------------------------------------- |
| `raw`  | `object` | Raw params `{ depth, maxPages, delay, throttle, maxConcurrent, checkRobots }` |
| `caps` | `object` | Optional caps `{ maxDepthCap=10, maxPagesCap=50, minDelay=1000 }` |

**Returns:** `{ depth, maxPages, delay, throttle, maxConcurrent, checkRobots }`

## detectWaf

```js
const waf = detectWaf(html)
```

Detect challenge or block responses from HTML body content. Returns `{ detected: boolean, vendor: string|null, confidence: number, evidence: string[] }` or `null` if no WAF detected. Used internally by `autoEscalate` and `scrapeUrl` to skip browser tiers on known WAF-blocked pages.

## getRetryCount / VERSION

```js
const retries = getRetryCount("balanced"); // Returns 1 for browser tiers, 2 for HTTP
console.log(VERSION); // '0.2.13' // x-release-please-version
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

**Public codes** (importable from `pagehaul`):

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
| `BULK_LIMIT` | Too many URLs in bulk request | Max 5 URLs per bulk call |
| `NOT_FOUND` | Target resource not found | 404 from upstream server |
| `TIMEOUT_ERROR` | Request timed out | Target too slow; increase --timeout |
| `CONTENT_BLOCKED` | Challenge/login wall detected | Try --tier=balanced |
| `CONTENT_TOO_SHORT` | Converted output nearly empty | Page may require JS rendering |

**Internal codes** (thrown by pagehaul but not exported — check `e.code` string comparison):

| Code | Meaning | Typical Cause |
|------|---------|---------------|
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

All MCP tool responses are framed with `[BEGIN-{uuid}] UNTRUSTED EXTERNAL DATA` / `--END-{uuid}--` delimiters to help LLM agents distinguish tool output from scraped content. Each response uses a random UUID nonce in both delimiters to prevent malicious page content from injecting fake delimiters.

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

Note: The HTTP `/crawl` route enforces a 100-second wall-time deadline on the NDJSON stream. When tripped, it writes a single `{"$error":"[SCRAPE_TIMEOUT] Crawl timeout — partial results returned"}` line and stops — partial results already emitted are preserved. This deadline is HTTP-handler-only; the CLI and MCP `crawl` paths have no such deadline.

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
