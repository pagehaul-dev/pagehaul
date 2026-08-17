# pagehaul Recipes

Real-world usage patterns for pagehaul. Each recipe is copy-paste ready.

| # | Recipe | What you'll learn |
|---|--------|-------------------|
| [1](01-scrape-to-markdown.md) | Scrape a URL to Markdown | The simplest path to clean content |
| [2](02-extract-structured-data.md) | Extract structured data | CSS selectors → JSON |
| [3](03-crawl-sitemap.md) | Crawl a sitemap | Full site discovery + BFS crawl |
| [4](04-proxy-rotation.md) | Proxy rotation | Avoid bans, distribute load |
| [5](05-mcp-server.md) | MCP server for AI agents | One config line for Claude Code |
| [6](06-batch-scrape.md) | Batch scrape 100 URLs | Parallel processing with limits |
| [7](07-auth-scraping.md) | Scrape behind login | Persistent browser sessions |
| [8](08-docker-deploy.md) | Deploy with Docker | VPS production deployment |
| [9](09-rag-pipeline.md) | Build a RAG pipeline | Crawl → index → retrieve |
| [10](10-page-monitor.md) | Monitor page for changes | Diff-based change detection |

## Quick Start

```bash
# Install
npm install -g pagehaul

# First scrape
pagehaul scrape https://example.com
```

## Need help?

- [QUICKSTART.md](../../QUICKSTART.md) — first scrape in 30 seconds
- [docs/MCP.md](../MCP.md) — MCP server setup
- [docs/PROXY.md](../PROXY.md) — proxy configuration
- [GitHub Issues](https://github.com/pagehaul-dev/pagehaul/issues) — bug reports
