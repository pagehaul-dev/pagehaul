# Migration Guides

Moving from another scraper to pagehaul? Pick the guide for your current tool.

| Guide | Difficulty | Description |
|-------|-----------|-------------|
| [crawl4ai](crawl4ai.md) | Easy | Python → Node.js; similar mental models, 1:1 feature mapping |
| [Firecrawl](firecrawl.md) | Medium | SaaS API → self-hosted CLI; replaces API but not managed infra |
| [Playwright](playwright.md) | Easy | Raw browser automation → pagehaul's auto-tier pipeline |
| [Scrapy](scrapy.md) | Hard | Full framework → lightweight CLI; middleware/pipeline trade-offs |
| [Competitor C](competitor-c.md) | Hard | Adaptive scraping → fixed selectors; unique feature gaps |

## Choosing a migration path

- **Just need clean Markdown from URLs?** Any guide is Easy or Medium — pagehaul covers this natively.
- **Rely on framework-specific features** (Scrapy middlewares, Competitor C adaptive tracking)? Expect Hard — keep the old tool for those specific workloads.
- **Using Playwright directly?** You're already using pagehaul's browser engine. The migration is mostly deleting boilerplate.
