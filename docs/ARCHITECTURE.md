# Architecture — pagehaul

## 📐 Overview

```
scrape.mjs (CLI entry — subcommand dispatch, config, batch)
                                                               serve.mjs (HTTP entry — /scrape, /crawl, /extract, /map)
                                                                       src/lib/mcp.mjs (MCP JSON-RPC 2.0 over stdio)
                    \                                                                             /
                     \                                                                           /
                      v                                                                         v
                           scrapeUrl (src/lib/scrape.mjs)
             • SSRF validateUrl / validateRedirectUrl on every link (fail-closed)
             • robots.txt + ai.txt check (default on)
             • autoEscalate → fetch.mjs (ultralight: impit; light: fetch)
                                or browser.mjs (balanced: Chromium+fingerprint coherence; heavy: Chromium full;
                                                 Firefox fallback via patchright-core)
             • WAF detection on body
             • formatOutput: extractReadable → cheerio cleanHtml (XSS) → turndown → output
             • assessFinalOutput outcome gate (format-aware: exit code independent of output format)
                      │
                      v
              stdout / --out file / JSON-RPC result
              (MCP frames untrusted external data: [BEGIN-<nonce>] ... --END-<nonce>--)
```

## 📂 Module Structure

Selected modules (line counts current as of 2026-12-05; run `wc -l src/lib/*.mjs` for the full list):

```
src/
├── scrape.mjs              CLI entry: subcommand dispatch, config loading, batch mode (~578 lines)
├── serve.mjs               HTTP server: /scrape, /crawl, /extract, /map, /health (~344 lines)
│   ├── serve-handlers.mjs  barrel shim re-exporting serve-route-handlers.mjs + serve-handler-helpers.mjs (~13 lines); split keeps each half under the 800-line ceiling (route handlers ~620 lines, helpers ~243 lines)
│   ├── serve-helpers.mjs   Auth, rate limiting, CORS, semaphore factory (~243 lines)
├── lib/
│   ├── cli-handlers.mjs    CLI command barrel (~25 lines): cli-scrape.mjs (~549 lines) + cli-crawl.mjs (~138 lines) + cli-server.mjs (~163 lines)
│   ├── admin-commands.mjs  Admin subcommands: doctor, config, completion, init (~412 lines)
│   ├── cli-utils.mjs       CLI utilities: log, logVerbose, logError (~88 lines)
│   ├── args.mjs            CLI argument parsing: parseArgs, printHelp, SUBCOMMANDS (~484 lines)
│   ├── tier-decision.mjs   Tier engine barrel (~25 lines): autoEscalate, TIER_FETCH → tier-walk.mjs (~595 lines); assessFinalOutput → outcome-gate.mjs (~300 lines)
│   ├── tier-walk.mjs       Tier walk/escalation loop: autoEscalate (quality gate per tier, early break on CAPTCHA/login wall, tierCap), validateTierHint, getRetryCount (2× HTTP / 1× browser), resolveTier, TIER_FETCH (~595 lines)
│   ├── outcome-gate.mjs    Format-aware outcome gate: assessFinalOutput — JSON scores parsed content field, HTML scores tag-stripped text, other formats raw (~300 lines)
│   ├── fetch.mjs           HTTP tiers: fetchUltraLight, fetchLight + browser re-exports (~326 lines)
│   ├── browser.mjs         Browser tiers barrel: re-exports browser-launch + browser-extract (~192 lines)
│   ├── browser-pool.mjs    Browser pool: createBrowserPool, closeBrowserPool (~368 lines)
│   ├── scrape.mjs          Shared scrape orchestration: scrapeUrl (~157 lines)
│   ├── ssrf.mjs            SSRF protection: validateUrl, redactUrl, DNS cache (~782 lines)
│   ├── format.mjs          Format barrel (~30 lines): format-pipeline.mjs (~754 lines) + format-workers.mjs (~95 lines) — extractReadable, cleanHtml, htmlToMarkdown, formatOutput
│   ├── format-pipeline.mjs Readability → turndown → output formatter, 500KB HTML size gate, CSS selector cap (~754 lines)
│   ├── format-tables.mjs   HTML table extraction: extractTables, _tableNestingDepth, MAX_TABLE_DEPTH (~103 lines)
│   ├── format-workers.mjs  Readability worker thread, 10s hard timeout, unref()ed (~95 lines)
│   ├── readability-worker.mjs  Worker thread: Readability extraction with 10s hard timeout (~24 lines)
│   ├── crawl.mjs           Best-first crawl engine: async generator, priority-scored frontier (~639 lines)
│   ├── extract.mjs         Structured CSS extraction (~358 lines)
│   ├── mcp.mjs             MCP barrel + entry point (~57 lines, argv[1] guard so tests can import safely): mcp-protocol.mjs (~183 lines) + mcp-tools.mjs (~10 lines) + mcp-stream.mjs (~93 lines); 6 tools (scrape, crawl, extract, map, watch, bulk_scrape)
│   ├── mcp-protocol.mjs    JSON-RPC 2.0 handling: handleRequest, _withTimeout, _frameContent, _truncateJsonFields, _structuralTruncateJson, getMcpMetricsSnapshot (~183 lines)
│   ├── mcp-tools.mjs       Tool registry barrel: re-exports mcp-tool-defs.mjs + mcp-tool-handlers.mjs (~10 lines)
│   ├── mcp-stream.mjs      Stdio transport: startStdioTransport (~93 lines)
│   ├── quality.mjs         Content quality: scoreContent, detectLoginWall (~454 lines)
│   ├── cache.mjs           Disk cache: LRU, SHA-256 keys (~146 lines)
│   ├── retry.mjs           Error classification: withRetry, rateLimit (~305 lines)
│   ├── detect.mjs          Browser detection: detectBrowsers, selectBrowser (~368 lines)
│   ├── config.mjs          Config loading: loadConfig, DEFAULTS (~146 lines)
│   ├── errors.mjs          PagehaulError: 63 machine-readable codes
│   ├── robots.mjs          Robots.txt: fetchRobotsTxt, isAllowed (~617 lines)
│   ├── proxy.mjs           Proxy rotation: loadProxyList, createRotator (~267 lines)
│   ├── ua.mjs              User-Agent rotation: 32 real browser UAs (~114 lines)
│   ├── ad-blocklist.mjs    Ad/tracker blocking: matches a user-supplied hosts file, O(depth) suffix matching (~109 lines)
│   ├── waf.mjs             WAF detection: 9 vendors (~97 lines)
│   ├── captcha.mjs         CAPTCHA detection: reCAPTCHA, hCaptcha, Turnstile (~64 lines)
│   ├── session.mjs         Persistent browser sessions (~503 lines)
│   ├── xhr-capture.mjs     XHR/fetch response capture during browser-tier scraping (~64 lines)
│   ├── cdp.mjs             Chrome DevTools Protocol connection (~123 lines)
│   ├── bulk.mjs            Bulk scrape: sequential multi-URL processing (~142 lines)
│   ├── watch.mjs           Content change detection: hash-based diff (~194 lines)
│   ├── doh.mjs             DNS-over-HTTPS resolution (~67 lines)
│   ├── lazy-deps.mjs       Shared lazy loaders: cheerio (~64 lines)
│   ├── checkpoint.mjs      Crawl checkpoint save/restore (~167 lines)
│   ├── doctor.mjs          Environment diagnostics (~208 lines)
│   ├── completions.mjs     Shell completion generators: bash, zsh, fish (~129 lines)
│   ├── logger.mjs          Structured JSON logging with sanitization (~97 lines)
│   ├── metrics.mjs         Prometheus /metrics endpoint (~71 lines)
│   ├── constants.mjs       Shared constants + normalizeTimeout (~97 lines)
│   ├── version.mjs         VERSION constant (~2 lines)
│   ├── index.mjs           Public API re-exports (~49 lines)
│   └── index.d.ts          TypeScript type declarations (~495 lines)
├── tests/                  ~2,964 tests across unit, regression, adversarial, integration, security, compat, edge-cases, performance, reliability, E2E (PAGEHAUL_E2E=1 enables live-network E2E tests)
└── package.json
```

## 🔍 Component Details

### scrape.mjs (Entry Point — ~447 lines)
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
- **fetchUltraLight** (Tier 0): impit (TLS-compatible HTTP, browser TLS fingerprint), ~94MB RAM
- **fetchLight** (Tier 1): native fetch(), ~92MB RAM, for static HTML
- **launchScrape**: Shared browser launcher — lazy browser detection via `detect.mjs`. When Chromium detected: patchright-core (built-in fingerprint coherence). When Firefox detected: patchright-core firefox
- **launchBrowser** (Tier 2–3): Unified browser entry with per-tier closures. Chromium + fingerprint coherence (~587MB RAM) for balanced, Chromium full (~598MB RAM) for heavy. Firefox fallback via patchright-core (not separately measured). Blocks images/fonts/analytics in balanced tier

### lib/tier-decision.mjs (Shared Tier Engine — barrel)

- **tier-walk.mjs**: tier walk/escalation loop — `autoEscalate` tries tiers in order (ultralight → light → balanced → heavy), checks the quality gate at each step, breaks early on CAPTCHA or login wall detection, enforces tierCap when set; also `validateTierHint`, `getRetryCount` (2× HTTP / 1× browser), `resolveTier`, `TIER_FETCH` (maps tier names to fetch functions in fetch.mjs).
- **outcome-gate.mjs**: `assessFinalOutput` — format-aware quality gate: JSON output scores the parsed `content` field, HTML output scores tag-stripped text, everything else scores raw, so the exit code does not depend on the output format. Called at 3 chokepoints: scrape.mjs:131, cli-scrape.mjs:241, cli-scrape.mjs:435.
- Acyclic import graph: tier-decision(barrel) ← tier-walk ← quality/captcha/waf/retry/ssrf/errors/strategy-advisor/robots/constants; tier-decision(barrel) ← outcome-gate ← tier-walk (_visibleText) ← quality/waf/constants. Neither leaf imports the barrel.

### lib/detect.mjs (Browser Detection)
- **detectBrowsers**: Scans PATH (Linux: `which`) and `/Applications/` (macOS) for Chromium, Chrome, Firefox, Edge. Results cached after first call.
- **selectBrowser**: Returns best browser based on `PAGEHAUL_BROWSER` env var, `--browser` flag, or auto-detection preference order (Chrome > Chromium > Edge > Firefox)
- **formatBrowserList**: Formats detected browsers for installer display
- **printBrowserInfo**: Shows detected browser at startup with fingerprint-coherence compatibility info

### lib/robots.mjs (Robots.txt Compliance)
- **fetchRobotsTxt**: Fetches and parses robots.txt (cached per domain). Default-on; use `--no-check-robots` to opt out
- **isAllowed**: Checks if a URL is allowed by robots.txt rules

### lib/format.mjs (Content Processing)
- **extractReadable**: Async — dispatches to `readability-worker.mjs` worker thread with 10s hard timeout (kills thread, not just rejects promise). Pre-clean strips cookie banners, popups, ads, nav
- **readability-worker.mjs**: Dedicated worker thread for Readability. Lazily initialized, `unref()`ed to not keep event loop alive. Auto-recreated on exit/error
- **cleanHtml**: Cheerio defense-in-depth — strips script/style/noscript/iframe/object/embed tags, on* handlers, javascript: URIs, data: URIs
- **htmlToMarkdown**: TurndownService singleton (module-level), strips data: URI links
- **formatOutput**: **Async** (returns `Promise<string>`). Cheerio cleanHtml XSS sanitization, 500KB HTML size gate, CSS selector cap (200 chars), control-char stripping across all format paths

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

1. scrape.mjs loads config file (cwd → ~/.scrape/config.json), merges with CLI args
2. If --browser flag: set PAGEHAUL_BROWSER env var, reset detection cache
4. Browser detection: detectBrowsers() scans PATH/Applications for Chromium/Chrome/Firefox/Edge (cached)
5. Print browser info at startup (detected browser, fingerprint-coherence status)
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
17. Balanced/heavy tiers: Chromium + fingerprint coherence (or Firefox via patchright-core), random UA, custom headers, proxy rotated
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
| impit | 0.14.12 | TLS-compatible HTTP client | ![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat) |
| patchright-core | 1.66.1 | Playwright fork with built-in Chromium fingerprint coherence | ![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat) |
| cheerio | ^1.2.0 | HTML parsing for content extraction | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
| @mozilla/readability | ^0.6.0 | Article content extraction | ![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat) |
| turndown | ^7.2.4 | HTML-to-Markdown conversion | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
| patchright | 1.66.1 | Browser automation with built-in fingerprint coherence (Chromium + Firefox) | ![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat) |
| happy-dom | 21.0.4 | DOM implementation (no longer used for XSS sanitization) | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |
| undici | 7.30.5 | HTTP client (DNS resolution in light tier) | ![MIT](https://img.shields.io/badge/license-MIT-green?style=flat) |

`src/package.json` is the single source of truth for these versions.
