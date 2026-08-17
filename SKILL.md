---
name: pagehaul
description: Lightweight web scraper CLI and MCP server for AI agents. 4-tier auto-escalation, SSRF protection, <50MB RAM.
---

# pagehaul

Lightweight web scraper for AI agents and servers. Runs as CLI, HTTP server, or MCP server.

## Quick Start

```bash
# CLI
npx -p pagehaul pagehaul scrape https://example.com

# MCP server (stdio)
npx -p pagehaul pagehaul-mcp

# HTTP server
npx -p pagehaul pagehaul serve
```

## MCP Configuration

Add to your MCP client config (e.g. Claude Desktop):

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "npx",
      "args": ["-p", "pagehaul", "pagehaul-mcp"]
    }
  }
}
```

For local development (running from source):

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "node",
      "args": ["src/lib/mcp.mjs"]
    }
  }
}
```

## Tools

pagehaul exposes 4 MCP tools: `scrape`, `crawl`, `extract`, `map`.

### scrape

Scrape a URL and return content as Markdown, HTML, or JSON.

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `url` | string (uri) | yes | — | URL to scrape |
| `tier` | string | no | `auto` | `ultralight`, `light`, `balanced`, `heavy`, or `auto` |
| `format` | string | no | `markdown` | `markdown`, `html`, or `json` |
| `selector` | string | no | — | CSS selector to scope extraction |

Returns: `_meta: { tier, format, waf: { detected, vendor, confidence, evidence } }` — Check `_meta.waf.detected` to decide if browser tier is needed

### crawl

BFS crawl starting from a seed URL.

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `url` | string (uri) | yes | — | Seed URL |
| `maxDepth` | number | no | `2` | Maximum link-follow depth |
| `maxPages` | number | no | `50` | Maximum pages to fetch |
| `delay` | number | no | `1000` | Delay between requests (ms) |
| `checkRobots` | boolean | no | `false` | Respect robots.txt |
| `checkpoint` | boolean | no | `false` | Enable checkpoint saves |
| `tierHint` | object | no | — | Domain→tier mapping |
| `throttle` | number | no | `0` | Per-domain delay (ms) |
| `maxConcurrent` | number | no | `3` | Max parallel requests (cap: 10) |

Returns: Array of `{ url, depth, links }`

### extract

Extract structured data using CSS selectors.

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `url` | string (uri) | yes | — | URL to extract from |
| `spec` | string | yes | — | `field=selector|attr` format, comma-separated |

Returns: `{ fields, meta }`

### map

Get sitemap URLs for a domain.

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `url` | string (uri) | yes | — | Sitemap URL or any page on domain |

Returns: Array of URL strings

## Tier System

4-tier auto-escalation from lightweight to full browser:

| Tier | Engine | RAM | When to use |
|------|--------|-----|-------------|
| `ultralight` | impit (anti-detection) | ~30-50MB | Default first attempt |
| `light` | Native fetch + cookies | ~10MB | When impit fails |
| `balanced` | Chromium (headless shell) | ~200-350MB | JS-rendered pages |
| `heavy` | Chromium (full) | ~300-450MB | Complex SPAs |

`auto` mode tries each tier in order and escalates on failure.

## Security

- **SSRF protection**: All URLs validated through `src/lib/ssrf.mjs`. Private IPs, link-local, and internal addresses blocked.
- **Content framing**: MCP results wrapped in `[BEGIN PAGEHAUL OUTPUT]` / `[END-PAGEHAUL OUTPUT]` delimiters with random nonce to prevent prompt injection.
- **No eval**: No `eval`, `Function`, or dynamic code execution.
- **Server bind**: HTTP server defaults to `127.0.0.1`. Use `--host` explicitly for remote access.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PAGEHAUL_PROXY` | — | HTTP/SOCKS5 proxy URL |
| `PAGEHAUL_COOKIE_JAR_ENABLE` | `1` | Set to `0` to disable cookie jar |
| `PAGEHAUL_SESSION_SWEEP_ENABLE` | `0` | Set to `1` for auto session cleanup |
| `PAGEHAUL_SESSION_TTL_HOURS` | `24` | Session TTL before sweep |
| `PAGEHAUL_SESSION_MAX` | `10` | Max session directories |

## Limitations

- 500KB max output per MCP tool call (truncated with notice)
- 120s timeout per tool call
- Crawl capped at 50 pages or 10MB cumulative JSON
- No proxy auth in logs (credentials redacted)
- Android/Termux: requires `--no-sandbox` flag

## License

MIT
