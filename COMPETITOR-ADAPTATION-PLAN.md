# Competitor Adaptation Plan — pagehaul

Research from: Scrapling (BSD-3), Crawl4AI (Apache-2.0), Firecrawl (AGPL-3.0, patterns only), Scrapy (BSD), Colly (Apache-2.0), Crawlee (Apache-2.0), Playwright (Apache-2.0), Puppeteer (Apache-2.0), Browserless (SSPL, patterns only).

All adaptations must be **original reimplementations** — no copied code. Patterns and algorithms are freely portable.

---

## TIER 1 — Quick Wins (Low difficulty, high value)

### 1. Adaptive per-domain rate limiting
**Sources:** Scrapling AutoThrottle, Crawlee ThrottlingRequestManager, Crawl4AI per-domain rate limiter
**What:** Replace static delays in `retry.mjs:createDomainRateLimiter` with latency-adaptive throttling:
- Record request latency after each fetch
- New delay = `max((current + latency) / 2, latency)` — exponential smoothing toward observed latency
- On 429/503: double delay (capped 60s), honor `Retry-After` header (both delay-seconds and HTTP-date forms)
- On success: decay delay ×0.75, never below base range
- **Don't burn retries on rate limits** — Crawlee's rule: 429-held requests don't count against maxRetries
- Abandon domain after 3 consecutive rate-limit hits (Crawl4AI) or 900s continuous 429 (Crawlee)
**Files:** `src/lib/retry.mjs`
**~80-150 lines, zero deps**

### 2. Process-group kill for Chromium
**Source:** Playwright processLauncher.ts
**What:** `forceKillChromium` in `browser.mjs` should spawn Chromium as a process group leader (`detached: true`) and kill the entire tree with `process.kill(-pid, 'SIGKILL')`. Currently kills only the direct PID — renderer children survive.
**Files:** `src/lib/browser.mjs` (forceKillChromium)
**~10 lines change**

### 3. Second-close-escalates-to-SIGKILL
**Source:** Playwright processLauncher.ts
**What:** A `gracefullyClosing` flag on browser close. First close = graceful. Second concurrent close = immediate SIGKILL. Prevents stacking waits on stuck browsers.
**Files:** `src/lib/browser.mjs`
**~15 lines**

### 4. Citation-style markdown output
**Source:** Crawl4AI markdown_generation_strategy.py
**What:** New format mode `--format=citation` — rewrites `[text](url)` → `text⟨1⟩` + deduplicated `## References` section. Pure regex/string ops on existing markdown output. Big token savings for LLM consumers.
**Files:** `src/lib/format.mjs`
**~40 lines, zero deps**

### 5. Content-type-aware format passthrough
**Source:** Firecrawl transformers/index.ts
**What:** `text/plain` content (llms.txt) passes through untouched — turndown corrupts underscores in URLs. `application/json` gets fenced as a code block. Detected from response Content-Type header in `_fetchLightImpl` or `formatOutput`.
**Files:** `src/lib/format.mjs`
**~20 lines**

### 6. Per-session TMPDIR + `--disable-component-update`
**Source:** Browserless browsers.cdp.ts, Playwright chromiumSwitches.ts
**What:** Create a scratch dir per browser session, set `env.TMPDIR` to it. Prevents Chrome component updater from filling `/tmp` on SIGKILL (documented incident: 125GB fill in 2 hours). Also add `--disable-component-update` to launch flags.
**Files:** `src/lib/browser.mjs`
**~20 lines**

### 7. UA version matched to driven Chromium
**Source:** Scrapling toolbelt/fingerprints.py
**What:** Read patchright's own `browsers.json` to get the exact Chromium major version, rewrite the generated User-Agent's Chrome version to match. Prevents the classic mismatch (UA claims Chrome 131, binary is 141).
**Files:** `src/lib/ua.mjs`
**~15 lines**

### 8. Stealth flag hardening
**Source:** Scrapling engines/constants.py
**What:** Port the non-obvious stealth flags pagehaul doesn't have:
- `--disable-blink-features=AutomationControlled`
- `--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4`
- `--enable-features=TrustTokens,TrustTokensAlwaysAllowIssuance`
- `--disable-ipc-flooding-protection`
- Context: `color_scheme: "dark"`, `device_scale_factor: 2`
**Files:** `src/lib/browser.mjs` (_buildBrowserEngines)
**~10 lines config diff**

### 9. Impit client reuse across requests
**Source:** Crawlee impit-client/src/index.ts
**What:** Check if `fetch.mjs` constructs a fresh `new Impit(opts)` per request. Reuse clients keyed by fingerprint+proxy to preserve TLS connection pooling and cookie continuity.
**Files:** `src/lib/fetch.mjs`
**~30 lines**

### 10. Robots.txt trailing-slash check
**Source:** Firecrawl robots-txt.ts
**What:** Verify `isAllowed` in `robots.mjs` correctly handles `Disallow: /path/` blocking `/path`. Edge case: trailing-slash in disallow rules.
**Files:** `src/lib/robots.mjs`
**~5 lines if missing**

---

## TIER 2 — Medium Effort, High Value

### 11. Speculative parallel tier racing
**Source:** Firecrawl scrapeURLLoop, Scrapling fetcher architecture
**What:** Start the next tier while the current tier is still running. After `maxReasonableTime`, launch balanced-tier Chromium while light-tier HTTP fetch is still in flight. First success wins, losers killed via AbortController. Biggest p95 latency win.
**Files:** `src/lib/engine.mjs` (autoEscalate)
**~80 lines, needs AbortSignal plumbing**

### 12. Smart cache with conditional revalidation
**Sources:** Crawl4AI CacheValidator, Scrapy RFC2616Policy, HTTP cache research, Firecrawl negative cache
**What:** Upgrade `cache.mjs` from flat TTL to conditional revalidation:
- Store `etag`/`last-modified` alongside HTML in cache entry
- On cache hit past TTL: send `If-None-Match`/`If-Modified-Since` before stale revalidation
- 304 = serve from cache (no re-fetch)
- Parse `max-age`/`no-store`/`no-cache` from Cache-Control (Scrapy's comma-split parser)
- Optional: negative-cache window (Firecrawl pattern) — store "confirmed empty until time X" markers
- Optional: `<head>` fingerprint (Crawl4AI xxhash of title+meta) — detects changed pages without conditional requests
**Files:** `src/lib/cache.mjs`
**~100-150 lines**

### 13. Memory-adaptive admission control
**Sources:** Crawl4AI MemoryAdaptiveDispatcher, Browserless health-check gate, Firecrawl system-monitor
**What:** Before admitting a balanced/heavy-tier job, check free memory. Three thresholds with hysteresis:
- Normal: <90% RSS → proceed
- Pressure: ≥90% RSS → stop admitting new browser tasks
- Critical: ≥95% RSS → existing tasks self-re-enqueue
- Recovery: ≤85% RSS → resume
Extends existing `createSemaphore` + crawl.mjs `MEMORY_STOP_MB` with real-time gating.
**Files:** `src/lib/browser.mjs`, `src/lib/crawl.mjs`
**~80 lines**

### 14. Per-domain retry-queue with reclaim pattern
**Source:** Crawlee basic-crawler.ts ThrottlingRequestManager
**What:** Failed crawl requests are reclaimed back into the BFS queue with incremented retryCount instead of being dropped. SessionError retires the proxy/session before reclaim. Retry-After-held requests don't count against maxRetries.
**Files:** `src/lib/crawl.mjs`
**~60 lines**

### 15. Impit fingerprint randomization per request
**Source:** Scrapling static.py _select_random_browser
**What:** Accept a list of impersonation targets in crawl mode, randomize per request. Diversifies TLS fingerprints across a crawl so the same JA3 isn't seen on every request.
**Files:** `src/lib/fetch.mjs`
**~15 lines**

### 16. Content pruning with empty-result fallback
**Source:** Firecrawl removeUnwantedElements.ts, transformers/index.ts
**What:** Add `excludeNonMainTags` (nav/footer/aside/breadcrumbs via cheerio selectors) before Readability. Critically: if pruned result comes back empty, automatically re-derive without pruning. Protects against over-aggressive removal.
**Files:** `src/lib/format.mjs`
**~30 lines**

### 17. Structured anti-bot detection (soft-block detection)
**Source:** Crawl4AI antibot_detector.py
**What:** `is_blocked()` checks for soft-blocks where server returns 200 with a challenge page. Structural checks: data-URI dominance in images, wall-of-text signatures, known challenge page markers. Feeds tier escalation more accurately than status codes alone.
**Files:** `src/lib/quality.mjs`
**~40 lines**

### 18. `--disable-features` merge discipline
**Source:** Puppeteer ChromeLauncher.ts, Browserless browsers.playwright.ts
**What:** If pagehaul appends its own `--disable-features` after Playwright's defaults, Chromium silently re-enables the default features (only last flag wins). Must merge into the existing list, not append a second flag.
**Files:** `src/lib/browser.mjs` (launchFlags)
**~10 lines**

### 19. Spawn-detached Chromium with process-group kill
**Source:** Playwright processLauncher.ts
**What:** Spawn Chromium with `detached: true` on non-Windows so the child becomes a process group leader. Kill with `process.kill(-pid, 'SIGKILL')` to clean the entire tree. Windows: `taskkill /pid X /T /F`. Verify `forceKillChromium` does this already; if not, fix.
**Files:** `src/lib/browser.mjs`
**~15 lines**

### 20. Warm-browser reuse window
**Source:** Browserless keep-until grace timers, Crawlee browser retirement
**What:** Sequential heavy-tier requests within a short TTL reuse the live browser instance instead of paying ~200MB + ~1s relaunch each time. Extend `session.mjs` with a keep-alive window for sequential requests from the same source. Also: retire browser after N pages (Crawlee `retireBrowserAfterPageCount=100`) to prevent RSS creep.
**Files:** `src/lib/browser.mjs`, `src/lib/session.mjs`
**~60 lines**

---

## TIER 3 — High Effort, Transformative

### 21. Adaptive/selective element relocation (Scrapling signature feature)
**Source:** Scrapling parser.py relocate() + __calculate_similarity_score
**What:** Save element fingerprints (tag, text, attributes, DOM path, parent, siblings) to disk. When a selector stops matching on re-scrape, scan all DOM elements and score with averaged similarity ratios. Return highest-scoring element above threshold. Survives site redesigns.
**Why not Tier 2:** Needs a small LCS/similarity function (~30 lines, no dep), O(page_elements) scan, and a storage schema. Only valuable for users who re-run extractions against changed pages.
**Files:** New `src/lib/adaptivematch.mjs` + `src/lib/extract.mjs`
**~200-250 lines**

### 22. Best-first crawl frontier with scored ranking
**Source:** Crawl4AI BestFirstCrawlStrategy, FilterChain, CompositeScorer
**What:** Replace BFS in crawl.mjs with a priority-queue frontier. Scorers: keyword relevance (query-term hits in URL), path depth (shallower = higher), freshness (date patterns in URL), domain authority (docs/api boost, image extensions penalize). Composable FilterChain with per-filter pass/reject stats.
**Why not Tier 2:** Refactors crawl.mjs significantly. High value: crawl budget goes to likely-relevant URLs first.
**Files:** `src/lib/crawl.mjs`
**~300 lines**

### 23. Request-level session rotation with error scoring
**Source:** Crawlee session.ts, Scrapling proxy_rotation.py
**What:** Session = identity (cookies + UA + proxy binding). `markBad()` adds +1 error score, `markGood()` decays −0.5. Retired at `maxErrorScore` or `maxUsageCount`. SessionError from 403/429 auto-retires the session.
**Files:** New `src/lib/session-identity.mjs` + `src/lib/fetch.mjs`
**~150 lines**

### 24. Schema-driven CSS extraction
**Source:** Crawl4AI JsonCssExtractionStrategy
**What:** Declarative JSON schema for extraction: baseSelector + field selectors with attribute/css/text/html sources, transforms, computed fields (regex, sum), nested objects. "Pay once to an LLM to author the schema, extract free forever."
**Files:** `src/lib/extract.mjs`
**~200 lines**

### 25. FNV-1a hashed visited-set for crawl dedup
**Source:** Crawlee RequestDeduplicationCache
**What:** Fixed-size (1M slots) direct-mapped cache using FNV-1a hash → slot index. Stores key+requestId. Collision overwrites (harmless cache miss, never false hit). O(1), memory capped regardless of working set size.
**Files:** `src/lib/crawl.mjs`
**~50 lines, zero deps**

---

## SKIP — Not Adaptable

| Feature | Source | Reason |
|---------|--------|--------|
| Rust/Go native converters | Firecrawl | Violates 8-dep/Termux constraint |
| LLM extraction pipeline | Firecrawl/Crawl4AI | Needs API keys, contradicts zero-key identity |
| Redis/Postgres job queues | Firecrawl | $5-VPS constraint |
| Rich terminal dashboard | Crawl4AI | Conflicts with CLI JSON stdout |
| Copied code from AGPL repos | Firecrawl | License violation — patterns only |
| uBlock Lite extension blocking | Browserless | New dep, Chromium-only |
| DNS-over-HTTPS bypass prevention | Scrapling | Overkill for CLI scraper |
| Closed-source fire-engine stealth | Firecrawl | Not available |

---

## Implementation Order

**Sprint 1 (speed + safety):**
1. Process-group kill (#2) — 10 lines, prevents zombie browsers
2. Second-close-SIGKILL (#3) — 15 lines, prevents stuck waits
3. `--disable-component-update` + TMPDIR (#6) — 20 lines, prevents /tmp fill
4. `--disable-features` merge discipline (#18) — 10 lines, prevents stealth re-enable
5. Stealth flag hardening (#8) — 10 lines config
6. UA version matching (#7) — 15 lines
7. Content-type passthrough (#5) — 20 lines

**Sprint 2 (performance):**
8. Adaptive rate limiting (#1) — 80-150 lines, biggest crawl throughput win
9. Impit client reuse (#9) — 30 lines, connection pooling
10. Impit fingerprint randomization (#15) — 15 lines, anti-detection
11. Citation markdown (#4) — 40 lines, LLM token savings

**Sprint 3 (intelligence):**
12. Smart cache with conditional revalidation (#12) — 150 lines, biggest single-fetch win
13. Memory-adaptive admission (#13) — 80 lines, protects 2.7GB budget
14. Speculative tier racing (#11) — 80 lines, biggest p95 latency win
15. Content pruning with fallback (#16) — 30 lines, output quality

**Sprint 4 (crawl upgrade):**
16. Per-domain retry-queue with reclaim (#14) — 60 lines
17. FNV-1a hashed visited-set (#25) — 50 lines, crawl RAM savings
18. Warm-browser reuse + retirement (#20) — 60 lines
19. Structured anti-bot detection (#17) — 40 lines
20. Best-first crawl frontier (#22) — 300 lines, crawl quality
