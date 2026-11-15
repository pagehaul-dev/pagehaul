# Use pagehaul as an MCP Server

> Connect pagehaul to Claude Code or Cursor as a tool — the agent can scrape, crawl, and extract data on demand.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- Claude Code, Cursor, or any MCP client

## Step 1: Add to your MCP config

Claude Code (`~/.claude.json` or project `.mcp.json`):

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "npx",
      "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"]
    }
  }
}
```

Or from a local install:

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "node",
      "args": ["/path/to/pagehaul/src/lib/mcp.mjs"]
    }
  }
}
```

## Available MCP tools

| Tool | What it does | Key parameters |
|------|-------------|----------------|
| `scrape` | Fetch URL → Markdown/HTML/JSON/citation | `url`, `tier`, `format`, `selector`, `timeout` |
| `crawl` | Best-first crawl from seed URL | `url`, `maxDepth`, `maxPages`, `delay`, `no-check-robots`, `checkpoint`, `tierHint`, `throttle`, `maxConcurrent`, `tier`, `timeout` |
| `extract` | CSS selector extraction → JSON | `url`, `spec`, `preset` |
| `map` | Get sitemap URLs | `url` |
| `watch` | Single-shot change detection with hash diff | `url`, `selector`, `format` |
| `bulk_scrape` | Scrape up to 5 URLs sequentially | `urls`, `tier`, `format` |

### Crawl tool parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | string | *required* | Seed URL to start crawling from |
| `maxDepth` | number | 2 | Maximum link-follow depth |
| `maxPages` | number | 50 | Maximum pages to fetch |
| `delay` | number | 1000 | Delay between requests in ms |
| `no-check-robots` | boolean | false | Set true to DISABLE robots.txt/ai.txt compliance (checks are ON by default) |
| `checkpoint` | boolean | false | Enable checkpoint saves (resume on restart) |
| `tierHint` | object | — | Domain→tier mapping, e.g. `{"example.com":"balanced","*":"ultralight"}` |
| `throttle` | number | 0 | Per-domain delay between crawl requests in ms |
| `maxConcurrent` | number | 3 |
| `tier` | string | — | Tier cap for all pages (default uncapped) |
| `timeout` | number | 15000 | Per-page fetch timeout in ms (100ms floor, 120s max) | Max parallel crawl requests across domains (capped at 10) |

## Step 2: Use it

Once configured, Claude Code or Cursor gains `scrape`, `crawl`, `extract`, and `map` as callable tools. The agent can:

- "Scrape this blog post and summarize it"
- "Extract all product prices from this page"
- "Crawl the docs site and list all pages"
- "Get the sitemap for this domain"

## Variations

```bash
# Test the MCP server directly (JSON-RPC over stdio)
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' | node src/lib/mcp.mjs

# List available tools
echo '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | node src/lib/mcp.mjs

# Call scrape tool directly
echo '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"scrape","arguments":{"url":"https://example.com","format":"markdown"}}}' | node src/lib/mcp.mjs
```

## Learn more

- [docs/MCP.md](../MCP.md) — full MCP server documentation
- [SKILL.md](../../SKILL.md) — AI agent onboarding guide
