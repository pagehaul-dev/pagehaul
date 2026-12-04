# pagehaul Benchmark Report

> **TL;DR:** pagehaul starts at plain HTTP (~94MB, 556ms median) and escalates to a headless browser only when the extracted content fails a quality gate. On JavaScript-heavy pages it renders content where HTTP-only tools return empty shells; browser-to-browser it peaks at 586MB vs Crawl4AI's 1.1GB. It ships an MCP server (6 tools), default-on SSRF protection, and whole-site crawl in the same one command.

**Date:** 2026-12-04 (2026-11-23 measurement run)
**Node.js:** v25.0.0
**Machine:** WSL2, 3-core/6-thread, 3 GB available
**Environment:** all four tiers in scope, browser included
**Methodology:** `benchmark/harness.mjs`, child-process isolation, 5 runs per page, median reported

---

## 1. Head-to-head: pagehaul vs the alternatives

Same machine, same 9-page local fixture corpus (static, article, SPA, docs, JS-challenge, WAF block,
heavy SPA, redirect chain, 2MB page), 5 runs per page (3 for `auto`/`crawl`), median reported.
`tree_peak_kb` is the peak RSS of the full process tree including browser subprocesses — the fairest
memory comparison across Node/Python/Rust runtimes. `*` Firecrawl's RSS is measurable only on the
challenge/WAF pages; `ru_maxrss` returns 0 on WSL2 for the rest (see §4).

| Tool | Mode | Median wall time | Peak RSS (tree) | JS rendering | MCP |
|------|------|-----------------|-----------------|--------------|-----|
| pagehaul (ultralight) | HTTP | 556ms | 94MB | escalates to browser only when the quality gate fails | ✅ 6 tools |
| Firecrawl Local | HTTP | 107ms | 75MB* | ❌ returns empty shell on JS pages | ❌ |
| Scrapy | HTTP | 950ms | 87MB | ❌ HTTP only | ❌ |
| Crawlee | HTTP | 2,585ms | 188MB | ❌ HTTP only | ❌ |
| pagehaul (balanced) | browser | 1,728ms | 586MB | ✅ headless Chromium | ✅ 6 tools |
| Crawl4AI | browser | 3,147ms | 1.1GB | ✅ always browser | ❌ |

Each row is one mode, compared like-for-like: pagehaul's HTTP tier beside the HTTP-only tools, its
browser tier beside the always-browser tool. The pooled all-tier median is not a number any single
invocation produces — it blends fast HTTP runs with slower browser/auto runs — so it is not a
headline here. Per-tier medians are in the appendix; `auto` mode (escalate on quality-gate failure)
is reported separately, never pooled into a tier row.

**Where pagehaul wins:** On JavaScript-heavy pages, pagehaul escalates to browser tier and renders
content — Firecrawl returns a 31-byte empty shell on the same page (`/spa-heavy`: pagehaul 45,630
bytes rendered, Firecrawl 31 bytes). Browser-to-browser, pagehaul-balanced peaks at 586MB vs
Crawl4AI's 1.1GB (**1.9× less**); pagehaul's own browser tier costs 6× its HTTP default (586MB vs 94MB). Against Crawl4AI the
browser-to-browser gap is 1.9× (586MB vs 1.1GB).
pagehaul ships an MCP server (6 tools for AI agents), default-on SSRF protection, and 4-tier
auto-escalation — start at HTTP, escalate only when the quality gate fails.

**Whole-site crawls without a cloud bill:** Crawl4AI and Scrapy crawl too, but pagehaul adds
best-first frontier scoring, depth and page caps, same-domain scoping, and checkpoint/resume in the
same one command — no queue, no per-page bill.

**Where competitors win:** Firecrawl is ~5× faster on static HTTP pages (107ms vs 556ms) — it stays
in HTTP mode and skips Readability extraction. Scrapy uses slightly less RAM than the ultralight
tier (87MB vs 94MB) — no browser-tier capability to pay for. Crawl4AI captures more raw content
on JS pages (2,080 chars vs 360 on the SPA fixture, body length) — it runs browser extraction on
every page, which costs RAM but returns richer DOM. The right tool depends on whether your pages need a browser.

---

## 2. Per-tier appendix — pagehaul medians by tier

| Tier | Mode | n | Median wall | Peak RSS | Body chars |
|------|------|---|-------------|----------|------------|
| `ultralight` | HTTP | 45 | 556ms | 94MB | 331 |
| `light` | HTTP | 45 | 518ms | 92MB | 331 |
| `balanced` | browser | 40 | 1,728ms | 586MB | 494 |
| `heavy` | browser | 40 | 2,173ms | 598MB | 494 |
| `auto` | mixed | 27 | 2,084ms | 586MB | 360 |

`auto` is shown for completeness, not as a comparator — its tier mix depends on which pages tripped
the quality gate, so its composition drifts between corpora. The pooled all-tier median is omitted
because it is not reproducible by any single invocation.

---

## 3. Token savings

**65–82% fewer tokens than raw HTML, median 73%** (citation + Readability formatting, 5-page
corpus). "Tokens" means characters ÷ 4 — an approximation, not a tokenizer count. The corpus is
recorded in `benchmark/corpus/README.md` (1.61M chars raw HTML), and
`src/tests/shipped-docs-parity.test.mjs` fails the suite if the number drifts from the corpus
file — a number a test defends, not a number a marketing page repeats.

---

## 4. Methodology + limitations

- 5 runs per page (3 for `auto`/`crawl`), median reported; `tree_peak_kb` = peak RSS of the full process tree.
- `ru_maxrss` returns 0 on WSL2 in 28 of 45 Firecrawl runs — its RSS is measurable only on the
  challenge/WAF pages, so the 75MB table figure is those pages, not a whole-corpus median.
- WSL2 RSS numbers include Chromium subprocesses for browser tiers; native Linux and macOS
  will differ.
- Live-network latency varies by target, geography, and connection — the fixture corpus exists
  to make runs reproducible, but absolute wall times are machine-specific.
- RAM = peak tree RSS, not idle. Idle is ~57MB cold import (HTTP tiers).

## 5. What changed since the 2026-08-27 edition

- Comparator set rebuilt around the current alternatives: Firecrawl Local, Crawl4AI, Crawlee,
  Scrapy. The previous scrapling (Python) head-to-head is removed — its figures were a
  live-network artifact and its `.text` accessor undercounted output by 30–180×.
- Browser tiers are now in scope (the previous edition was HTTP-only).
- Invalidated claims dropped: "2.1× slower single-URL", "3× faster bulk", the old RAM/latency
  ranges for balanced/heavy tiers, and the previous methodology string.
- Every retained number comes from the 2026-11-23 measurement run (author's local raw data, not
  committed); reproduce with `bash benchmark/run-audit.sh`.

Reproduction: `bash benchmark/run-audit.sh` · raw data: `benchmark/.fresh-audit/2026-11-23/raw/`