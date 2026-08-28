# pagehaul vs the Competition

> Feature comparison of pagehaul against Firecrawl, Crawl4AI, fastCRW, and Competitor C.
> Last updated: August 2026. All data verified from primary sources.

## Quick Comparison

| Feature | pagehaul | Firecrawl | Crawl4AI | fastCRW | Competitor C |
|---------|----------|-----------|----------|---------|-----------|
| **License** | MIT | AGPL-3.0 | Apache-2.0 | AGPL-3.0 | BSD-3 |
| **Language** | Node.js | TypeScript/Python | Python | TypeScript | Python |
| **Runtime deps** | 8 | 76 | 34 | ~10 | ~20 |
| **MCP Server** | ✅ 4 tools (stdio) | ✅ 26 tools (SSE/HTTP) | ❌ | ✅ 8 tools (stdio) | ❌ |
| **SSRF Protection** | ✅ Full (DNS+IP+redirect) | ❌ | ❌ | ✅ Full | ❌ |
| **4-tier Escalation** | ✅ HTTP→browser, quality-gated | ❌ (per-request) | ❌ | ❌ | ❌ |
| **Idle RAM** | ~70-120MB | 200MB+ / cloud | 200MB+ | ~6MB | 200MB+ |
| **Runs on Phone** | ✅ Termux (2.7GB RAM) | ❌ | ❌ | ❌ | ❌ |
| **No API Keys** | ✅ | ❌ (cloud) | ✅ | ✅ | ✅ |
| **Install** | npm / git clone | Docker or cloud | pip install | npm install | pip install |

## Why pagehaul?

### Security-first

- Dedicated SSRF protection blocks localhost, private IPs, and cloud metadata endpoints (169.254.169.254)
- Content framing delimiters with random nonces prevent prompt injection in MCP results
- DOMPurify XSS sanitization on HTML output
- Zero-trust defaults: binds to 127.0.0.1, redacts credentials from all logs

### Runs anywhere

- $5 VPS, laptop, or Android/Termux (2.7GB RAM minimum)
- 8 npm dependencies, ~70-120MB idle RAM
- No Docker required (but Docker images available)

### Auto-tier escalation

- Starts with plain HTTP (fastest, cheapest)
- Escalates to headless Chromium only when a page's content fails a quality gate
- Most pages resolve at the HTTP tier — no browser needed

## Detailed Comparison

### Firecrawl

**What Firecrawl does well:** Polished cloud API with 26 MCP tools, built-in markdown cleaning, screenshot support, and managed infrastructure. Good for teams that want zero ops overhead and don't mind paying per-request.

**Where pagehaul wins:** No API keys, no cloud dependency, MIT license (vs AGPL), ~70-120MB RAM (vs 200MB+), runs on a phone, and has SSRF protection. pagehaul's 4-tier escalation means most pages use plain HTTP — no browser overhead.

**Where Firecrawl wins:** Larger MCP tool set, managed cloud infrastructure, better for teams that want zero self-hosting. SSE/HTTP transport for remote MCP (pagehaul is stdio-only).

**Who should choose which:** Firecrawl if you want managed infrastructure and don't mind AGPL + per-request pricing. pagehaul if you want self-hosted, MIT-licensed, zero-cost scraping with built-in MCP.

### Crawl4AI

**What Crawl4AI does well:** Python-native, good LLM integration, strong crawl features with depth control. Apache-2.0 license. Active Python community.

**Where pagehaul wins:** 8 runtime deps (vs 34), no Docker needed for MCP, ~70-120MB idle RAM (vs 200MB+), built-in SSRF protection, 4-tier auto-escalation. pagehaul installs in seconds; Crawl4AI requires pip + heavier dependency tree.

**Where Crawl4AI wins:** Python ecosystem (more ML/AI tooling), larger community, deeper crawl customization. No MCP server means tighter Python-only integration.

**Who should choose which:** Crawl4AI if you're Python-native and want deep crawl customization. pagehaul if you want a lightweight CLI+MCP that runs anywhere with minimal deps.

### fastCRW

**What fastCRW does well:** Similar philosophy to pagehaul — lightweight, MCP-native, Rust binary. SSRF protection. 6 MCP tools. Firecrawl SDK drop-in compatibility. 6MB idle RAM. 722★, 3-4 releases/week — fastest-growing competitor in this space.

**Where pagehaul wins:** 4-tier auto-escalation (fastCRW is 2-tier), MIT license (vs AGPL), built-in web crawler with BFS, structured extraction, session persistence, proxy rotation, content framing. pagehaul has more features for production scraping workloads and a permissive license for commercial embedding.

**Where fastCRW wins:** Rust binary (6MB idle vs ~70-120MB), broader install options (APT, Cargo, Homebrew), Firecrawl SDK compatibility (easier migration for Firecrawl users), 6 MCP tools vs 4. Faster single-URL scraping for basic use cases.

**Who should choose which:** fastCRW if you need the absolute smallest footprint, Firecrawl migration path, or Rust-native tooling — but accept AGPL constraints. pagehaul when you need crawling, extraction, sessions, tier escalation, MIT license, or content framing for prompt injection defense.

### Competitor C (Python)

**What Competitor C does well:** Python-native, TLS fingerprint impersonation via curl_cffi, raw HTTP speed. BSD license. No built-in SSRF protection means zero overhead for trusted-URL workloads.

**Where pagehaul wins:**
- **SSRF protection** — pagehaul blocks `file:///etc/passwd` and all internal/metadata URIs. Competitor C has no SSRF protection (verified: `file://` URIs succeed).
- **Built-in crawl** — pagehaul has BFS with priority scoring and depth control. Competitor C has no crawl — you write your own BFS.
- **Content extraction** — pagehaul runs Readability, ad-block filtering, and content pruning. Competitor C returns raw HTML/text with no extraction.
- **Output formats** — pagehaul offers Markdown, Citation, HTML, JSON, and text. Competitor C offers raw HTML, text, and dict.
- **Interface** — pagehaul has CLI, HTTP server, and MCP server. Competitor C is a library only — no CLI, no MCP, no HTTP server.
- **Auto-tier escalation** — pagehaul starts with HTTP and escalates to browser only when needed. Competitor C has one mode.

**Where Competitor C wins:**
- **Raw speed** — Competitor C's curl_cffi (C library) is ~2.4× faster on wall-clock time for simple HTTP fetches. The difference is feature overhead: SSRF validation, Readability, markdown conversion add processing time.
- **TLS impersonation** — curl_cffi can impersonate browser TLS fingerprints, useful for anti-detection. pagehaul uses standard Node.js TLS.
- **Python ecosystem** — natural fit for Python ML/AI pipelines.

**Who should choose which:** Competitor C if you need raw HTTP speed with TLS fingerprint impersonation and you're building your own extraction pipeline. pagehaul if you want a batteries-included CLI+MCP with security, content extraction, and crawl built in.

## Summary

| If you need... | Choose |
|----------------|--------|
| Self-hosted, MIT, zero-cost, MCP built-in | **pagehaul** |
| Managed cloud API, 26 MCP tools | **Firecrawl** |
| Python-native, deep crawl customization | **Crawl4AI** |
| Quick single-URL scraping, minimal setup | **fastCRW** |
| Python, anti-detection, browser automation | **Competitor C** |
