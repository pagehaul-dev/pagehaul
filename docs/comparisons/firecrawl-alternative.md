# pagehaul: Self-Hosted Firecrawl Alternative — No API Key, No Cloud

Tired of paying per scrape? Need Firecrawl-style features but can't send your data to a third-party SaaS? pagehaul gives you self-hosted web scraping with SSRF protection, LLM extraction, and a built-in MCP server — all under 8 npm dependencies.

## The Problem with Firecrawl

Firecrawl is a powerful web scraping API, but it comes with trade-offs:

- **Data leaves your network.** Every URL you scrape goes through Firecrawl's servers. For internal tools, healthcare data, financial data, or anything under GDPR/HIPAA, that's a non-starter.
- **Per-page pricing adds up fast.** Firecrawl charges credits per page, with additional costs for extraction, highlighting, and Q&A features. A high-volume crawl can become expensive quickly.
- **Vendor lock-in.** Your scraping logic is tied to Firecrawl's API format. If they change pricing, deprecate an endpoint, or go down, your pipeline stops.
- **SSRF protection not documented.** Firecrawl does not document SSRF protection for its self-hosted deployment. If your instance is exposed, it may fetch internal network addresses like `http://169.254.169.254/latest/meta-data` (AWS metadata) or `http://localhost:6379/` (Redis).

## What pagehaul Gives You

### Self-Hosted, No API Key

```bash
# Install once, use forever
npm install -g pagehaul

# Scrape a page — no API key needed
pagehaul scrape https://example.com

# Start an HTTP server
pagehaul serve --port=8080

# Or use the built-in MCP server for AI agents
pagehaul-mcp  # MCP over stdio — zero config
```

Your data stays on your machine. No API keys to manage, no rate limits to hit, no credits to buy.

### Built-in SSRF Protection

Unlike Firecrawl, pagehaul blocks every URL through DNS resolution + CIDR blocking + per-hop redirect validation before any request is made. This protects against CVE-2026-33626 — SSRF attacks that trick scrapers into accessing internal services.

```bash
# These are all blocked automatically
pagehaul scrape http://169.254.169.254/latest/meta-data  # ❌ Blocked
pagehaul scrape http://localhost:6379/                    # ❌ Blocked
pagehaul scrape http://[::1]/                             # ❌ Blocked
```

### LLM Extraction (Same as Firecrawl)

pagehaul now supports LLM-powered extraction — the same capability that makes Firecrawl's `/extract` endpoint powerful:

```bash
# Freeform prompt extraction
pagehaul extract https://example.com \
  --extract='data=body|llm:Extract all product names and prices' \
  --llm-extract

# Schema-guaranteed JSON output
pagehaul extract https://example.com \
  --extract='data=body|json:{"type":"object","properties":{"name":{"type":"string"},"price":{"type":"number"}}}' \
  --llm-extract
```

Configure your LLM endpoint via environment variables — works with OpenAI, Anthropic, Ollama, or any OpenAI-compatible API:

```bash
export PAGEHAUL_LLM_KEY="sk-..."
export PAGEHAUL_LLM_URL="https://api.openai.com/v1/chat/completions"  # or your Ollama endpoint
```

### Four-Tier Auto-Escalation

Firecrawl always launches a full browser. pagehaul tries the lightest tier first and escalates only when needed — saving 80%+ of resources on static content:

| Tier       | How it works                              | RAM usage   |
| ---------- | ----------------------------------------- | ----------- |
| ultralight | Native HTTP with TLS fingerprint rotation | ~0 MB extra |
| light      | Native HTTP with cookie jar               | ~0 MB extra |
| balanced   | Chromium headless-shell + stealth scripts | ~200 MB     |
| heavy      | Chromium full features                    | ~300 MB     |

```bash
pagehaul scrape https://example.com --tier=auto  # Tries ultralight first, escalates as needed
```

### Built-in MCP Server

Firecrawl's MCP requires installing `firecrawl-mcp` separately. pagehaul's MCP server is built-in — works over stdio, zero config:

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "pagehaul",
      "args": ["serve"]
    }
  }
}
```

## Migration: Firecrawl → pagehaul

### Scraping

```javascript
// Firecrawl
import Firecrawl from "firecrawl";
const app = new Firecrawl({ apiKey: "fc-..." });
const result = await app.scrape("https://example.com", {
  formats: ["markdown"],
});

// pagehaul CLI
// pagehaul scrape https://example.com --format=markdown

// pagehaul HTTP
const result = await fetch(
  "http://localhost:7717/scrape?url=https://example.com&format=markdown",
);
```

### LLM Extraction

```javascript
// Firecrawl
const result = await app.scrape("https://example.com", {
  formats: [
    { type: "json", prompt: "Extract product info", schema: productSchema },
  ],
});

// pagehaul CLI
// pagehaul extract https://example.com --extract='data=body|json:{"type":"object",...}' --llm-extract

// pagehaul HTTP
const result = await fetch(
  "http://localhost:7717/extract?url=https://example.com&extract=data=body|json:...",
);
```

### Crawl

```javascript
// Firecrawl
const result = await app.crawl("https://example.com", { limit: 10 });

// pagehaul CLI
// pagehaul crawl https://example.com --crawl-max-pages=10

// pagehaul HTTP
const result = await fetch(
  "http://localhost:7717/crawl?url=https://example.com&maxPages=10",
);
```

## Who Should Choose Which

**Choose Firecrawl if:**

- You want zero-ops managed hosting with no infrastructure setup
- You need geo-targeted proxies or datacenter/residential proxy pools
- You're building a prototype and don't need data sovereignty
- You need page actions (click, fill forms, navigate) as part of scraping

**Choose pagehaul if:**

- Your data must stay on-premise (GDPR, HIPAA, SOC2, internal tools)
- You're running on a $5 VPS, laptop, or Android/Termux — Firecrawl needs 4GB+ RAM
- You need SSRF protection for scraping untrusted URLs
- You want MCP server for AI agents without a SaaS dependency
- You want per-field extraction (CSS selectors + LLM in the same call)
- You want citation-format output (`text⟨n⟩`) optimized for LLM context windows

**Both are good for:**

- LLM-powered extraction (schema and prompt-based)
- Anti-bot bypass (stealth mode, TLS fingerprint rotation)
- Structured data extraction from HTML

## Comparison

| Feature                    | pagehaul                  | Firecrawl                |
| -------------------------- | ------------------------- | ------------------------ |
| **License**                | MIT                       | AGPL-3.0                 |
| **Self-hosted**            | ✅ Always                 | ✅ Open-source available |
| **SSRF protection**        | ✅ Built-in               | ❌ Undocumented          |
| **RAM usage**              | 70-120MB idle             | 300MB+ idle              |
| **Dependencies**           | 8                         | 76 (server) / 4 (JS SDK) |
| **MCP server**             | ✅ Built-in (stdio)       | ✅ Separate install      |
| **LLM extraction**         | ✅ CLI + HTTP + MCP       | ✅ API                   |
| **4-tier auto-escalation** | ✅ ultralight→heavy       | ❌ Browser-only          |
| **Citation format**        | ✅ Token-efficient        | ❌                       |
| **Proxy rotation**         | ✅ Round-robin + adaptive | ✅ Geo-targeted          |
| **$5 VPS capable**         | ✅ Yes                    | ❌ Too heavy             |

## Related

- [pagehaul vs Crawl4AI: Node.js vs Python](./crawl4ai-alternative.md)
- [pagehaul Comparison Table](../../README.md#how-does-pagehaul-compare--self-hosted-firecrawl--crawl4ai-alternative)
