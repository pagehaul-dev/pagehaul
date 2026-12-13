# pagehaul Documentation

Complete reference for pagehaul — the lightweight 4-tier web scraper & crawler CLI, HTTP server, and MCP server for AI agents. Back to the [README](../README.md) for a project overview.

## Start Here

1. **[QUICKSTART.md](../QUICKSTART.md)** — Install pagehaul and run your first scrape in under 2 minutes.
2. **[TROUBLESHOOTING.md](TROUBLESHOOTING.md)** — Common errors, device-specific fixes, and diagnostic commands.
3. **[FAQ.md](FAQ.md)** — Answers to the questions new users actually ask (legality, RAM, browser choice, comparisons).

## Reference

| Document | Audience | What it covers |
|----------|----------|----------------|
| [API.md](API.md) | Developers | `scrapeUrl()` function signature, options, return shape, exit codes |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Contributors | Pipeline design, tier engine, module layout, data flow |
| [BROWSERS.md](BROWSERS.md) | All users | Browser detection, engine selection (Chromium/Firefox), Playwright/patchright details |
| [CONFIGURATION.md](CONFIGURATION.md) | All users | Config file format, all CLI flags, all environment variables |
| [comparisons/pagehaul-vs-firecrawl.md](comparisons/pagehaul-vs-firecrawl.md) | Evaluators | Honest head-to-head vs Firecrawl — benchmark numbers, where each wins |
| [comparisons/pagehaul-vs-crawl4ai.md](comparisons/pagehaul-vs-crawl4ai.md) | Evaluators | Honest head-to-head vs Crawl4AI — benchmark numbers, where each wins |
| [CROSS-DEVICE.md](CROSS-DEVICE.md) | Termux/mobile users | Android/Termux setup, low-RAM tuning, `--no-sandbox` rationale |
| [DEPLOY.md](DEPLOY.md) | DevOps | Docker, systemd, reverse-proxy, production hardening |
| [ERROR-CODES.md](ERROR-CODES.md) | Developers + agents | All `[CODE]` values, messages, suggestions, and programmatic handling |
| [INCIDENT-CHECKLIST.md](INCIDENT-CHECKLIST.md) | DevOps | Security/availability incident response steps |
| [MCP.md](MCP.md) | AI-agent developers | MCP server setup, tool schemas, JSON-RPC protocol, prompt-injection framing |
| [MCP-AGENT.md](MCP-AGENT.md) | AI agents | Tool-selection guide, parameter cheat sheet, error handling, output framing, token-budget guidance |
| [PRICING.md](PRICING.md) | All users | Free, MIT, no paid tier — what "free" means, support, license |
| [PROXY.md](PROXY.md) | All users | Proxy configuration, rotation strategies, `--proxy-list` format |
| [UPGRADING.md](UPGRADING.md) | All users | Breaking changes between minor versions and migration steps |

## Architecture Decision Records

| ADR | Decision |
|-----|----------|
| [0001](adr/0001-ssrf-production-block.md) | SSRF protection cannot be bypassed in production (`NODE_ENV=production`) |
| [0002](adr/0002-dompurify-removal.md) | DOMPurify removed — cheerio `cleanHtml` is the sanitization layer under happy-dom |
| [0003](adr/0003-pure-npm-package.md) | Shipped product must be 100% pure npm — no Python or non-Node runtime |
| [0004](adr/0004-2-7gb-ram-budget.md) | 2.7GB device RAM is the design floor; every feature must fit |

## Recipes

Task-oriented, copy-paste-ready workflows live in [recipes/](recipes/README.md):

- [Scrape to Markdown](recipes/scrape-to-markdown.md)
- [Batch scraping](recipes/batch-scrape.md)
- [Crawl a sitemap](recipes/crawl-sitemap.md)
- [Extract structured data](recipes/extract-structured-data.md)
- [Monitor a page for changes](recipes/page-monitor.md)
- [Use pagehaul as an MCP server](recipes/mcp-server.md)
- [Auth / session scraping](recipes/auth-scraping.md)
- [Proxy rotation](recipes/proxy-rotation.md)
- [RAG pipeline](recipes/rag-pipeline.md)
- [Docker deployment](recipes/docker-deploy.md)

## "I want to…" Task Index

| Task | Document |
|------|----------|
| Scrape a single page | [QUICKSTART.md](../QUICKSTART.md) → `pagehaul scrape <url>` |
| Scrape 100 URLs | [recipes/batch-scrape.md](recipes/batch-scrape.md) |
| Crawl an entire site | [recipes/crawl-sitemap.md](recipes/crawl-sitemap.md) |
| Extract product prices / articles | [recipes/extract-structured-data.md](recipes/extract-structured-data.md) |
| Connect Claude Code / Cursor to pagehaul | [recipes/mcp-server.md](recipes/mcp-server.md) |
| Choose the right MCP tool / parameters | [MCP-AGENT.md](MCP-AGENT.md) |
| Scrape behind a login | [recipes/auth-scraping.md](recipes/auth-scraping.md) |
| Rotate proxies | [recipes/proxy-rotation.md](recipes/proxy-rotation.md) |
| Monitor a page for changes | [recipes/page-monitor.md](recipes/page-monitor.md) |
| Feed scraped content to a RAG pipeline | [recipes/rag-pipeline.md](recipes/rag-pipeline.md) |
| Deploy as a server / Docker container | [recipes/docker-deploy.md](recipes/docker-deploy.md) |
| Run on Android / Termux | [CROSS-DEVICE.md](CROSS-DEVICE.md) |
| Handle an error code programmatically | [ERROR-CODES.md](ERROR-CODES.md) |
| Migrating to 0.2 | [UPGRADING.md](UPGRADING.md) |
| Contribute code | [CONTRIBUTING.md](../CONTRIBUTING.md) |
| Compare pagehaul to Firecrawl / Crawl4AI | [comparisons/](comparisons/) |

## Contributing

See the [CONTRIBUTING.md](../CONTRIBUTING.md) for the full contributor guide: dev setup, test suite, PR workflow, and the path to 1.0. Architecture context for contributors lives in [ARCHITECTURE.md](ARCHITECTURE.md).