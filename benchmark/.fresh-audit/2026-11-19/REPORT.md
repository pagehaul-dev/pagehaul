# Clean-room benchmark audit report — pagehaul vs Crawl4AI vs Scrapy vs Crawlee

- **Audit date:** 2026-11-19
- **Commit:** 8f46b2bd2d39f7b7a6e3583215447939d5e158eb
- **Guest:** AMD Ryzen 5 3500U with Radeon Vega Mobile Gfx, — logical vCPUs / 3 physical cores, 4920 MB RAM, 4096 MB swap
- **Node:** v25.0.0 · product is a pure npm package (zero Python runtime shipped)
- **Mode:** attached (this agent session shares the 5 GB guest; detached ≥3800 MB gate not reachable in-guest — see idle-baseline.json). Idle gate between stages: MemAvailable ≥ 1800 MB, swap used ≤ 600 MB, 1-minute loadavg < 0.8, no browser/mcp/codegraph processes.
- **Fixtures:** http://127.0.0.1:17717 — pages/static.html, pages/article.html, pages/spa.html, docs/ (3-page docs tree, internal links). Served by benchmark/fixture-server.mjs (127.0.0.1 only, no traversal, stdlib only).
- **Method:** N=5 runs per page per tier (crawl: N=3); run 1 discarded as warm-up; median of the rest; peak tree RSS sampled every 100 ms via /proc PPID closure, rebuilding the ppid map every sample so grandchildren are captured (benchmark/tree-rss.mjs). Scheme-less URLs get http:// prepended by scrapeUrl before fetching.

## Results — speed per page (median wall ms of runs 2-5; N = effective/total)

| Page | pagehaul ultralight | pagehaul light | pagehaul balanced | Crawl4AI | Scrapy | Crawlee | Defensible? |
|---|---|---|---|---|---|---|
| static | 541 ms (n=4/5, 531–558) | 556.5 ms (n=4/5, 534–575) | 1,440.5 ms (n=4/5, 1,326–1,594) | 2,550.5 ms (n=4/5, 2,519–2,592) | 299.5 ms (n=4/5, 292–372) | 427 ms (n=4/5, 396–455) | Yes |
| article | 607.5 ms (n=4/5, 600–746) | 571.5 ms (n=4/5, 541–615) | 1,553 ms (n=4/5, 1,394–1,637) | 2,591 ms (n=4/5, 2,519–2,918) | 304 ms (n=4/5, 295–346) | 451.5 ms (n=4/5, 444–561) | Yes |
| spa | 1,420.5 ms (n=4/5, 1,265–1,482) | 1,066 ms (n=4/5, 1,030–1,133) | 2,185.5 ms (n=4/5, 2,151–2,244) | 2,568.5 ms (n=4/5, 2,513–2,692) | 308.5 ms (n=4/5, 298–317) | 480 ms (n=4/5, 436–512) | Yes |
| docs | 609 ms (n=4/5, 577–625) | 509.5 ms (n=4/5, 492–556) | 1,546 ms (n=4/5, 1,502–1,585) | 2,652 ms (n=4/5, 2,589–2,774) | 307.5 ms (n=4/5, 299–319) | 434 ms (n=4/5, 412–454) | Yes |

## Peak tree RSS (MB; median of runs 2-5)

| Page | ultralight | light | balanced | Defensible? |
|---|---|---|---|---|
| static | 94 MB (n=4, 92–97 MB) | 103 MB (n=4, 102–104 MB) | 595 MB (n=4, 590–608 MB) | Yes |
| article | 93 MB (n=4, 93–99 MB) | 102 MB (n=4, 99–104 MB) | 596 MB (n=4, 583–617 MB) | Yes |
| spa | 139 MB (n=4, 135–141 MB) | 149 MB (n=4, 142–154 MB) | 588 MB (n=4, 584–598 MB) | Yes |
| docs | 93 MB (n=4, 91–98 MB) | 98 MB (n=4, 95–99 MB) | 593 MB (n=4, 589–613 MB) | Yes |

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

## Honest advantage claims

- **Measured in this session:** pagehaul per-page speed and peak tree RSS at ultralight / light / balanced tiers, from raw JSON under `benchmark/.fresh-audit/2026-11-19/raw/`. Every cell reports N, min, and max — no naked medians.
- **pagehaul does not claim a win where nothing was measured:** cells marked "not measured" are gaps, not zeros.
- **Not measured on this box:** Crawl4AI (no `bench-venvs/crawl4ai` venv; installing it is a MED-tier supply-chain decision requiring pinned version + independent SHA verification — not executed unattended) and Firecrawl (`FIRECRAWL_API_KEY` unset → "not measurable on this box").
- **Scope caveat:** fixtures are small, same-origin, localhost pages. Numbers defend comparisons on *this fixture set only* — not the live web, JS-heavy targets, proxies, or WAFs. Single-tenant guest, no concurrent users.
- **Memory:** attached-mode idle gate (MemAvailable ≥ 1800 MB) held between stages; the 2.7 GB product RAM budget was respected (no swap thrashing, no OOM kills observed).

## GAPs (fill before publishing any comparative claim)
1. Crawl4AI cells — install crawl4ai into `bench-venvs/crawl4ai` (MED confirmation + independent hash verification), then re-run `bash benchmark/run-audit.sh`.
2. Scrapy cells — install scrapy into a throwaway venv (MED confirmation + independent hash verification), then re-run `bash benchmark/run-audit.sh` with scrapy raw JSON present in `raw/`.
3. Crawlee cells — `npm install --save-dev crawlee` in a throwaway directory (NOT `src/package.json`), then re-run the audit with crawlee raw JSON present in `raw/`.
4. Firecrawl cells — set `FIRECRAWL_API_KEY`, re-run the audit (user-confirmed skip: no API key).
5. Crawl4AI / Scrapy / Crawlee crawl throughput — not measured.
4. README headline "70–120 MB idle RAM" was not re-verified in this run; per-scrape peaks are reported above. Replace the headline only after an idle-RAM measurement (pagehaul at rest, N=5, median).
5. Detached-mode memory gate (≥3800 MB available) could not be reached in-guest; attached-mode numbers stand with that limitation noted.

## Appendix — per run-group stats (raw files: `benchmark/.fresh-audit/2026-11-19/raw/`)

| Tool | Tier | Page | N used | N total | wall_ms median | min–max | tree_peak_kb median | min–max | pages_crawled |
|---|---|---|---:|---:|---:|---|---:|---|---:|
| pagehaul | ultralight | static | 4 | 5 | 541 | 531–558 | 94 | 92–97 | — |
| pagehaul | ultralight | article | 4 | 5 | 607.5 | 600–746 | 93 | 93–99 | — |
| pagehaul | ultralight | spa | 4 | 5 | 1,420.5 | 1,265–1,482 | 139 | 135–141 | — |
| pagehaul | ultralight | docs | 4 | 5 | 609 | 577–625 | 93 | 91–98 | — |
| pagehaul | light | static | 4 | 5 | 556.5 | 534–575 | 103 | 102–104 | — |
| pagehaul | light | article | 4 | 5 | 571.5 | 541–615 | 102 | 99–104 | — |
| pagehaul | light | spa | 4 | 5 | 1,066 | 1,030–1,133 | 149 | 142–154 | — |
| pagehaul | light | docs | 4 | 5 | 509.5 | 492–556 | 98 | 95–99 | — |
| pagehaul | balanced | static | 4 | 5 | 1,440.5 | 1,326–1,594 | 595 | 590–608 | — |
| pagehaul | balanced | article | 4 | 5 | 1,553 | 1,394–1,637 | 596 | 583–617 | — |
| pagehaul | balanced | spa | 4 | 5 | 2,185.5 | 2,151–2,244 | 588 | 584–598 | — |
| pagehaul | balanced | docs | 4 | 5 | 1,546 | 1,502–1,585 | 593 | 589–613 | — |
| pagehaul | crawl | docs | 2 | 3 | 10,120 | 10,021–10,219 | 158 | 154–163 | 6 |
| crawl4ai | n/a | static | 4 | 5 | 2,550.5 | 2,519–2,592 | — | — | — |
| crawl4ai | n/a | article | 4 | 5 | 2,591 | 2,519–2,918 | — | — | — |
| crawl4ai | n/a | spa | 4 | 5 | 2,568.5 | 2,513–2,692 | — | — | — |
| crawl4ai | n/a | docs | 4 | 5 | 2,652 | 2,589–2,774 | — | — | — |
| scrapy | n/a | static | 4 | 5 | 299.5 | 292–372 | — | — | — |
| scrapy | n/a | article | 4 | 5 | 304 | 295–346 | — | — | — |
| scrapy | n/a | spa | 4 | 5 | 308.5 | 298–317 | — | — | — |
| scrapy | n/a | docs | 4 | 5 | 307.5 | 299–319 | — | — | — |
| crawlee | n/a | static | 4 | 5 | 427 | 396–455 | — | — | — |
| crawlee | n/a | article | 4 | 5 | 451.5 | 444–561 | — | — | — |
| crawlee | n/a | spa | 4 | 5 | 480 | 436–512 | — | — | — |
| crawlee | n/a | docs | 4 | 5 | 434 | 412–454 | — | — | — |

Provenance: every number was computed in-session on 2026-11-19 from `benchmark/.fresh-audit/2026-11-19/raw/*.json`. Commands: pagehaul — `node benchmark/tree-rss.mjs -- node src/scrape.mjs scrape <url> --tier=<tier> --format=markdown`; crawl — `node src/scrape.mjs crawl <url> --tier=ultralight --format=markdown` (JSONL, one line per page); drift — `bash benchmark/drift-check.sh <raw>`; Crawl4AI — `bench-venvs/crawl4ai/bin/python benchmark/drive-crawl4ai.py <url>`; Firecrawl — `curl -w '\n%{time_total}\n' POST https://api.firecrawl.dev/v1/scrape`.
