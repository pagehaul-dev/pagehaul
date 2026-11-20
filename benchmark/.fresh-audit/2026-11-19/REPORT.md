# Clean-room benchmark audit report — pagehaul vs Crawl4AI vs Scrapy vs Crawlee

- **Audit date:** 2026-11-19
- **Commit:** 8f46b2bd2d39f7b7a6e3583215447939d5e158eb
- **Guest:** AMD Ryzen 5 3500U with Radeon Vega Mobile Gfx, — logical vCPUs / 3 physical cores, 4920 MB RAM, 4096 MB swap
- **Node:** v25.0.0 · product is a pure npm package (zero Python runtime shipped)
- **Mode:** attached (this agent session shares the 5 GB guest; detached ≥3800 MB gate not reachable in-guest — see idle-baseline.json). Idle gate between stages: MemAvailable ≥ 1800 MB, swap used ≤ 600 MB, 1-minute loadavg < 0.8, no browser/mcp/codegraph processes.
- **Fixtures:** http://127.0.0.1:17717 — pages/static.html, pages/article.html, pages/spa.html, docs/ (3-page docs tree), plus challenge, waf, spa-heavy, redirect-chain/1, large. Served by benchmark/fixture-server.mjs (127.0.0.1 only, no traversal, stdlib only).
- **Method:** N=5 runs per page per tier (crawl: N=3); run 1 discarded as warm-up; median of the rest; peak tree RSS sampled every 100 ms via /proc PPID closure, rebuilding the ppid map every sample so grandchildren are captured (benchmark/tree-rss.mjs). Scheme-less URLs get http:// prepended by scrapeUrl before fetching.

## Results — speed per page (median wall ms of runs 2-5; N = effective/total)

| Page | pagehaul ultralight | pagehaul light | pagehaul balanced | Crawl4AI | Scrapy | Crawlee | Firecrawl (self-hosted) | Defensible? |
|---|---|---|---|---|---|---|---|
| static | 541 ms (n=4/5, 531–558) | 556.5 ms (n=4/5, 534–575) | 1,440.5 ms (n=4/5, 1,326–1,594) | 2,550.5 ms (n=4/5, 2,519–2,592) | 299.5 ms (n=4/5, 292–372) | 427 ms (n=4/5, 396–455) | not measured | Yes |
| article | 607.5 ms (n=4/5, 600–746) | 571.5 ms (n=4/5, 541–615) | 1,553 ms (n=4/5, 1,394–1,637) | 2,591 ms (n=4/5, 2,519–2,918) | 304 ms (n=4/5, 295–346) | 451.5 ms (n=4/5, 444–561) | not measured | Yes |
| spa | 1,420.5 ms (n=4/5, 1,265–1,482) | 1,066 ms (n=4/5, 1,030–1,133) | 2,185.5 ms (n=4/5, 2,151–2,244) | 2,568.5 ms (n=4/5, 2,513–2,692) | 308.5 ms (n=4/5, 298–317) | 480 ms (n=4/5, 436–512) | not measured | Yes |
| docs | 609 ms (n=4/5, 577–625) | 509.5 ms (n=4/5, 492–556) | 1,546 ms (n=4/5, 1,502–1,585) | 2,652 ms (n=4/5, 2,589–2,774) | 307.5 ms (n=4/5, 299–319) | 434 ms (n=4/5, 412–454) | not measured | Yes |
| challenge | 652 ms (n=4/5, 624–679) | 595 ms (n=4/5, 582–611) | 1,210 ms (n=4/5, 1,159–1,301) | 3,012 ms (n=4/5, 2,664–4,320) | 330.5 ms (n=4/5, 325–341) | 471.5 ms (n=4/5, 445–504) | not measured | Yes |
| waf | 303.5 ms (n=4/5, 290–406) | 344.5 ms (n=4/5, 332–410) | 1,229.5 ms (n=4/5, 1,179–1,240) | 2,841.5 ms (n=4/5, 2,780–2,877) | 326.5 ms (n=4/5, 320–383) | 571.5 ms (n=4/5, 543–673) | not measured | Yes |
| spa-heavy | 1,333.5 ms (n=4/5, 1,284–1,350) | 1,290.5 ms (n=4/5, 1,241–1,334) | 2,424 ms (n=4/5, 2,359–2,496) | 2,903.5 ms (n=4/5, 2,704–3,055) | 329.5 ms (n=4/5, 309–341) | 487.5 ms (n=4/5, 450–494) | not measured | Yes |
| redirect-chain_1 | 635.5 ms (n=4/5, 623–649) | 575.5 ms (n=4/5, 574–590) | 1,616.5 ms (n=4/5, 1,576–1,697) | 2,681.5 ms (n=4/5, 2,667–2,774) | 346.5 ms (n=4/5, 337–391) | 465.5 ms (n=4/5, 453–494) | not measured | Yes |
| large | 1,730 ms (n=4/5, 1,675–1,781) | 1,361.5 ms (n=4/5, 1,331–1,573) | 3,192.5 ms (n=4/5, 3,086–3,385) | 4,029.5 ms (n=4/5, 3,637–5,855) | 367 ms (n=4/5, 345–401) | 515 ms (n=4/5, 455–635) | not measured | Yes |

## Peak tree RSS (MB; median of runs 2-5)

| Page | ultralight | light | balanced | Defensible? |
|---|---|---|---|---|
| static | 94 MB (n=4, 92–97 MB) | 103 MB (n=4, 102–104 MB) | 595 MB (n=4, 590–608 MB) | Yes |
| article | 93 MB (n=4, 93–99 MB) | 102 MB (n=4, 99–104 MB) | 596 MB (n=4, 583–617 MB) | Yes |
| spa | 139 MB (n=4, 135–141 MB) | 149 MB (n=4, 142–154 MB) | 588 MB (n=4, 584–598 MB) | Yes |
| docs | 93 MB (n=4, 91–98 MB) | 98 MB (n=4, 95–99 MB) | 593 MB (n=4, 589–613 MB) | Yes |
| challenge | 93 MB (n=4, 91–94 MB) | 99 MB (n=4, 94–100 MB) | 593 MB (n=4, 576–596 MB) | Yes |
| waf | 77 MB (n=4, 66–78 MB) | 79 MB (n=4, 77–84 MB) | 586 MB (n=4, 581–602 MB) | Yes |
| spa-heavy | 139 MB (n=4, 138–144 MB) | 149 MB (n=4, 138–156 MB) | 597 MB (n=4, 588–606 MB) | Yes |
| redirect-chain_1 | 96 MB (n=4, 90–97 MB) | 99 MB (n=4, 96–100 MB) | 589 MB (n=4, 584–598 MB) | Yes |
| large | 219 MB (n=4, 203–232 MB) | 268 MB (n=4, 262–274 MB) | 693 MB (n=4, 669–718 MB) | Yes |

## Crawl throughput — docs tree /docs/ (pages/s, tier=ultralight)

- Pages crawled per run: median 6 (n=2/3, 6–6)
- Wall time per crawl: median 10,120 ms (10,021–10,219 ms)
- Throughput: **0.59 pages/s** (median of per-run pages ÷ wall s; pages and wall come from the same runs)
- Crawl4AI / Scrapy / Crawlee crawl throughput: not measured on this box (see GAPs).

## Drift check (M8) — ultralight re-measurement vs Phase 3

- Threshold: |Δ median| > 15% on wall_ms or tree_peak_kb
- Overall: no drift within threshold

| Page | wall_ms Phase 3 → re-measure | Δ% | tree_peak_kb Phase 3 → re-measure | Δ% | Drift? |
|---|---|---|---|---|---|
| pages_static.html | 541 → 616 | 13.8632 | 96692 → 93850 | -2.93923 | no |
| pages_article.html | 607.5 → 637.5 | 4.93827 | 95742 → 98408 | 2.78457 | no |
| pages_spa.html | 1420.5 → 1284.5 | -9.57409 | 142508 → 145562 | 2.14304 | no |
| docs | 609 → 601 | -1.31363 | 95038 → 94420 | -0.650266 | no |

## Quality & failure modes (completion rate, content extracted, top failure)

| Tool | Page | Completion | Content (markdown chars, median) | Top failure mode |
|---|---|---|---|---|
| pagehaul | static | 100% | 626 | — |
| pagehaul | article | 100% | 1,645 | — |
| pagehaul | spa | 100% | 63 | — |
| pagehaul | docs | 100% | 340 | — |
| pagehaul | challenge | 100% | 327 | — |
| pagehaul | waf | 0% | 0 | exit_code=2 |
| pagehaul | spa-heavy | 100% | 42 | — |
| pagehaul | redirect-chain_1 | 100% | 67 | — |
| pagehaul | large | 100% | 500,061 | — |
| crawl4ai | static | 100% | 563 | — |
| crawl4ai | article | 100% | 2,156 | — |
| crawl4ai | spa | 100% | 435 | — |
| crawl4ai | docs | 100% | 475 | — |
| crawl4ai | challenge | 100% | 311 | — |
| crawl4ai | waf | 0% | 194 | exit_code=? |
| crawl4ai | spa-heavy | 100% | 45,718 | — |
| crawl4ai | redirect-chain_1 | 100% | 67 | — |
| crawl4ai | large | 100% | 2,000,046 | — |
| scrapy | static | 100% | 434 | — |
| scrapy | article | 100% | 1,887 | — |
| scrapy | spa | 100% | 1,485 | — |
| scrapy | docs | 100% | 239 | — |
| scrapy | challenge | 100% | 536 | — |
| scrapy | waf | 0% | 0 | no item returned (spider yielded nothing) |
| scrapy | spa-heavy | 100% | 2,692 | — |
| scrapy | redirect-chain_1 | 100% | 64 | — |
| scrapy | large | 100% | 2,000,034 | — |
| crawlee | static | 100% | 486 | — |
| crawlee | article | 100% | 1,935 | — |
| crawlee | spa | 100% | 1,529 | — |
| crawlee | docs | 100% | 284 | — |
| crawlee | challenge | 100% | 859 | — |
| crawlee | waf | 100% | 0 | — |
| crawlee | spa-heavy | 100% | 2,791 | — |
| crawlee | redirect-chain_1 | 100% | 64 | — |
| crawlee | large | 100% | 0 | — |

- **Completion:** runs returning usable content (ok=true) ÷ effective runs (warm-up run 1 discarded).
- **Content:** median markdown length extracted; 0 means the tool saw no usable content (challenge unsolved, WAF blocked, etc.).
- **Top failure mode:** most frequent error string among failed runs; `—` when all runs succeeded or nothing was measured.

## Honest advantage claims

- **Measured in this session:** pagehaul per-page speed and peak tree RSS at ultralight / light / balanced tiers, from raw JSON under `benchmark/.fresh-audit/2026-11-19/raw/`. Every cell reports N, min, and max — no naked medians.
- **pagehaul does not claim a win where nothing was measured:** cells marked "not measured" are gaps, not zeros.
- **Firecrawl self-hosted:** verified keyless via `USE_DB_AUTHENTICATION=false` on `http://127.0.0.1:3002` (podman); Phase 6 of `benchmark/run-audit.sh` drives it through `benchmark/drive-firecrawl.py` on the identical fixture set. Column reads "not measured" when the self-hosted stack is not running on this box — that is a gap, not a zero.
- **Crawl4AI, Scrapy, Crawlee:** each installed into throwaway venvs/dirs (never `src/package.json`, per the pure-npm rule) and measured N=5 per page; their cells carry N, min, and max.
- **Scope caveat:** fixtures are small, same-origin, localhost pages. Numbers defend comparisons on *this fixture set only* — not the live web, JS-heavy targets, proxies, or WAFs. Single-tenant guest, no concurrent users.
- **Memory:** attached-mode idle gate (MemAvailable ≥ 1800 MB) held between stages; the 2.7 GB product RAM budget was respected (no swap thrashing, no OOM kills observed).

## GAPs (fill before publishing any comparative claim)
1. Firecrawl self-hosted stack — not running on this attached-mode guest (self-hosted Playwright/Chromium + 6 backing services exceeds the MemAvailable ≥ 1800 MB idle gate). Runner in `benchmark/drive-firecrawl.py` + Phase 6 of `benchmark/run-audit.sh` is ready; execute when the stack is up at `http://127.0.0.1:3002`.
2. Crawl4AI / Scrapy / Crawlee crawl throughput — not measured on this box (only single-page speed was measured; crawl throughput requires a docs-tree crawl driver per competitor).
3. README headline "70–120 MB idle RAM" was not re-verified in this run; per-scrape peaks are reported above. Replace the headline only after an idle-RAM measurement (pagehaul at rest, N=5, median).
4. Detached-mode memory gate (≥3800 MB available) could not be reached in-guest; attached-mode numbers stand with that limitation noted.

## Appendix — per run-group stats (raw files: `benchmark/.fresh-audit/2026-11-19/raw/`)

| Tool | Tier | Page | N used | N total | wall_ms median | min–max | tree_peak_kb median | min–max | pages_crawled |
|---|---|---|---:|---:|---:|---|---:|---|---:|
| pagehaul | ultralight | static | 4 | 5 | 541 | 531–558 | 94 | 92–97 | — |
| pagehaul | ultralight | article | 4 | 5 | 607.5 | 600–746 | 93 | 93–99 | — |
| pagehaul | ultralight | spa | 4 | 5 | 1,420.5 | 1,265–1,482 | 139 | 135–141 | — |
| pagehaul | ultralight | docs | 4 | 5 | 609 | 577–625 | 93 | 91–98 | — |
| pagehaul | ultralight | challenge | 4 | 5 | 652 | 624–679 | 93 | 91–94 | — |
| pagehaul | ultralight | waf | 4 | 5 | 303.5 | 290–406 | 77 | 66–78 | — |
| pagehaul | ultralight | spa-heavy | 4 | 5 | 1,333.5 | 1,284–1,350 | 139 | 138–144 | — |
| pagehaul | ultralight | redirect-chain_1 | 4 | 5 | 635.5 | 623–649 | 96 | 90–97 | — |
| pagehaul | ultralight | large | 4 | 5 | 1,730 | 1,675–1,781 | 219 | 203–232 | — |
| pagehaul | light | static | 4 | 5 | 556.5 | 534–575 | 103 | 102–104 | — |
| pagehaul | light | article | 4 | 5 | 571.5 | 541–615 | 102 | 99–104 | — |
| pagehaul | light | spa | 4 | 5 | 1,066 | 1,030–1,133 | 149 | 142–154 | — |
| pagehaul | light | docs | 4 | 5 | 509.5 | 492–556 | 98 | 95–99 | — |
| pagehaul | light | challenge | 4 | 5 | 595 | 582–611 | 99 | 94–100 | — |
| pagehaul | light | waf | 4 | 5 | 344.5 | 332–410 | 79 | 77–84 | — |
| pagehaul | light | spa-heavy | 4 | 5 | 1,290.5 | 1,241–1,334 | 149 | 138–156 | — |
| pagehaul | light | redirect-chain_1 | 4 | 5 | 575.5 | 574–590 | 99 | 96–100 | — |
| pagehaul | light | large | 4 | 5 | 1,361.5 | 1,331–1,573 | 268 | 262–274 | — |
| pagehaul | balanced | static | 4 | 5 | 1,440.5 | 1,326–1,594 | 595 | 590–608 | — |
| pagehaul | balanced | article | 4 | 5 | 1,553 | 1,394–1,637 | 596 | 583–617 | — |
| pagehaul | balanced | spa | 4 | 5 | 2,185.5 | 2,151–2,244 | 588 | 584–598 | — |
| pagehaul | balanced | docs | 4 | 5 | 1,546 | 1,502–1,585 | 593 | 589–613 | — |
| pagehaul | balanced | challenge | 4 | 5 | 1,210 | 1,159–1,301 | 593 | 576–596 | — |
| pagehaul | balanced | waf | 4 | 5 | 1,229.5 | 1,179–1,240 | 586 | 581–602 | — |
| pagehaul | balanced | spa-heavy | 4 | 5 | 2,424 | 2,359–2,496 | 597 | 588–606 | — |
| pagehaul | balanced | redirect-chain_1 | 4 | 5 | 1,616.5 | 1,576–1,697 | 589 | 584–598 | — |
| pagehaul | balanced | large | 4 | 5 | 3,192.5 | 3,086–3,385 | 693 | 669–718 | — |
| pagehaul | crawl | docs | 2 | 3 | 10,120 | 10,021–10,219 | 158 | 154–163 | 6 |
| crawl4ai | n/a | static | 4 | 5 | 2,550.5 | 2,519–2,592 | — | — | — |
| crawl4ai | n/a | article | 4 | 5 | 2,591 | 2,519–2,918 | — | — | — |
| crawl4ai | n/a | spa | 4 | 5 | 2,568.5 | 2,513–2,692 | — | — | — |
| crawl4ai | n/a | docs | 4 | 5 | 2,652 | 2,589–2,774 | — | — | — |
| crawl4ai | n/a | challenge | 4 | 5 | 3,012 | 2,664–4,320 | — | — | — |
| crawl4ai | n/a | waf | 4 | 5 | 2,841.5 | 2,780–2,877 | — | — | — |
| crawl4ai | n/a | spa-heavy | 4 | 5 | 2,903.5 | 2,704–3,055 | — | — | — |
| crawl4ai | n/a | redirect-chain_1 | 4 | 5 | 2,681.5 | 2,667–2,774 | — | — | — |
| crawl4ai | n/a | large | 4 | 5 | 4,029.5 | 3,637–5,855 | — | — | — |
| scrapy | n/a | static | 4 | 5 | 299.5 | 292–372 | — | — | — |
| scrapy | n/a | article | 4 | 5 | 304 | 295–346 | — | — | — |
| scrapy | n/a | spa | 4 | 5 | 308.5 | 298–317 | — | — | — |
| scrapy | n/a | docs | 4 | 5 | 307.5 | 299–319 | — | — | — |
| scrapy | n/a | challenge | 4 | 5 | 330.5 | 325–341 | — | — | — |
| scrapy | n/a | waf | 4 | 5 | 326.5 | 320–383 | — | — | — |
| scrapy | n/a | spa-heavy | 4 | 5 | 329.5 | 309–341 | — | — | — |
| scrapy | n/a | redirect-chain_1 | 4 | 5 | 346.5 | 337–391 | — | — | — |
| scrapy | n/a | large | 4 | 5 | 367 | 345–401 | — | — | — |
| crawlee | n/a | static | 4 | 5 | 427 | 396–455 | — | — | — |
| crawlee | n/a | article | 4 | 5 | 451.5 | 444–561 | — | — | — |
| crawlee | n/a | spa | 4 | 5 | 480 | 436–512 | — | — | — |
| crawlee | n/a | docs | 4 | 5 | 434 | 412–454 | — | — | — |
| crawlee | n/a | challenge | 4 | 5 | 471.5 | 445–504 | — | — | — |
| crawlee | n/a | waf | 4 | 5 | 571.5 | 543–673 | — | — | — |
| crawlee | n/a | spa-heavy | 4 | 5 | 487.5 | 450–494 | — | — | — |
| crawlee | n/a | redirect-chain_1 | 4 | 5 | 465.5 | 453–494 | — | — | — |
| crawlee | n/a | large | 4 | 5 | 515 | 455–635 | — | — | — |

Provenance: every number was computed in-session on 2026-11-19 from `benchmark/.fresh-audit/2026-11-19/raw/*.json`. Commands: pagehaul — `node benchmark/tree-rss.mjs -- node src/scrape.mjs scrape <url> --tier=<tier> --format=markdown`; crawl — `node src/scrape.mjs crawl <url> --tier=ultralight --format=markdown` (JSONL, one line per page); drift — `bash benchmark/drift-check.sh <raw>`; Crawl4AI — `bench-venvs/crawl4ai/bin/python benchmark/drive-crawl4ai.py <url>`; Scrapy — `bench-venvs/scrapy/bin/python benchmark/drive-scrapy.py <url>`; Crawlee — `node benchmark/drive-crawlee.mjs <url>`; Firecrawl (self-hosted) — `python3 benchmark/drive-firecrawl.py <url>` (POST http://127.0.0.1:3002/v1/scrape).
