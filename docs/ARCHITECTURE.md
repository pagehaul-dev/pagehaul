# Architecture — pagehaul

## 📐 Overview

```
scrape.sh (bash wrapper)
  Sources .env, sets NODE_OPTIONS, calls scrape.mjs
                    │
                    ▼
scrape.mjs (entry point — 108 lines)
  Subcommand dispatch → Config → Browser Detection → Proxy List → SSRF Check → Rate Limiter → Cache Check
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
  (ultralight: impit)  (light: fetch())  (balanced: Chromium+stealth/Firefox)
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

## 📂 Module Structure

```
src/
├── scrape.mjs              CLI entry: subcommand dispatch, config loading, batch mode (~385 lines)
├── serve.mjs               HTTP server: /scrape, /crawl, /extract, /map, /health (~178 lines)
│   ├── serve-handlers.mjs  HTTP route handlers: handleScrape, handleCrawl, handleExtract, handleMap (~474 lines)
│   ├── serve-helpers.mjs   Auth, rate limiting, CORS, semaphore factory (~207 lines)
├── pagehaul.mjs            ESM entry: side-effect import of scrape.mjs for programmatic use
├── lib/
│   ├── cli-handlers.mjs    CLI command implementations (scrape, crawl, extract, map, serve) (~541 lines)
│   ├── admin-commands.mjs  Admin subcommands: doctor, config, completion, init (~146 lines)
│   ├── cli-utils.mjs       CLI utilities: log, logVerbose, logError (~69 lines)
│   ├── args.mjs            CLI argument parsing: parseArgs, printHelp, SUBCOMMANDS (~366 lines)
│   ├── engine.mjs          Shared tier engine: autoEscalate, TIER_ORDER, TIER_FETCH (~283 lines)
│   ├── fetch.mjs           HTTP tiers: fetchUltraLight, fetchLight + browser re-exports (~398 lines)
│   ├── browser.mjs         Browser tiers: launchBrowser, extractFromContext (~1,020 lines)
│   ├── browser-pool.mjs    Browser pool: createBrowserPool, closeBrowserPool (~177 lines)
│   ├── stealth.mjs         Browser stealth: canvas noise, WebGL randomization, navigator spoofing (~62 lines)
│   ├── scrape.mjs          Shared scrape orchestration: scrapeUrl (~34 lines)
│   ├── ssrf.mjs            SSRF protection: validateUrl, redactUrl, DNS cache (~402 lines)
│   ├── format.mjs          Output: async formatOutput (Readability → turndown → DOMPurify), worker thread dispatch (~783 lines)
│   ├── readability-worker.mjs  Worker thread: Readability extraction with 10s hard timeout (~15 lines)
│   ├── crawl.mjs           Best-first crawl engine: async generator, priority-scored frontier (~537 lines)
│   ├── extract.mjs         Structured CSS extraction (~377 lines)
│   ├── mcp.mjs             MCP server: JSON-RPC 2.0 over stdio, 4 tools (~561 lines)
│   ├── quality.mjs         Content quality: scoreContent, detectLoginWall (~195 lines)
│   ├── cache.mjs           Disk cache: LRU, SHA-256 keys (~150 lines)
│   ├── retry.mjs           Error classification: withRetry, rateLimit (~264 lines)
│   ├── detect.mjs          Browser detection: detectBrowsers, selectBrowser (~361 lines)
│   ├── config.mjs          Config loading: loadConfig, DEFAULTS (~105 lines)
│   ├── errors.mjs          PagehaulError: 28 machine-readable codes (~99 lines)
│   ├── robots.mjs          Robots.txt: fetchRobotsTxt, isAllowed (~228 lines)
│   ├── proxy.mjs           Proxy rotation: loadProxyList, createRotator (~255 lines)
│   ├── ua.mjs              User-Agent rotation: 40 real browser UAs (~61 lines)
│   ├── ad-blocklist.mjs    Ad/tracker blocking: 16k domains, O(depth) suffix matching (~51 lines)
│   ├── waf.mjs             WAF detection: 9 vendors (~95 lines)
│   ├── captcha.mjs         CAPTCHA detection: reCAPTCHA, hCaptcha, Turnstile (~44 lines)
│   ├── turnstile.mjs       Cloudflare Turnstile solver (~244 lines)
│   ├── session.mjs         Persistent browser sessions (~490 lines)
│   ├── xhr-capture.mjs     XHR/fetch response capture during browser-tier scraping (~64 lines)
│   ├── checkpoint.mjs      Crawl checkpoint save/restore (~144 lines)
│   ├── doctor.mjs          Environment diagnostics (~138 lines)
│   ├── completions.mjs     Shell completion generators: bash, zsh, fish (~132 lines)
│   ├── logger.mjs          Structured JSON logging with sanitization (~32 lines)
│   ├── metrics.mjs         Prometheus /metrics endpoint (~44 lines)
│   ├── constants.mjs       Shared constants: MAX_HOPS, MAX_BODY_SIZE (~4 lines)
│   ├── version.mjs         VERSION constant (~2 lines)
│   ├── index.mjs           Public API re-exports (~40 lines)
│   └── index.d.ts          TypeScript type declarations
├── tests/                  ~1,180 tests across unit, regression, adversarial, integration, security, compat, edge-cases, performance, reliability, E2E (+6 E2E with PAGEHAUL_E2E=1)
└── package.json
```

## 🔍 Component Details

### scrape.sh (Bash Wrapper)
- Sources `.env` file to set environment variables
- Changes to scraper directory
- Runs `node scrape.mjs "$@"` with all args passed through

### scrape.mjs (Entry Point — ~385 lines)
- **Subcommand dispatch**: Routes to admin subcommands (doctor, config, completion, init) or scrape pipeline
- **Config loading**: Merges config file defaults with CLI args (CLI always wins)
- **CLI parsing**: Delegates to `lib/args.mjs` — SUBCOMMANDS, DEPRECATED_FLAGS, KNOWN_FLAGS
- Imports from `lib/` modules — no scraping logic lives here

### lib/ssrf.mjs (Security Boundary)
- **validateUrl**: Blocks private IPs (RFC 1918, loopback, link-local, IPv6 ULA/link-local) and non-HTTP schemes before scraping
- **validateRedirectUrl**: Same checks after redirects in all tiers
- Regex-based: avoids adding npm `ip` dependency for Termux's limited ecosystem

### lib/quality.mjs (Decision Logic)
- **scoreContent**: Text density heuristic — ratio of non-link text to total body text, scaled 0-100
- **detectLoginWall**: Regex patterns against stripped HTML text (not raw HTML, to avoid false positives)
- **detectCaptcha** (via captcha.mjs): Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic CAPTCHA keywords
- **assessContentQuality**: Combines score + login wall + SPA detection + CAPTCHA detection → quality gate

### lib/fetch.mjs (Fetch Tiers)
- **fetchUltraLight** (Tier 0): impit (TLS-compatible HTTP), ~30MB RAM
- **fetchLight** (Tier 1): native fetch(), ~0MB RAM, for static HTML
- **launchScrape**: Shared browser launcher — lazy browser detection via `detect.mjs`. When Chromium detected: patchright-core (built-in stealth). When Firefox detected: patchright-core firefox
- **launchBrowser** (Tier 2–3): Unified browser entry with per-tier closures. Chromium + stealth (~200MB RAM) for balanced, Chromium full (~350MB RAM) for heavy. Firefox fallback via patchright-core (~150MB RAM). Blocks images/fonts/analytics in balanced tier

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
- **extractReadable**: Async — dispatches to `readability-worker.mjs` worker thread with 10s hard timeout (kills thread, not just rejects promise). Pre-clean strips cookie banners, popups, ads, nav
- **readability-worker.mjs**: Dedicated worker thread for Readability. Lazily initialized, `unref()`ed to not keep event loop alive. Auto-recreated on exit/error
- **cleanHtml**: Cheerio defense-in-depth — strips script/style/noscript/iframe/object/embed tags, on* handlers, javascript: URIs, data: URIs
- **htmlToMarkdown**: TurndownService singleton (module-level), strips data: URI links
- **formatOutput**: **Async** (returns `Promise<string>`). DOMPurify HTML sanitization, 5MB HTML size gate, CSS selector cap (200 chars), control-char stripping across all format paths

### lib/retry.mjs (Error Handling)
- **withRetry**: Classifies errors — SSL/DNS non-retryable, 429 exponential backoff, OOM bail, generic linear backoff
- **rateLimit**: 1.5s minimum interval between scrapes

### Content Pipeline
1. **Raw HTML** → from any tier
2. **Readability.js** (worker thread) → extracts article content (strips nav, ads, sidebars, comments). 10s hard timeout — thread killed on timeout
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

## 🔄 Data Flow

```
User runs: pagehaul scrape https://example.com --tier=auto --format=markdown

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
12. impit fetches https://example.com with retry (1 attempt)
13. Post-redirect SSRF check: validateRedirectUrl() on resolved URL
14. assessContentQuality() checks: content score >= 40, no login wall, no CAPTCHA, real body content
15. If CAPTCHA detected: log and break (escalation won't help)
16. If quality gate passes: proceed. If not: escalate to light → balanced → heavy
17. Balanced/heavy tiers: Chromium + stealth (or Firefox via patchright-core), random UA, custom headers, proxy rotated
18. Pass raw HTML through Readability → clean article HTML
19. Pass clean HTML through Turndown → Markdown
20. Link footer: deduplicate + resolve all hrefs against base URL
21. Token budget truncation (if SCRAPER_MAX_TOKENS set)
22. Write to cache (LRU eviction at 100 entries)
23. Write to stdout (and optionally to file via --out)
```

## 📦 Dependencies

| Package | Version | Purpose | License |
|---------|---------|---------|---------|
| impit | 0.14.3 | TLS-compatible HTTP client | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
| patchright-core | 1.61.1 | Playwright fork with built-in Chromium stealth | ![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat) |
| cheerio | ^1.2.0 | HTML parsing for content extraction | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
| @mozilla/readability | ^0.6.0 | Article content extraction | ![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat) |
| turndown | ^7.2.4 | HTML-to-Markdown conversion | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
| dompurify | ^3.4.12 | XSS sanitization for HTML output | ![MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-orange?style=flat) |
| happy-dom | 20.11.1 | DOM implementation for DOMPurify | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
| undici | ^7.19.0 | HTTP client (DNS resolution in light tier) | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
