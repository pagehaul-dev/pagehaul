# pagehaul vs Crawl4AI

Honest head-to-head. Numbers are from the [README benchmark](../README.md#how-pagehaul-compares) (9-page local fixture corpus, 5 runs/page, median, measured 2026-11-23 on WSL2 3-core / 6-thread / 3GB). Reproduced with `bash benchmark/run-audit.sh`.

## The short version

Crawl4AI is a Python, always-browser crawler (Docker-recommended, 4-8GB RAM). pagehaul is a Node, MIT-licensed CLI/MCP server with 4-tier auto-escalation — HTTP first, browser only when the quality gate fails. Crawl4AI returns richer DOM on every page because it always runs the browser; pagehaul avoids that cost on the easy pages.

## Benchmark (verbatim from README)

| Tool | Mode | Median wall time | Peak RSS (tree) | JS rendering | MCP |
|------|------|-----------------|-----------------|--------------|-----|
| pagehaul (balanced) | browser | 1,728ms | 586MB | ✅ headless Chromium | ✅ 6 tools |
| Crawl4AI | browser | 3,147ms | 1.1GB | ✅ always browser | ❌ |

`tree_peak_kb` is the peak RSS of the full process tree including browser subprocesses — the fairest memory comparison across Node/Python/Rust runtimes.

## Where Crawl4AI wins

- **Richer raw content on JS pages** (2,080 chars vs 360 on the SPA fixture, body length) — it runs browser extraction on every page, which costs RAM but returns more of the DOM.
- **Python ecosystem** — if your pipeline is already Python (Scrapy, BeautifulSoup, pandas), Crawl4AI fits without a runtime boundary.

## Where pagehaul wins

- **1.9× less peak RAM, browser-to-browser** (586MB vs 1.1GB).
- **~1.8× faster on the browser tier** (1,728ms vs 3,147ms).
- **Auto-escalation:** pagehaul's HTTP tiers handle static pages at 94MB / 556ms — Crawl4AI pays browser cost on every page. If most of your pages don't need a browser, pagehaul is dramatically cheaper.
- **Crawl controls built in:** best-first frontier scoring, `--crawl-depth` / `--crawl-max-pages` caps, same-domain scoping, and checkpoint/resume (re-run with `--checkpoint` to resume) — plus streaming JSONL (CLI) / NDJSON (HTTP) output, all in the same one command.
- **MCP server:** 6 tools for AI agents. Crawl4AI has no MCP surface.
- **SSRF protection on by default**, MIT license, 8 runtime deps, no Docker required.
- **Runs on a $5 VPS** (2.7GB budget). Crawl4AI recommends 4-8GB.

## Choose the right tool

| Your situation | Pick |
|----------------|------|
| Want richest DOM on every page, Python pipeline | Crawl4AI |
| Most pages are static, want low RAM | pagehaul |
| AI agent needs an MCP server | pagehaul |
| Tight RAM budget ($5 VPS, Termux) | pagehaul |
| Need SSRF protection on by default | pagehaul |

## See also

- [pagehaul README — How it compares](../README.md#how-pagehaul-compares)
- [pagehaul vs Firecrawl](pagehaul-vs-firecrawl.md)
- [MCP Agent Guide](../MCP-AGENT.md)