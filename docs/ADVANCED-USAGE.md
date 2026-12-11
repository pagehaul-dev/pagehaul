# Advanced Usage — pagehaul

## HTTP Server Mode

The HTTP server lets AI agents scrape via HTTP instead of the command line. Useful when your agent framework supports REST APIs but not shell commands.

### Starting the Server

```bash
pagehaul serve                          # Default port 7717
pagehaul serve --port=8888              # Custom port
PAGEHAUL_PORT=8888 pagehaul serve       # Via env var
```

### Endpoints

| Method | Path | Parameters | Description |
|--------|------|------------|-------------|
| GET | `/` | — | Server info, version, available endpoints |
| GET | `/health` | — | Health check (`{"ok":true}`) |
| GET | `/scrape` | `url` (required) | Scrape a URL |
| GET | `/scrape` | `url`, `tier` | Specify tier: auto, ultralight, light, balanced, heavy |
| GET | `/scrape` | `url`, `format` | Output format: markdown, html, json, citation, jsonl |
| GET | `/scrape` | `url`, `selector` | CSS selector to scope extraction |
| GET | `/scrape` | `url`, `timeout` | Per-request timeout in ms (100ms floor, 120s max) |
| GET | `/crawl` | `url` (required), `depth`, `maxPages`, `delay`, `tier`, `format`, `timeout` | Best-first crawl from seed URL (JSONL output) |
| GET | `/extract` | `url` (required), `extract` | Extract structured data via CSS selectors |
| GET | `/map` | `url` (required) | Discover URLs from sitemap.xml |
| GET | `/watch` | `url` (required), `selector` | Single-shot content change detection (returns `{changed, hash, previousHash, diff, timestamp}`) |

### Response Format

**Success:**
```json
{
  "ok": true,
  "tier": "ultralight",
  "format": "markdown",
  "content": "# Example Domain\n\nThis domain is for use..."
}
```

**Error:**
```json
{
  "ok": false,
  "error": "url parameter required"
}
```

### Configuration

Port can be configured three ways (in order of priority):
1. `--port` flag: `pagehaul serve --port=8888`
2. `PAGEHAUL_PORT` env var
3. Default: `7717`

### Security

- Binds to `127.0.0.1` (loopback only) by default — use `--host 0.0.0.0` for external access (requires `PAGEHAUL_API_KEY`)
- SSRF protection: all incoming URLs pass through `validateUrl()` — blocks private IPs, localhost, non-HTTP schemes
- CORS: only allows `localhost` and `127.0.0.1` origins
- Authentication: required when bound to non-loopback (see `PAGEHAUL_API_KEY` in ../SECURITY.md)
- See ../SECURITY.md for full threat model

---

## Custom Configuration

### Environment Variables

These are process environment variables — pagehaul reads no dotenv file. Set them in your shell (`export VAR=value`), pass them to a container (`docker run -e VAR=value`), or declare them in a service unit:

```bash
# Optional: Override auto-detected browser path (auto-detected by default)
# CHROMIUM_PATH=/usr/bin/google-chrome-stable
# CHROMIUM_PATH=/usr/bin/firefox

# Required: Use system browser, don't download Playwright's own
PLAYWRIGHT_BROWSERS_PATH=0

# Optional: Explicitly select browser (default: auto)
# Options: auto, chromium, chrome, firefox, edge
# PAGEHAUL_BROWSER=firefox

# Recommended: Reduce Node.js memory overhead
NODE_ENV=production

# Optional: cap Node's own heap (export in your shell — pagehaul itself sets no heap cap)
NODE_OPTIONS=--max-old-space-size=512

# Optional: HTTP server port (default 7717)
PAGEHAUL_PORT=7717

# Optional: Session management
# PAGEHAUL_SESSION_TTL_HOURS=24
# PAGEHAUL_SESSION_MAX=10
# PAGEHAUL_SESSION_SWEEP_ENABLE=1
```

### Rate Limiting

The default inter-request delay is 1500ms. To change it, edit the `DEFAULT_RATE_LIMIT_MS` constant in `src/lib/retry.mjs` (requires source edit):

```javascript
const DEFAULT_RATE_LIMIT_MS = 3000; // 3 seconds between scrapes
```

Or disable the built-in inter-request delay (development/testing only — blocked when NODE_ENV is set to anything other than `development` or `test`, including `production`):
```bash
pagehaul scrape https://example.com --no-rate-limit
```

### Caching

Disable cache for a single scrape:
```bash
pagehaul scrape https://example.com --no-cache
```

The cache is in-memory (per-process Map, 5-minute TTL) — there is no disk cache to clear. Restart the server or set `PAGEHAUL_CACHE_DISABLE=1` to disable it entirely.

## Custom User Agents

HTTP tiers send an honest `pagehaul/<version> (+https://github.com/pagehaul-dev/pagehaul)` User-Agent by default. To rotate real browser UAs instead (32 embedded Chrome/Firefox/Edge/Safari strings):
```bash
pagehaul scrape https://example.com --rotate-ua
```
`--no-rotate-ua` is accepted as an alias of the default. Browser tiers always use a real browser UA — a TLS/UA mismatch under the driven Chromium binary is itself a detection signal.

## Custom Viewport

The default viewport is 1280x720. To change it, edit `DEFAULT_VIEWPORT` in `src/lib/browser-launch.mjs:104` (requires source edit):

```javascript
// Mobile viewport
const DEFAULT_VIEWPORT = { width: 375, height: 812 }; // iPhone X size

// Tablet viewport
const DEFAULT_VIEWPORT = { width: 768, height: 1024 };

// Desktop viewport (default)
const DEFAULT_VIEWPORT = { width: 1280, height: 720 };
```

## Proxy Configuration

### Single proxy (CLI flag)
```bash
pagehaul scrape https://example.com --proxy=http://proxy.example.com:8080
```

### Proxy rotation in batch mode
```bash
echo -e "http://proxy1:8080\nhttp://proxy2:8080" > proxies.txt
pagehaul scrape --batch urls.txt --proxy-list=proxies.txt
```

### Environment variables
```bash
export HTTP_PROXY=http://proxy.example.com:8080
export HTTPS_PROXY=http://proxy.example.com:8080
pagehaul scrape https://example.com --tier=ultralight
```

## Custom CSS Extraction

Use the `--selector` flag to scope extraction to a CSS selector:

```bash
# Extract only the article element
pagehaul scrape https://example.com --selector=article

# Extract specific section
pagehaul scrape https://example.com --selector=.content-body
```

## Crawling

`pagehaul crawl` pulls a whole site from a seed URL — best-first frontier (keyword overlap, path
depth, domain authority), same-domain scoping by default, bounded by depth and page caps:

```bash
# Crawl 2 levels deep, max 10 pages, streaming JSONL to stdout
pagehaul crawl https://example.com --crawl-depth=2 --crawl-max-pages=10

# Slow, polite crawl of a docs site
pagehaul crawl https://docs.example.com --crawl-depth=3 --crawl-max-pages=50 --throttle=2000
```

Key flags (crawl only):

- `--crawl-depth=<n>` — link-follow depth from the seed (default: 2)
- `--crawl-max-pages=<n>` — hard cap on pages fetched (default: 50)
- `--throttle=<ms>` — per-domain delay between requests (politeness)
- `--checkpoint` / `--checkpoint-path=<f>` / `--checkpoint-interval=<n>` / `--checkpoint-cleanup` —
  save progress during the crawl; re-run with `--checkpoint` to resume where it left off

Output is newline-delimited JSON (one page object per line: `url`, `depth`, `links`, `truncated`)
so streaming consumers see results as they arrive. The `truncated` flag is true when a page's HTML
was cut at 500KB. The same engine backs the HTTP `GET /crawl` endpoint (also NDJSON) and the MCP
`crawl` tool (returns an array of page objects, capped at 50 results or 10MB).

## Scheduled Scraping (via Cron)

If you have `cronie` or `termux-services` installed:

```bash
# Every day at 6 AM
echo "0 6 * * * pagehaul scrape --batch urls.txt --tier=ultralight --format=json --out=/tmp/daily-report.json" | crontab -
```

## Integration with AI Agents

### MCP Server (Recommended)

MCP (Model Context Protocol) is the open standard for connecting AI agents to tools. Add one line to your MCP config and your agent can scrape, crawl, extract structured data, and map sitemaps.

**Claude Code / Cline / Windsurf:**
```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "node",
      "args": ["/absolute/path/to/pagehaul/src/lib/mcp.mjs"]
    }
  }
}
```

The MCP server provides 6 tools: `scrape`, `crawl`, `extract`, `map`, `watch`, and `bulk_scrape`.

### Hermes Agent
```bash
# In Hermes, use terminal() to call the scraper
terminal("pagehaul https://example.com --tier=auto --format=markdown", timeout=60)
```

### Claude Code
```bash
# Claude Code on Android via Termux
claude -p "Scrape https://example.com and summarize the content" --tool "terminal('pagehaul https://example.com --tier=auto --format=markdown', timeout=60)"
```

### Custom Script
```bash
#!/bin/bash
# scrape-and-summarize.sh
CONTENT=$(pagehaul "$1" --tier=auto --format=markdown 2>/dev/null)
echo "$CONTENT" | head -100  # First 100 lines
```