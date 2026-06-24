# Architecture — pagehaul

## Overview

```
scrape.sh (bash wrapper)
  Sources .env, sets NODE_OPTIONS, calls scrape.mjs
                    │
                    ▼
scrape.mjs (entry point — ~421 lines)
  CLI Parser → Config → Browser Detection → Proxy List → SSRF Check → Rate Limiter → Cache Check
                                    │
                    ┌───────────────┴───────────────┐
                    ▼                               ▼
           scrape.mjs CLI                  serve.mjs HTTP server
           (--batch or single URL)         (scrape serve / node serve.mjs)
                    │                               │
                    ▼                               ▼
              lib/engine.mjs (shared tier engine)
                        Tier Selector (auto/default)
                                    │
          ┌─────────────────────────┼─────────────────────────┐
          ▼                         ▼                         ▼
  lib/fetch.mjs              lib/fetch.mjs             lib/fetch.mjs
  (ultralight: got-scraping)  (light: fetch())  (balanced: Chromium+stealth/Firefox)
                                                                (heavy: Chromium full)
          │                         │                         │
          │  UA rotation (lib/ua.mjs) on light + Chromium tiers
          │                         │                         │
          └─────────── SSRF validation after redirects ──────┘
                                    │
                                    ▼
                          lib/quality.mjs
                          Content Quality Assessment
                          (score ≥ 40, no login wall, no CAPTCHA, real body)
                                    │
                                    ▼
                           lib/format.mjs
                           Readability → Turndown → Output
                           + Link Footer + Token Budget
                                    │
                                    ▼
                           lib/cache.mjs
                           LRU cache (100 entries, 5min TTL)
                                    │
                                    ▼
                              stdout / --out file
```

## Module Structure

```
src/
├── scrape.mjs          Entry point: CLI, dispatch, auto-scrape, batch (~421 lines)
├── serve.mjs           HTTP server: startServer, parseQuery, CORS, SSRF (~200 lines)
├── lib/
│   ├── ssrf.mjs        SSRF protection: validateUrl, validateFinalUrl
│   ├── quality.mjs     Content quality: detectLoginWall, scoreContent, assessContentQuality (incl. CAPTCHA)
│   ├── cache.mjs       Disk cache: getCacheKey, cacheRead, cacheWrite (LRU)
│   ├── fetch.mjs       All 4 tiers: fetchUltraLight, fetchLight, scrapeBalanced, scrapeHeavy, launchScrape (lazy browser detection, Firefox support)
│   ├── engine.mjs      Shared tier engine: TIER_ORDER, TIER_FETCH, autoEscalate (extracted from scrape.mjs)
│   ├── format.mjs      Output: extractReadable, htmlToMarkdown, cleanHtml, formatOutput, extractTables, addLinkFooter, extractMetadata
│   ├── retry.mjs       Error handling: withRetry (classification), rateLimit
│   ├── config.mjs      Config file loading: loadConfig (cwd + ~/.scrape/config.json, defaults incl browser:'auto')
│   ├── detect.mjs      Browser detection: detectBrowsers, selectBrowser, formatBrowserList, printBrowserInfo (Chrome/Chromium/Firefox/Edge)
│   ├── robots.mjs      Robots.txt compliance: fetchRobotsTxt, isAllowed (opt-in via --check-robots)
│   ├── ua.mjs          User-Agent rotation: randomUA(), getUAs() — 40 real browser UAs
│   ├── captcha.mjs     CAPTCHA detection: detectCaptcha() — reCAPTCHA, hCaptcha, Turnstile, generic
│   └── proxy.mjs       Proxy rotation: loadProxyList(), createRotator() — round-robin from file
├── tests/
│   ├── scrape.test.mjs       Unit tests: SSRF, quality, format, CLI, UA, proxy, robots, CAPTCHA
│   ├── serve.test.mjs        Server tests: query parsing, CORS, SSRF, validation
│   ├── engine.test.mjs       Tier engine: autoEscalate escalation, quality gates, CAPTCHA/login/SPA
│   ├── retry.test.mjs        Retry + rate limit: error classification (SSL/OOM/429), backoff, timing
│   ├── cache.test.mjs        Cache: read/write round-trip, TTL expiry, LRU eviction
│   ├── format.test.mjs       Output: markdown/html/json branches, selector, front matter, link dedup
│   ├── robots-extra.test.mjs Sitemap fetch: XML parsing, error handling
│   ├── detect.test.mjs       Browser detection: 22 tests covering PATH/macOS/env overrides, selectBrowser
│   └── setup-mocks.mjs       Shared mock declarations for engine tests
└── package.json
```

## Component Details

### scrape.sh (Bash Wrapper)
- Sources `.env` file to set environment variables
- Changes to scraper directory
- Runs `node scrape.mjs "$@"` with all args passed through

### scrape.mjs (Entry Point)
- **CLI Parser**: Parses `--tier`, `--format`, `--out`, `--batch`, `--no-cache`, `--no-rate-limit`, `--proxy`, `--proxy-list`, `--concurrency`, `--timeout`, `--wait-until`, `--verbose`, `--quiet`, `--header` (repeatable), `--screenshot`, `--no-rotate-ua`, `--selector`, `--metadata`, `--browser`, `--check-robots`, `--sitemap`, `--tierCap` flags
- **Config loading**: Merges config file defaults with CLI args (CLI always wins). Config supports `headers` object for custom HTTP headers.
- **Browser detection**: Sets `PAGEHAUL_BROWSER` env var from `--browser` flag before lazy detection runs. Calls `printBrowserInfo()` at startup.
- **Auto-scrape logic**: Delegated to `lib/engine.mjs` — tries tiers in order, escalates on quality failure. Breaks early on CAPTCHA detection.
- **Batch mode**: Processes URL files with chunked parallelism (up to 4 concurrent), continues past failures. Rotates proxy per URL when `--proxy-list` is set.
- Imports from `lib/` modules — no scraping logic lives here

### lib/ssrf.mjs (Security Boundary)
- **validateUrl**: Blocks private IPs (RFC 1918, loopback, link-local, IPv6 ULA/link-local) and non-HTTP schemes before scraping
- **validateFinalUrl**: Same checks after redirects in all tiers
- Regex-based: avoids adding npm `ip` dependency for Termux's limited ecosystem

### lib/quality.mjs (Decision Logic)
- **scoreContent**: Text density heuristic — ratio of non-link text to total body text, scaled 0-100
- **detectLoginWall**: Regex patterns against stripped HTML text (not raw HTML, to avoid false positives)
- **detectCaptcha** (via captcha.mjs): Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic CAPTCHA keywords
- **assessContentQuality**: Combines score + login wall + SPA detection + CAPTCHA detection → quality gate

### lib/fetch.mjs (Fetch Tiers)
- **fetchUltraLight** (Tier 0): got-scraping, ~30MB RAM, anti-detection HTTP
- **fetchLight** (Tier 1): native fetch(), ~0MB RAM, for static HTML
- **launchScrape**: Shared browser launcher — lazy browser detection via `detect.mjs`. When Chromium detected: puppeteer-extra with stealth plugin, playwright-core as fallback. When Firefox detected: playwright-core firefox (stealth plugin is Chromium-only)
- **scrapeBalanced** (Tier 2): Chromium + stealth (~200MB RAM) or Firefox (~150MB RAM) via playwright-core, blocks images/fonts/analytics
- **scrapeHeavy** (Tier 3): Chromium full, ~350MB RAM, networkidle wait

### lib/engine.mjs (Shared Tier Engine)
- **TIER_ORDER**: Array defining tier escalation order (ultralight → light → balanced → heavy)
- **TIER_FETCH**: Maps tier names to fetch functions from lib/fetch.mjs
- **autoEscalate**: Tries tiers in order, checks quality gate at each step. Breaks early on CAPTCHA or login wall detection. Enforces tierCap when set.

### lib/detect.mjs (Browser Detection)
- **detectBrowsers**: Scans PATH (Linux: `which`) and `/Applications/` (macOS) for Chromium, Chrome, Firefox, Edge. Results cached after first call.
- **selectBrowser**: Returns best browser based on `PAGEHAUL_BROWSER` env var, `--browser` flag, or auto-detection preference order (Chrome > Chromium > Edge > Firefox)
- **formatBrowserList**: Formats detected browsers for installer display
- **printBrowserInfo**: Shows detected browser at startup with stealth compatibility info

### lib/robots.mjs (Robots.txt Compliance)
- **fetchRobotsTxt**: Fetches and parses robots.txt (cached per domain). Opt-in via `--check-robots`
- **isAllowed**: Checks if a URL is allowed by robots.txt rules

### lib/format.mjs (Content Processing)
- **extractReadable**: Mozilla Readability extraction with cheerio fallback
- **cleanHtml**: Strips scripts, styles, nav, ads, comments
- **htmlToMarkdown**: Turndown conversion (HTML → Markdown)
- **formatOutput**: Dispatches to markdown/html/JSON, adds link footer, applies token budget

### lib/retry.mjs (Error Handling)
- **withRetry**: Classifies errors — SSL/DNS non-retryable, 429 exponential backoff, OOM bail, generic linear backoff
- **rateLimit**: 1.5s minimum interval between scrapes

### Content Pipeline
1. **Raw HTML** → from any tier
2. **Readability.js** → extracts article content (strips nav, ads, sidebars, comments)
3. **Cheerio** → cleans remaining HTML (removes scripts, styles, iframes)
4. **Turndown** → converts HTML to clean Markdown
5. **Link Footer** → deduplicates and resolves all `href` against base URL, appends as Markdown list
6. **Token Budget** → truncates output if `SCRAPER_MAX_TOKENS` env var is set (~4 chars/token)
7. **Output Formatter** → formats as Markdown, HTML, or JSON

### Error Classification (withRetry)
- **Non-retryable**: SSL/CERT/ENOTFOUND/ECONNREFUSED errors → throw immediately
- **Rate limit**: 429 responses → exponential backoff (2s, 4s, 8s, capped at 15s)
- **OOM**: Out-of-memory errors → bail immediately (Chromium is toast on 2.7GB device)
- **Generic**: Linear backoff with 2 retries

## Data Flow

```
User runs: pagehaul https://example.com --tier=auto --format=markdown

1. scrape.sh sources .env
2. scrape.mjs loads config file (cwd → ~/.scrape/config.json), merges with CLI args
3. If --browser flag: set PAGEHAUL_BROWSER env var, reset detection cache
4. Browser detection: detectBrowsers() scans PATH/Applications for Chromium/Chrome/Firefox/Edge (cached)
5. Print browser info at startup (detected browser, stealth status)
6. If --proxy-list: load proxy file, create round-robin rotator
7. If --header: parse headers, merge with config headers (CLI wins)
8. SSRF check: validateUrl() blocks private IPs and non-HTTP schemes
9. Rate limiter checks: wait if <1.5s since last scrape
10. Cache check: miss (first time)
11. Tier selector starts auto: try ultralight
12. got-scraping fetches https://example.com with retry (1 attempt)
13. Post-redirect SSRF check: validateFinalUrl() on resolved URL
14. assessContentQuality() checks: content score >= 40, no login wall, no CAPTCHA, real body content
15. If CAPTCHA detected: log and break (escalation won't help)
16. If quality gate passes: proceed. If not: escalate to light → balanced → heavy
17. Balanced/heavy tiers: Chromium + stealth (or Firefox via playwright-core), random UA, custom headers, proxy rotated
18. Pass raw HTML through Readability → clean article HTML
19. Pass clean HTML through Turndown → Markdown
20. Link footer: deduplicate + resolve all hrefs against base URL
21. Token budget truncation (if SCRAPER_MAX_TOKENS set)
22. Write to cache (LRU eviction at 100 entries)
23. Write to stdout (and optionally to file via --out)
```

## Dependencies

| Package | Version | Purpose | License |
|---------|---------|---------|---------|
| playwright-core | ^1.60.0 | Chromium automation (fallback) | Apache-2.0 |
| puppeteer-extra | ^3.3.6 | Chromium stealth wrapper (primary) | MIT |
| puppeteer-extra-plugin-stealth | ^2.11.2 | Anti-detection plugin | MIT |
| got-scraping | ^4.2.1 | Anti-detection HTTP client | MIT |
| cheerio | ^1.2.0 | HTML parsing | MIT |
| @mozilla/readability | ^0.6.0 | Article content extraction | Apache-2.0 |
| turndown | ^7.2.4 | HTML to Markdown conversion | MIT |
| jsdom | ^25.0.0 | DOM implementation for Readability | MIT |