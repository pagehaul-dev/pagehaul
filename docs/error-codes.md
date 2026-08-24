# pagehaul Error Codes

> Machine-readable error codes for AI agent retry logic. Every `PagehaulError` carries a `code` field.

## Error Code Reference

| Code | Retriable | Suggestion |
|------|-----------|------------|
| `SSRF_BLOCKED` | No | Check the URL or use a proxy — the target IP/host is blocked |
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
| `FORMAT_INVALID` | No | Use one of: markdown, html, json |
| `HEADER_INVALID` | No | Use valid ASCII header names without CRLF characters |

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
2. **`isRetriable: true`** → safe to retry with same or different tier
3. **`isRetriable: false`** → fix input before retrying (bad URL, bad tier, bad spec)
4. **`BROWSER_TIMEOUT`/`BROWSER_CRASH`** → retry with HTTP tier (ultralight/light)
5. **`WAF_BLOCKED`** → try a higher tier or different proxy
6. **`TIER_EXCEEDED`** → all tiers failed, page may be inaccessible
