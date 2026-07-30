# API Reference — pagehaul

Import from `pagehaul` for programmatic use (17 exports):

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
| `opts.depth`          | `number`   | `1`          | Max link depth                  |
| `opts.maxPages`       | `number`   | `10`         | Max pages to crawl              |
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
console.log(VERSION); // '0.1.0'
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

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md) for the full error code table.
