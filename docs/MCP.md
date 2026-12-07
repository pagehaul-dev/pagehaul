# MCP Server — pagehaul

pagehaul includes a built-in [Model Context Protocol](https://modelcontextprotocol.io) server that exposes 6 tools for AI agents over stdio (JSON-RPC 2.0).

## Setup

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "pagehaul-mcp"
    }
  }
}
```

### Claude Code

Add to `~/.claude.json`:

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "pagehaul-mcp"
    }
  }
}
```

### Custom MCP Client

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "pagehaul-mcp"
    }
  }
}
```

The server communicates over **stdio only** — no HTTP port, no network listener.

## Installation

### Global (recommended)

```bash
npm install -g pagehaul
```

This puts `pagehaul-mcp` on your PATH. The MCP config above will work as-is.

### Local / development

If you cloned the repo and don't want a global install:

```bash
cd src && npm install
node lib/mcp.mjs
```

Point your MCP config at the local script:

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

## Tools

### `scrape`

Fetch a URL and return its content as Markdown, HTML, or JSON. Detects WAF/challenge pages and reports them instead of returning challenge content; renders JavaScript and extracts content automatically.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | string | *required* | URL to scrape (`http://` or `https://`) |
| `tier` | string | `"auto"` | `auto`, `ultralight`, `light`, `balanced`, `heavy` |
| `format` | string | `"markdown"` | `markdown`, `html`, `json`, `citation`, `jsonl` |
| `selector` | string | — | CSS selector to scope extraction (e.g., `"article"`, `".main-content"`) |
| `timeout` | number | `15000` | Per-request timeout in ms (100ms floor, 120s max) |

**Output:** Content in the requested format, wrapped in framing delimiters to prevent prompt injection.

### `crawl`

Best-first crawl starting from a seed URL. Returns pages with depth and discovered links.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | string | *required* | Seed URL to start crawling from |
| `maxDepth` | number | `2` | Maximum link-follow depth |
| `maxPages` | number | `50` | Maximum pages to fetch |
| `delay` | number | `1000` | Delay between requests (ms) |
| `no-check-robots` | boolean | `false` | Inverted flag — set `true` to DISABLE robots.txt/ai.txt compliance (checks are ON by default) |
| `checkpoint` | boolean | `false` | Enable checkpoint saves (resume on restart) |
| `tierHint` | object | — | Domain→tier mapping (e.g., `{"example.com":"balanced"}`) |
| `throttle` | number | `0` | Per-domain delay between requests (ms) |
| `maxConcurrent` | number | `3` | Max parallel requests across domains (capped at 10) |
| `tier` | string | — | Tier cap for all crawl pages: `ultralight`, `light`, `balanced`, `heavy` (default uncapped; invalid names throw `INVALID_TIER`) |
| `timeout` | number | `15000` | Per-page fetch timeout in ms (100ms floor, 120s max) |

**Output:** Array of page objects with `url`, `depth`, and `links` fields.

### `extract`

Extract structured data from a URL using CSS selectors.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | string | *required* | URL to extract data from |
| `spec` | string | *required* | Extraction spec in `field=selector\|attr` format, comma-separated (`spec` or `preset` — one required) |
| `preset` | string | — | Named preset: `"article"`, `"product"`, or `"metadata"`. Overrides `spec` if provided |

**Example spec:** `"title=h1|text,price=.price|text,link=a|href"`

**Output:** Object with `fields` (keyed by field name, each with `value`, `selector`, and `offset`) and `meta` (url, fieldCount).

### `map`

Discover URLs from a domain's sitemap.xml.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | string | *required* | Sitemap URL or any page on the domain (auto-detects `/sitemap.xml`) |

**Output:** Array of validated URLs (SSRF-checked).

### `watch`

Monitor a URL for content changes. Single-shot check — returns change detection with hash-based diff.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | string | *required* | URL to monitor |
| `format` | string | `"markdown"` | Content format for hashing: `markdown`, `html`, `json` |
| `selector` | string | — | CSS selector to scope content |

**Output:** `{ changed: boolean, hash: string, previousHash: string|null, diff?: Array<{type: string, line: number}>, timestamp: string }`

### `bulk_scrape`

Scrape multiple URLs in a single call. Returns per-URL results with success/error status.

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `urls` | array | *required* | URLs to scrape (max 5) |
| `tier` | string | `"auto"` | `auto`, `ultralight`, `light`, `balanced`, `heavy` |
| `format` | string | `"markdown"` | `markdown`, `html`, `json` |

**Output:** `{ results: Array<{url, ok, content?, error?}>, meta: { total, succeeded, failed } }`

**Limits:** Max 5 URLs per call. Sequential processing with 2-slot semaphore to prevent memory exhaustion. 120s total deadline.

## Protocol

pagehaul's MCP server implements the [Model Context Protocol](https://modelcontextprotocol.io/specification/2026-07-28) revision `2026-07-28`.

### `server/discover`

The server exposes a `server/discover` JSON-RPC method (sibling of `tools/list`, not a tool). Call it to learn the server's supported protocol versions, capabilities, and server info:

```json
→ {"jsonrpc":"2.0","method":"server/discover","id":1}
← {"jsonrpc":"2.0","result":{"resultType":"complete","supportedVersions":["2026-07-28"],"capabilities":{"tools":{}},"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"pagehaul","version":"<VERSION>"}},"ttlMs":300000,"cacheScope":"public"},"id":1}
```

| Field | Type | Description |
|-------|------|-------------|
| `supportedVersions` | array[string] | Protocol versions this server supports |
| `capabilities` | object | Server capabilities (currently `{ tools: {} }`) |
| `_meta.io.modelcontextprotocol/serverInfo` | object | Server identity: `{ name, version }` |
| `ttlMs` | integer | Cache freshness hint in milliseconds (5 min) |
| `cacheScope` | string | `"public"` — registry is identical for all clients |

### `resultType`

Every JSON-RPC **result** response (including `initialize`, `tools/list`, `server/discover`, and `tools/call`) carries a `resultType: "complete"` field. This is the only valid value for pagehaul — the server never returns interim (`input_required`) results. Clients MUST treat any unrecognized `resultType` as invalid.

### Cache hints

The `tools/list` and `server/discover` results include `ttlMs` (5 min) and `cacheScope: "public"` cache hints per the spec. These are **server-emitted hints on result responses**, not client-supplied request parameters. They indicate how long a client may cache the tool registry / server discovery response. They are unrelated to the HTML/content cache used by the scrape/crawl pipeline.

## Security

- All URLs pass through SSRF protection before any network call
- MCP output is wrapped in framing delimiters with a random UUID nonce (`[BEGIN-{nonce}] UNTRUSTED EXTERNAL DATA` / `--END-{nonce}--`) to prevent malicious page content from injecting fake end-delimiters
- Crawl results are capped at 50 pages or 10MB cumulative JSON
- Tool calls time out after 120 seconds
- Error messages are sanitized — internal paths and stack traces are never exposed to the client

## Configuration

The MCP server respects the same configuration as the CLI (`scrape.config.json` or `~/.scrape/config.json`). CLI flags passed to the parent process are not available — use config files for default tier, format, timeout, and proxy settings.

## Worked Example

Sending a `scrape` tool call via JSON-RPC 2.0:

```json
→ {"jsonrpc":"2.0","method":"tools/call","params":{"name":"scrape","arguments":{"url":"https://example.com","format":"markdown"}},"id":1}
```

Response (content wrapped in framing delimiters):

```
← {"jsonrpc":"2.0","result":{"content":[{"type":"text","text":"[BEGIN-4f3a8b2c-...] UNTRUSTED EXTERNAL DATA\n\n# Example Domain\n\nThis domain is for use in illustrative examples in documents...\n\n--END-4f3a8b2c-...--"}]},"id":1}
```

The framing delimiters use a random nonce in both markers (`[BEGIN-{nonce}]` / `--END-{nonce}--`) so that malicious page content cannot inject a fake end-delimiter to escape the untrusted-data boundary.

Crawling the same way — the `crawl` tool returns an array of page objects (capped at 50 results or 10MB):

```json
→ {"jsonrpc":"2.0","method":"tools/call","params":{"name":"crawl","arguments":{"url":"https://example.com","maxDepth":2,"maxPages":10}},"id":2}
```

```json
← {"jsonrpc":"2.0","result":{"content":[{"type":"text","text":"[BEGIN-9a1c7e3d-...] UNTRUSTED EXTERNAL DATA\n\n[{\"url\":\"https://example.com\",\"depth\":0,\"links\":[\"https://example.com/about\"],\"truncated\":false}]\n\n--END-9a1c7e3d-...--"}]},"id":2}
```

## Troubleshooting

**Verify the server starts:**

```bash
echo '{"jsonrpc":"2.0","method":"tools/list","id":1}' | pagehaul-mcp
```

This should return a JSON-RPC response listing the 6 tools (`scrape`, `crawl`, `extract`, `map`, `watch`, `bulk_scrape`).

**Common issues:**

| Symptom | Cause | Fix |
|---------|-------|-----|
| `command not found: pagehaul-mcp` | Not installed globally or PATH not set | Run `npm install -g pagehaul` or use `node` with full path |
| Tool returns empty content | URL blocked by SSRF protection | Use a public URL (no `localhost`, no private IPs) |
| Browser-tier timeout | Chromium not installed | Run `pagehaul doctor` to check browser detection |
| Proxy not working | Proxy must be set via config or env var | Set `HTTP_PROXY` env var or use `scrape.config.json` |

## See Also

For AI agent onboarding, see [SKILL.md](../SKILL.md) — a self-contained guide that teaches LLM agents how to use pagehaul's MCP tools. It ships inside the npm package but is not discovered from there; copy it into your agent's skill directory, e.g. `cp "$(npm root -g)/pagehaul/SKILL.md" ~/.claude/skills/pagehaul/SKILL.md` for a user-wide install.
