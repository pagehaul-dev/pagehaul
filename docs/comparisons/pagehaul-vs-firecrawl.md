# pagehaul vs Firecrawl

Honest head-to-head. Numbers are from the [README benchmark](../README.md#how-pagehaul-compares) (9-page local fixture corpus, 5 runs/page, median, measured 2026-11-24 on WSL2 3-core / 6-thread / 3GB). Reproduced with `bash benchmark/run-audit.sh`.

## The short version

Firecrawl is a hosted crawling API (cloud, AGPL) with a self-hosted "Firecrawl Local" option. pagehaul is a local, MIT-licensed CLI/MCP server with 4-tier auto-escalation and default-on SSRF protection. They overlap on "get content from a URL" and diverge on everything else.

## Benchmark (verbatim from README)

| Tool | Mode | Median wall time | Peak RSS (tree) | JS rendering | MCP |
|------|------|-----------------|-----------------|--------------|-----|
| pagehaul (ultralight) | HTTP | 556ms | 94MB | escalates to browser only when the quality gate fails | ✅ 6 tools |
| Firecrawl Local | HTTP | 107ms | 75MB | ❌ returns empty shell on JS pages | ❌ |
| pagehaul (balanced) | browser | 1,728ms | 586MB | ✅ headless Chromium | ✅ 6 tools |

`tree_peak_kb` is the peak RSS of the full process tree including browser subprocesses — the fairest memory comparison across Node/Python/Rust runtimes.

## Where Firecrawl wins

- **~5× faster on static HTTP pages** (107ms vs 556ms) — it stays in HTTP mode and skips Readability extraction.
- **Slightly less RAM at the HTTP tier** (75MB vs 94MB).
- **Hosted option** — if you want a billing relationship and someone else paging at 3am, Firecrawl Cloud is that. pagehaul is the opposite trade: you run it, the data stays on your machine, and there is no account.

## Where pagehaul wins

- **JavaScript-heavy pages:** pagehaul escalates to browser tier and renders content. Firecrawl returns a 31-byte empty shell on the same page (`/spa-heavy`: pagehaul 45,630 bytes rendered, Firecrawl 31 bytes).
- **MCP server:** pagehaul has a built-in MCP server (6 tools for AI agents). Firecrawl has no MCP surface.
- **SSRF protection on by default:** pagehaul validates every URL through `src/lib/ssrf.mjs` (DNS + CIDR + per-hop redirect validation, OWASP May 2025). Firecrawl Local's SSRF posture depends on your deployment.
- **4-tier auto-escalation:** start at HTTP, escalate only when the quality gate fails — you avoid paying browser costs on the easy pages. Firecrawl Local is HTTP-only (empty shell on JS) or you run the cloud browser tier.
- **MIT license, 8 runtime deps, no Docker required** (Docker optional). Firecrawl is AGPL (cloud) / self-hosted with Docker.

## Choose the right tool

| Your situation | Pick |
|----------------|------|
| Static HTTP pages, want fastest + smallest | Firecrawl Local |
| JS-heavy pages, want auto-escalation | pagehaul |
| AI agent needs an MCP server | pagehaul |
| Want a hosted API with a bill | Firecrawl Cloud |
| Want local data, no account, MIT | pagehaul |
| Need SSRF protection on by default | pagehaul |

## See also

- [pagehaul README — How it compares](../README.md#how-pagehaul-compares)
- [pagehaul vs Crawl4AI](pagehaul-vs-crawl4ai.md)
- [MCP Agent Guide](../MCP-AGENT.md)