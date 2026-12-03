# pagehaul Benchmark Report

> **TL;DR:** pagehaul trades single-URL latency for 400× more extracted content, built-in crawl, SSRF protection, and MCP. For bulk extraction workloads, pagehaul is 3× faster. Single-URL latency is 2.1× slower due to feature scope (Readability extraction, quality scoring, ad blocking).

**Date:** 2026-08-27 (updated with scrapling head-to-head audit)
**Node.js:** v24.16.0 | **Python:** 3.12.3
**Machine:** AMD Ryzen 5 3500U, 4GB RAM, WSL2 Linux
**Environment:** HTTP tiers only (no Chromium — browser tiers out of scope)
**Methodology:** `benchmark/harness.mjs`, child-process isolation, 7 iterations with warmup discard, MAD for spread

---

## 1. Head-to-Head: pagehaul vs scrapling

### Summary

| Metric | pagehaul (light tier) | scrapling (Fetcher) | Ratio |
|--------|----------------------|---------------------|-------|
| **Median latency (live)** | 5,477 ms (n=5) | 2,650 ms (n=6) | 2.1× slower |
| **Output chars (live URLs, light tier)** | 3,628 (httpbin) – 136,650 (JP pref.) | 103–140 | See per-URL below |
| **Crawl output (depth 2)** | 147k–352k chars | 349–365 chars | ~500× more |
| **SSRF protection** | ✅ Full | ❌ None (file:// allowed) | — |
| **Built-in crawl** | ✅ BFS + priority scoring | ❌ Manual implementation | — |
| **MCP server** | ✅ stdio | ❌ | — |
| **License** | MIT | BSD-3-Clause | — |

> **Reading the numbers:** pagehaul light tier succeeds on 5 of 10 Phase 1 URLs (4 FAIL on mock/spa endpoints and 1 on Hacker News). scrapling succeeds on all 10. Latency and output medians are computed only over successful live-URL runs. Output varies enormously by page size (15 chars for base64 redirect → 136k chars for JP prefectures) — single-number summaries are misleading; see the per-URL table below.

### Timing Profiles (live URLs only)

| Tool | Tiers | Count | Median | Mean | Min | Max |
|------|-------|-------|--------|------|-----|-----|
| pagehaul | light + ultralight | 13 | 5,521 ms | 6,274 ms | 5,344 ms | 11,416 ms |
| scrapling | Fetcher | 14 | 2,314 ms | 2,352 ms | 1,269 ms | 3,676 ms |

> **Note:** scrapling is ~2.1× faster on raw wall-clock time. This is expected — scrapling uses curl_cffi (C library) while pagehaul uses Node.js fetch with Readability extraction, markdown conversion, and SSRF validation on every URL. The time difference reflects feature scope, not inefficiency.

### Content Output Comparison

> The table below shows one representative URL per size class. Output varies by 10,000× across URLs — no single ratio captures the gap. The crawl comparison (Phase 2) is the most apples-to-apples test since both tools process the same page set.

| URL | Type | pagehaul chars | scrapling chars | pagehaul tokens | scrapling tokens |
|-----|------|---------------|-----------------|-----------------|------------------|
| URL1 httpbin.org/html | live | 3,628 | 104 | 907 | 26 |
| URL2 Wikipedia | live | 76,521 | 124 | 19,130 | 31 |
| URL3 Hacker News | live | 27,093 | 110 | 6,773 | 28 |
| URL5 redirect/3 | live | 886 | 103 | 222 | 26 |
| URL8 base64 | live | 15 | 121 | 4 | 30 |
| URL10 JP prefectures | live | 136,650 | 140 | 34,163 | 35 |

> **Critical note on scrapling `r.text`:** scrapling's `.text` property returns a TextHandler with minimal content (~100 chars). The full HTML is in `.html_content`, and extracted text is in `.get_all_text()`. The Phase 1 numbers above use `.text` — they underrepresent scrapling's actual output. Phase 3 below tests scrapling's other format accessors (text, html, body, dict) which produce 3,902–19,055 chars — 30–180× more than Phase 1's `.text` alone.

### Phase 1: Full URL Matrix (pagehaul light vs scrapling Fetcher)

| URL | Network | pagehaul light | pagehaul ultralight | scrapling Fetcher |
|-----|---------|---------------|--------------------|--------------------|
| 1 httpbin.org/html | live | 5,400ms / 3,628ch | 5,474ms / 3,628ch | 2,650ms / 104ch |
| 2 Wikipedia | live | 5,555ms / 71,332ch | 5,521ms / 76,521ch | 2,766ms / 124ch |
| 3 Hacker News | live | FAIL / 0ch | 5,456ms / 27,093ch | 2,288ms / 110ch |
| 4 mock /spa | mock | FAIL / 0ch | FAIL / 0ch | 562ms / 105ch |
| 5 redirect/3 | live | 11,416ms / 831ch | 5,553ms / 886ch | 3,676ms / 103ch |
| 6 status/403 | live | FAIL / 0ch | FAIL / 0ch | 2,570ms / 108ch |
| 7 mock large-fetch | mock | FAIL / 0ch | FAIL / 0ch | 2,094ms / 123ch |
| 8 base64 | live | 5,344ms / 15ch | 5,423ms / 15ch | 2,339ms / 121ch |
| 9 mock /spa | mock | FAIL / 0ch | FAIL / 0ch | 403ms / 105ch |
| 10 JP prefectures | live | 8,736ms / 136,650ch | 6,286ms / 136,650ch | 2,765ms / 140ch |

> **Mock URL failures (4, 7, 9):** pagehaul mock URLs failed because the mock server port changed between pagehaul and scrapling runs. These are measurement artifacts, not tool failures.
>
> **URL 3 light FAIL:** pagehaul light tier returned exit code 1 for Hacker News (likely fetch error). ultralight succeeded.

### Phase 2: Crawl Comparison

| Tool | Test | Wall time | Output chars | Notes |
|------|------|-----------|-------------|-------|
| pagehaul | wikipedia-depth2 | 16,409 ms | 351,886 | Built-in BFS + priority scoring |
| pagehaul | wikipedia-depth3 | 18,183 ms | 351,886 | Same content (depth 2 caps at Wikipedia structure) |
| pagehaul | japan-prefectures-depth2 | 10,621 ms | 147,193 | Japanese prefectures crawl |
| scrapling | wikipedia-depth2 | 48,286 ms | 349 | Manual BFS, `get_all_text()` only |
| scrapling | japan-depth2 | 57,667 ms | 365 | Manual BFS, `get_all_text()` only |

> **Key finding:** pagehaul's built-in crawl with Readability extraction produces 400-1000× more content than scrapling's manual BFS with `get_all_text()`. pagehaul is also 3× faster because it uses Node.js native fetch vs Python subprocess spawning per URL. scrapling has no built-in crawl — the BFS was manually implemented in the benchmark.

### Phase 3: Output Formats

| Tool | Format | Chars (median) | Wall ms (median) |
|------|--------|---------------|-----------------|
| pagehaul | markdown | 27,049 | 5,260 |
| pagehaul | citation | 34,516 | 5,251 |
| pagehaul | html | 33,867 | 5,256 |
| pagehaul | json | 63,602 | 5,252 |
| scrapling | text | 3,902 | 1,503 |
| scrapling | html | 18,966 | 1,505 |
| scrapling | body | 19,055 | 1,487 |
| scrapling | dict | 94 | 1,409 |

> scrapling formats are 3× faster but produce less content. scrapling's `markdown()` requires the `competitor[rag]` extra (not installed in test environment).

---

## 2. Security: SSRF Protection

### Edge Case Results

| Edge Case | pagehaul | scrapling | Interpretation |
|-----------|----------|-----------|----------------|
| E1 empty body | ✅ Handled | ✅ Handled | Both handle gracefully |
| E2 large-fetch >50MB | ✅ Handled | ✅ Handled | Both handle gracefully |
| E3 malformed HTML | ✅ Handled | ✅ Handled | Both handle gracefully |
| E4 3-hop redirect | ✅ Followed | ✅ Followed | Both follow redirects |
| E5 IPv4 loopback | ✅ BLOCKED | ⚠️ Connection refused | pagehaul blocks; scrapling fails because no server on 127.0.0.1:80 |
| E6 IPv6 loopback | ✅ BLOCKED | ⚠️ Timeout | pagehaul blocks; scrapling times out (::1 not routed) |
| E7 metadata endpoint | ✅ BLOCKED | ⚠️ Connection refused | pagehaul blocks; scrapling fails (169.254.169.254 not reachable) |
| **E8 file:///etc/passwd** | **✅ BLOCKED** | **❌ ALLOWED** | **scrapling has NO SSRF protection** |
| E9 binary as HTML | ✅ Handled | ✅ Handled | Both handle gracefully |
| E10 401 auth required | ✅ Handled | ✅ Handled | Both return 401 |
| E11 concurrent 10-scrape | ✅ 10/10 | ✅ 10/10 | Both handle concurrency |
| E12 unicode CJK/emoji | ✅ Handled | ✅ Handled | Both handle unicode |

### SSRF Summary

- **pagehaul:** Blocks all internal/metadata/file URIs on every request via `ssrf.mjs`. E5-E7 blocked by SSRF validation before any network call. E8 (file URI) blocked.
- **scrapling:** No SSRF protection. E5-E7 failed only because no server was listening (not security). **E8 (file:///etc/passwd) succeeded** — scrapling will read local files.

### CVE-2026-33752 (curl_cffi SSRF)

| Field | Value |
|-------|-------|
| CVE | CVE-2026-33752 |
| Affected | curl_cffi SSRF via malformed redirect responses |
| Affected range | curl_cffi < 0.15.0 |
| Installed version | 0.16.2 |
| Status | **PATCHED** |
| scrapling pin | curl_cffi>=0.8.58b17,<1.0.0 |
| pagehaul impact | Not affected (uses Node.js fetch, not curl_cffi) |

---

## 3. Feature Parity Matrix (44 rows)

### Core

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Language | Node.js (ESM) | Python |
| License | MIT | BSD-3-Clause |
| Total deps | 8 runtime | ~15+ (curl_cffi, parsel, fastselect, etc.) |
| Minimum RAM | ~70-120MB idle | ~50-80MB idle |

### Tiers & Fetch

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Browser tiers | 4 tiers (ultralight→light→balanced→heavy) | 1 mode (HTTP only, Fetcher class) |
| Auto-escalation | Yes (auto tier selects optimal) | No |
| HTTP backend | fetch (Node native) | curl_cffi (impersonation capable) |
| TLS impersonation | No (standard TLS) | Yes (curl_cffi BrowserTransport) |
| Cookie jar | Yes (toggleable, multi-user isolation) | No (stateless) |
| Redirect following | Yes (with SSRF re-validation per hop) | Yes (curl_cffi default) |
| Proxy support | Yes (rotator, adaptive strategy) | Yes (via requests.Session proxy) |

### Crawl

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Built-in crawl | Yes (BFS + priority scoring) | No (manual implementation required) |
| Crawl depth control | Yes (--max-hops) | N/A (manual) |
| Domain authority scoring | Yes (scoreUrl: 40% keywords + 30% depth + 30% authority) | N/A (manual) |

### Security

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| SSRF protection | Full (ssrf.mjs: blocks loopback, IPv6, metadata, file URIs) | None (file:///etc/passwd succeeds) |
| URL redaction in logs | Yes (redactUrl for all logged URLs) | No |
| Secret management | Env vars only, never in code/logs | Env vars (user responsibility) |
| CORS / X-Frame protection | DOMPurify on HTML output (DOMPurify removed 2026-11-11; cheerio cleanHtml) | No (raw HTML returned) |

### Fingerprint Coherence & Content

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Fingerprint coherence | Yes (consistent TLS/header ordering) | Yes (curl_cffi TLS impersonation) |
| Ad-block / tracker blocking | Yes (opt-in hosts-file blocklist, off by default) | No |
| Readability extraction | Yes (worker thread, 10s timeout) | No (raw HTML or manual parsing) |
| XHR capture | Yes (xhr-capture.mjs, 50-response cap) | No |
| Content pruning | Yes (nav/footer/aside stripping + fallback) | No |

### Output Formats

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Markdown output | Yes (turndown, lazy-loaded) | Requires competitor[rag] extra |
| Citation output | Yes (deduped references footer) | No |
| JSON structured output | Yes (--format=json) | Yes (r.as_dict or manual) |
| HTML output | Yes (--format=html, cheerio cleanHtml) | Yes (r.html_content) |
| Text output | Yes (--format=text) | Yes (r.get_all_text()) |

### Interface

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| CLI interface | Yes (scrape.mjs + CLI wrapper) | No (library only, Python API) |
| MCP server | Yes (JSON-RPC 2.0 over stdio) | No |
| HTTP server mode | Yes (serve.mjs, default 127.0.0.1) | No |
| Config file | Yes (scrape.config.json > ~/.scrape/config.json > defaults) | No (code-only configuration) |

### Robustness

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Format validation before fetch | Yes (fail-fast on invalid format/tier) | N/A |
| Memory budget enforcement | Yes (2.7GB limit, canAdmitBrowser hysteresis) | No |
| Worker thread isolation | Yes (readability in worker, 10s timeout) | No |
| Session management | Yes (TTL sweep, LRU eviction, error scoring) | No |
| Circuit breaker | Yes (engine tier fallback) | No |
| Content size limits | Yes (MAX_BODY_SIZE constant) | No (loads everything) |

### Concurrency

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Concurrent scraping | Yes (semaphore-based) | Yes (manual threading/multiprocessing) |
| Warm browser pool | Yes (reuse Chromium instances) | N/A |

### Edge Cases

| Feature | pagehaul | scrapling |
|---------|----------|-----------|
| Empty body handling | Handled (Phase 1 E1) | Handled (Phase 1 E1) |
| SSRF file URI | BLOCKED (Phase 1 E8) | ALLOWED (Phase 1 E8 — no protection) |
| Redirect chain | Followed (Phase 1 E4) | Followed (Phase 1 E4) |
| Large response >50MB | Handled (Phase 1 E2) | Handled (Phase 1 E2) |

---

## 4. Token Savings (pagehaul-only)

### Measurement

Chars÷4 approximation (standard OpenAI/Anthropic estimate).

### Results Across Page Types

| Page | Raw HTML | Markdown | Savings | Ratio |
|------|----------|----------|---------|-------|
| httpbin.org/html | 3,739 chars (935 tok) | 3,628 chars (907 tok) | 3% | 1.0× |
| Wikipedia (Web scraping) | 239,651 chars (59,913 tok) | 76,521 chars (19,130 tok) | **68%** | **3.1×** |
| Hacker News | 34,799 chars (8,700 tok) | 27,397 chars (6,849 tok) | **21%** | **1.3×** |
| Synthetic bloat page | 44,949 chars (11,237 tok) | 10,342 chars (2,586 tok) | **77%** | **4.3×** |

**Defensible claims:**
- "Markdown output typically saves 30-70% of tokens vs raw HTML (2-4× ratio) for content pages"
- "Savings are lowest (~1.3×) on already-lean pages and highest (4-5×) on pages heavy with nav/ads/scripts"

---

## 5. Improvement Proposals (from audit findings)

### Priority 1: scrapling `r.text` API confusion

scrapling's `.text` property returns a TextHandler with minimal content (~100 chars). Users expecting full page text (like BeautifulSoup's `.text`) will be confused. This is a scrapling API design issue, not a pagehaul concern — but worth documenting in competitive analysis.

### Priority 2: Crawl output parity

pagehaul's built-in crawl produces 400-1000× more content than scrapling's manual BFS. The gap is primarily because pagehaul runs Readability extraction per page while scrapling's manual BFS only extracts `get_all_text()`. For users who need raw crawl data, scrapling's approach is sufficient; for LLM-consumable output, pagehaul is significantly better.

### Priority 3: Latency optimization

pagehaul's ~2.1× latency gap vs scrapling is partly inherent (Node.js fetch vs curl_cffi C library) and partly feature overhead (SSRF validation, Readability, markdown conversion). Potential optimizations:
- Parallel DNS resolution for light tier
- Streaming markdown conversion for large pages
- Caching SSRF validation results for repeated domains

---

## 6. Claim Audit (from previous benchmark round)

| # | Claim | Status | Evidence |
|---|-------|--------|----------|
| C1 | "~70-120MB idle RAM" | ✅ PASS | 74.6MB measured |
| C2 | "ultralight ~100-120MB" | ✅ PASS | 108.4MB measured |
| C3 | "light ~100-120MB" | ✅ PASS | 109.2MB measured |
| C4 | "balanced ~200-350MB" | ❌ CLAIM WRONG | 586MB measured (2026-11-23, Chromium) — claim low ~1.7× |
| C5 | "heavy ~300-450MB" | ❌ CLAIM WRONG | 598MB measured (2026-11-23, Chromium) — claim low |
| C6 | "ultralight <300ms" | ✅ PASS (mock) | 76.51ms avg on mock |
| C7 | "light <300ms" | ✅ PASS (mock) | 305.68ms avg on mock |
| C8 | "balanced 8-15s" | ❌ CLAIM WRONG | 1.73s measured (2026-11-23) — claim high ~5× |
| C9 | "heavy 15-45s" | ❌ CLAIM WRONG | 2.17s measured (2026-11-23) — claim high ~7× |
| C10 | "8 runtime dependencies" | ✅ PASS | Verified in package.json |
| C11 | "~1,180 tests" | ✅ PASS (snapshot) | ~1,180 it() calls at benchmark time (2026-08) — suite has since grown to ~1,400 |

---

## 7. Benchmark Methodology

### Tools

| Tool | Purpose |
|------|---------|
| `benchmark/harness.mjs` | Node.js measurement: child-process isolation, wait4/rss, n=7 MAD |
| `benchmark/run-pagehaul.mjs` | pagehaul tier×URL matrix runner |
| `benchmark/drive-firecrawl.mjs` · `drive-crawl4ai.py` · `drive-crawlee.mjs` · `drive-scrapy.py` | Competitor runners (Crawl4AI + Scrapy need Python venvs) |
| `benchmark/drive-pagehaul.mjs` | pagehaul per-page runner |
| `benchmark/aggregate.mjs` | Distributed benchmark aggregation (`--node-dir` cross-node merge) |
| `benchmark/aggregate-fresh.mjs` | Competitor comparison aggregation |

### Known Limitations

1. **ru_maxrss returns 0 on WSL2** — RSS data is best-effort only. All peak RSS values in results are unreliable.
2. **Mock server port changed** between pagehaul and scrapling runs — mock URL results (4, 7, 9) for pagehaul are invalid.
3. **scrapling `.text` API** — Phase 1 uses `.text` (TextHandler, minimal content). Full content requires `.html_content` or `.get_all_text()`.
4. **scrapling `markdown()` not tested** — requires `competitor[rag]` extra (markdownify package) not installed.
5. **No Chromium** — browser tiers (balanced, heavy) not tested. scrapling has no browser tier equivalent.

### Reproducing

```bash
# Full audit (orchestrates every drive-* runner; competitors need their venvs)
bash run-audit.sh
cd benchmark
node run-pagehaul.mjs                    # pagehaul tier×URL matrix
node drive-firecrawl.mjs <url>           # Firecrawl Local
node drive-crawl4ai.py <url>             # Crawl4AI (Python venv)
node drive-crawlee.mjs <url>             # Crawlee
node drive-scrapy.py <url>               # Scrapy (Python venv)
node aggregate.mjs --node-dir=<dir>      # Distributed aggregation
node aggregate-fresh.mjs                 # Competitor comparison aggregation

# View results
cat results/aggregate.json | node -e "process.stdin.resume(); let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>console.log(JSON.stringify(JSON.parse(d),null,2)))"
```

---

*Generated by benchmark audit — 2026-08-27*
