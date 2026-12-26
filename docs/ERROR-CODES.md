# pagehaul Error Codes

> Machine-readable error codes for AI agent retry logic. Every `PagehaulError` carries a `code` field.

## Error Code Reference

`Retriable` is derived from `src/lib/failure-classifier.mjs` (the per-code retryability map); codes absent from that map default to `No`. `Suggestion` is quoted verbatim from `DEFAULT_SUGGESTIONS` in `src/lib/errors.mjs`; `—` means no default suggestion exists (the throw site may still set one, or `fullMessage` omits the `Suggestion:` clause).

| Code | Retriable | Suggestion |
|------|-----------|------------|
| `ABORTED` | No | — |
| `BROWSER_CRASH` | Yes | Retry or use an HTTP tier (ultralight/light) |
| `BROWSER_NOT_FOUND` | No | — |
| `BROWSER_POOL_CRASHED` | No | — |
| `BROWSER_POOL_EXHAUSTED` | No | — |
| `BROWSER_POOL_RESTART_FAILED` | No | — |
| `BROWSER_TIMEOUT` | Yes | Increase timeout or retry with a lighter tier |
| `BROWSER_UNAVAILABLE` | No | Install patchright-core or set CHROMIUM_PATH |
| `BULK_LIMIT` | No | — |
| `CDP_ENDPOINT` | No | — |
| `CDP_ROUTE_FAILED` | No | — |
| `CONCURRENCY_LIMIT` | No | — |
| `CONFIG_INVALID` | No | Ensure scrape.config.json is a valid JSON object (not an array) |
| `CONTENT_BLOCKED` | No | try --tier=balanced |
| `CONTENT_TOO_SHORT` | Yes | try --tier=balanced |
| `CRAWL_ABORTED` | No | Adjust crawl limits (maxDepth, maxPages) |
| `CRAWL_CHECKPOINT_CORRUPT` | No | — |
| `CRAWL_STREAM_ERROR` | No | — |
| `CRAWL_TIER_HINT_FAILED` | No | — |
| `DNS_LOOKUP_FAILED` | Yes | Check DNS resolution or network connectivity |
| `ENGINE_NOT_FOUND` | No | — |
| `EXTRACTION_EMPTY` | No | — |
| `EXTRACTION_FAILED` | Yes | Check the --extract spec format and selectors |
| `EXTRACTION_TIMEOUT` | No | — |
| `FETCH_FAILED` | Yes | Check network connectivity and URL |
| `FETCH_TIMEOUT` | No | — |
| `FORMAT_INVALID` | No | — |
| `HEADER_INVALID` | No | Use valid ASCII header names without CRLF characters |
| `HTTP_ERROR` | No | — |
| `INVALID_CONFIG` | No | — |
| `INVALID_PROXY_URL` | No | — |
| `INVALID_SCORING_METHOD` | No | — |
| `INVALID_SELECTOR` | No | — |
| `INVALID_SITE_ID` | No | — |
| `INVALID_TIER` | No | Use one of: ultralight, light, balanced, heavy, auto |
| `INVALID_URL` | No | Provide a valid http(s) URL |
| `MAX_BODY_EXCEEDED` | No | — |
| `MAX_HOPS_EXCEEDED` | No | — |
| `MEMORY_LIMIT` | No | Reduce page complexity or crawl size |
| `MISSING_FIELD` | No | Provide the required parameter |
| `NAVIGATION_TIMEOUT` | No | — |
| `NOT_FOUND` | No | — |
| `NO_BROWSER_INSTALLED` | No | — |
| `PAGE_LOAD_FAILED` | No | — |
| `PATH_TRAVERSAL` | No | Use a path within the current, home, or temp directory |
| `PORT_UNAVAILABLE` | No | — |
| `PROXY_UNKNOWN_STRATEGY` | No | — |
| `RATE_LIMITED` | Yes | Target rate-limited — retry later or reduce request rate |
| `ROBOTS_BLOCKED` | No | Path disallowed by robots.txt/ai.txt. If this is your site, check its robots.txt/ai.txt; --no-check-robots disables the check. |
| `ROBOTS_BODY_TOO_LARGE` | No | Reduce robots.txt size or use --no-check-robots to disable checks |
| `SCRAPE_TIMEOUT` | No | — |
| `SESSION_INVALID_NAME` | No | — |
| `SESSION_IN_USE` | No | — |
| `SESSION_NOT_FOUND` | No | — |
| `SESSION_SWEEP_DISABLED` | No | — |
| `SESSION_SWEEP_ROOT` | No | — |
| `SSRF_BLOCKED` | No | Check the URL or use a proxy — the target IP/host is blocked |
| `TIER_EXCEEDED` | No | Set tierCap in scrape.config.json or unset PROFILE=lite |
| `TIMEOUT_ERROR` | Yes | — |
| `UNSUPPORTED_CONTENT_TYPE` | No | pagehaul is an HTML scraper — binary content is not supported |
| `UPSTREAM_ERROR` | Yes | The server returned an error — retry later |
| `URL_TOO_LONG` | No | — |
| `WAF_BLOCKED` | No | Use a different tier or proxy |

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

## Exit Codes

| Code | Meaning |
|------|---------|
| `0`  | Success |
| `1`  | General error |
| `2`  | Client error (HTTP 4xx, missing URL, unknown subcommand) |
| `3`  | Server error (HTTP 5xx) |
