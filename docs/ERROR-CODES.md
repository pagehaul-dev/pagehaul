# pagehaul Error Codes

> Machine-readable error codes for AI agent retry logic. Every `PagehaulError` carries a `code` field.

## Error Code Reference

| Code | Retriable | Suggestion |
|------|-----------|------------|
| `SSRF_BLOCKED` | No | Check the URL or use a proxy — the target IP/host is blocked |
| `ROBOTS_BLOCKED` | No | robots.txt/ai.txt disallowed the request — use `--no-check-robots` to bypass |
| `INVALID_URL` | No | Provide a valid http(s) URL |
| `INVALID_TIER` | No | Use one of: ultralight, light, balanced, heavy, auto |
| `TIER_EXCEEDED` | No | Increase maxTierIdx or use a simpler page |
| `BROWSER_TIMEOUT` | Yes | Increase timeout or retry with a lighter tier |
| `BROWSER_CRASH` | Yes | Retry or use an HTTP tier (ultralight/light) |
| `BROWSER_UNAVAILABLE` | No | Install patchright-core or set CHROMIUM_PATH |
| `CRAWL_ABORTED` | No | Adjust crawl limits (maxDepth, maxPages) |
| `FETCH_FAILED` | Yes | Check network connectivity and URL |
| `UPSTREAM_ERROR` | Yes | The server returned an error — retry later |
| `WAF_BLOCKED` | Yes | Use a different tier or proxy |
| `MEMORY_LIMIT` | No | Reduce page complexity or crawl size |
| `EXTRACTION_FAILED` | No | Check the --extract spec format and selectors |
| `PATH_TRAVERSAL` | No | Use a path within the current or home directory |
| `MISSING_FIELD` | No | Provide the required parameter |
| `FORMAT_INVALID` | No | Use one of: markdown, html, json, citation, jsonl |
| `TIMEOUT_ERROR` | Yes | Increase --timeout or try a simpler page |
| `CONTENT_BLOCKED` | Yes | Site served a challenge/login page — try --tier=balanced or a different URL |
| `CONTENT_TOO_SHORT` | No | Converted output is nearly empty — the page may require JS rendering (--tier=balanced) |
| `HEADER_INVALID` | No | Use valid ASCII header names without CRLF characters |
| `DNS_LOOKUP_FAILED` | Yes | Check the URL spelling and network connectivity |
| `BROWSER_POOL_EXHAUSTED` | Yes | Install Chromium: `npx patchright install chromium` |
| `BROWSER_POOL_RESTART_FAILED` | Yes | Check available memory (2.7GB min) and try again |
| `BROWSER_POOL_CRASHED` | Yes | Browser crashed — memory may be exhausted. Try `--tier=light` for HTTP-only mode |
| `ROBOTS_BODY_TOO_LARGE` | No | Robots.txt too large — site may be misconfigured. Use `--no-check-robots` to skip it |
| `PROXY_UNKNOWN_STRATEGY` | No | Use round-robin, random, weighted, or adaptive |
| `BROWSER_NOT_FOUND` | No | Install Chromium: `npx patchright install chromium`. Use `--tier=light` for no-browser mode |
| `CRAWL_TIER_HINT_FAILED` | Yes | Tier hint fetch failed — using default tier. Check network connection |
| `CRAWL_STREAM_ERROR` | No | Streaming write failed — check output path and disk space |
| `CDP_ENDPOINT` | Yes | Check the CDP endpoint URL and ensure the browser is running |
| `BULK_LIMIT` | No | Reduce the number of URLs (max 5 per bulk call) |
| `SESSION_INVALID_NAME` | No | Session names must be alphanumeric, hyphens, and underscores only |
| `SESSION_SWEEP_DISABLED` | No | Session sweep is disabled. Use the `pagehaul session-sweep` command instead |
| `SESSION_SWEEP_ROOT` | No | Session sweep is blocked when running as root — run as a non-root user |
| `SESSION_IN_USE` | No | Close the browser using this session first, or use a different session name |
| `CRAWL_CHECKPOINT_CORRUPT` | No | Checkpoint file is corrupt — delete and re-crawl |
| `CDP_ROUTE_FAILED` | Yes | CDP SSRF route setup failed — retry or use HTTP tier |
| `ENGINE_NOT_FOUND` | No | Tier engine not initialized — retry the request |
| `NO_BROWSER_INSTALLED` | No | Install Chromium: `npx patchright install chromium`. Use `--tier=light` for no-browser mode |
| `PAGE_LOAD_FAILED` | Yes | Page failed to load — retry with a lighter tier |
| `EXTRACTION_EMPTY` | No | Extraction returned no fields — check selectors |
| `FETCH_TIMEOUT` | Yes | Fetch timed out — increase --timeout |
| `HTTP_ERROR` | Yes | Upstream returned error status — retry later |
| `CONFIG_INVALID` | No | scrape.config.json is invalid JSON |
| `SESSION_NOT_FOUND` | No | Session does not exist — create it first |
| `NOT_FOUND` | No | Target resource not found (404) |
| `INVALID_SELECTOR` | No | CSS selector is invalid or empty |
| `EXTRACTION_TIMEOUT` | Yes | Extraction timed out — retry |
| `NAVIGATION_TIMEOUT` | Yes | Browser navigation timed out — increase --timeout |
| `UNSUPPORTED_CONTENT_TYPE` | No | Pagehaul is an HTML scraper — binary content not supported |

## Common Flags

### `--no-check-robots`

Disables the default-on robots.txt and ai.txt compliance check. When this flag is set, pagehaul will not fetch or respect robots.txt/ai.txt rules for the request.

**Applies to:** CLI, HTTP API, MCP tools

**Error codes that reference this flag:**
- `ROBOTS_BLOCKED` — robots.txt/ai.txt disallowed the request
- `ROBOTS_BODY_TOO_LARGE` — robots.txt exceeds size limit

**Usage examples:**
- CLI: `pagehaul scrape https://example.com --no-check-robots`
- HTTP: `GET /scrape?url=https://example.com&no-check-robots=true`
- MCP: `{ "tool": "scrape", "arguments": { "url": "https://example.com", "no-check-robots": true } }`

---

## Output Formats

### MCP (JSON-RPC)

```json
{
  "content": [{ "text": "SSRF_BLOCKED: URL blocked by SSRF protection. Suggestion: Check the URL or use a proxy" }],
  "isError": true
}
```

### HTTP

```json
{
  "ok": false,
  "error": {
    "code": "SSRF_BLOCKED",
    "message": "URL blocked by SSRF protection"
  }
}
```

### CLI (stderr)

```
[SSRF_BLOCKED] URL blocked by SSRF protection. Suggestion: Check the URL or use a proxy
```

## Retry Strategy for AI Agents

1. **Check `code` first** — not all errors are retriable
2. **Transient codes** (`DNS_LOOKUP_FAILED`, `TIMEOUT_ERROR`, `BROWSER_TIMEOUT`, `BROWSER_CRASH`) → safe to retry with the same or a different tier
3. **Input-error codes** (`INVALID_URL`, `INVALID_TIER`, `FORMAT_INVALID`, `SSRF_BLOCKED`) → fix the input before retrying
4. **`BROWSER_TIMEOUT`/`BROWSER_CRASH`** → retry with HTTP tier (ultralight/light)
5. **`WAF_BLOCKED`** → try a higher tier or different proxy
6. **`TIER_EXCEEDED`** → all tiers failed, page may be inaccessible
