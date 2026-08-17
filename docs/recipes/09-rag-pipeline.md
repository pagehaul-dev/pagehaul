# Build a RAG Pipeline with pagehaul

> Crawl a documentation site and feed clean Markdown into a vector database for retrieval-augmented generation.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- A vector DB (Chroma, Qdrant, or similar) and an embedding model

## Step 1: Crawl the docs and collect Markdown

```bash
pagehaul crawl https://docs.example.com \
  --crawl-depth=3 \
  --crawl-max-pages=50 \
  --format=markdown \
  --out=crawl-results.jsonl \
  --throttle=500
```

**Expected output (JSONL, one JSON object per line):**

Each line contains:

| Field | Type | Description |
|-------|------|-------------|
| `url` | string | Page URL |
| `depth` | number | Link-follow depth from seed |
| `links` | string[] | Discovered links on this page |
| `content` | string | Markdown content (only when `--format=markdown`) |

```jsonl
{"url":"https://docs.example.com/","depth":0,"links":["https://docs.example.com/guide"],"content":"# Welcome to Example Docs\n\n..."}
{"url":"https://docs.example.com/guide","depth":1,"links":[],"content":"# Getting Started\n\n..."}
```

**Note:** The `content` field is conditional — it appears only when `--format` is set to `markdown` or `json`. Without `--format`, crawl output contains `url`, `depth`, and `links` only.

## Step 2: Or use batch mode for a curated URL list

```bash
pagehaul scrape https://docs.example.com --batch=doc-urls.txt --format=markdown --out=docs.md
```

## Step 3: Or extract specific content with selectors

```bash
pagehaul extract https://docs.example.com/guide/getting-started \
  --extract='title=h1|text,body=article|text,code=pre code|text'
```

## Pipeline example (Node.js)

```javascript
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

// Read crawl output and index into vector DB
const rl = createInterface({ input: createReadStream('crawl-results.jsonl') });

for await (const line of rl) {
  const page = JSON.parse(line);
  // Index page.url + page.content into your vector DB
  // e.g., await vectorDb.upsert({ id: page.url, text: page.content });
}
```

## Variations

```bash
# Crawl with robots.txt compliance
pagehaul crawl https://docs.example.com --check-robots --crawl-depth=2

# Scrape single pages with metadata
pagehaul scrape https://docs.example.com/guide --format=json --metadata

# Use as MCP tool — the agent crawls and indexes automatically
# (Configure MCP per Recipe 5, then ask Claude to crawl and summarize)
```

## Learn more

- [05-mcp-server.md](05-mcp-server.md) — MCP setup for agent-driven crawling
- [docs/CONFIGURATION.md](../CONFIGURATION.md) — crawl and format options
