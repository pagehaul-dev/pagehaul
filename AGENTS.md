# AGENTS.md — pagehaul

<!-- AUTO-MANAGED: project-overview -->
## Project Overview

Lightweight web scraper CLI built for AI agents and servers, with 4-tier auto-escalation and LLM-friendly Markdown/HTML/JSON output. Runs on a $5 VPS, laptop, or Android/Termux (2.7GB RAM min). Anti-detection (impit TLS fingerprint + stealth plugin), CAPTCHA detection, cookie consent banner detection (9 CMP providers), proxy rotation with automatic fallback (HTTP tiers retry without proxy on proxy failure), SSRF protection via DNS resolution + CIDR blocking with per-hop redirect validation (OWASP May 2025), DOMPurify HTML sanitization. Shared tier engine (`engine.mjs`) extracted from CLI + server entry points — SPA auto-skip skips wasted HTTP-tier roundtrips, CAPTCHA stop prevents pointless escalation. Signal handling via AbortController for clean browser shutdown on SIGINT/SIGTERM. Includes RAM benchmark harness (`benchmark/bench.mjs`) for per-tier memory (RSS) and timing measurement. Auto-detects installed browsers (Chrome, Chromium, Firefox, Edge) with Firefox as a lighter alternative. `--browser` flag for explicit browser selection (auto|chromium|chrome|firefox|edge). Includes HTTP server mode (`pagehaul serve` or `scrape serve`) for AI agents with rate limiting and concurrency semaphore, and MCP server mode (Model Context Protocol) over stdio for LLM agent integration. MIT license, 10 npm dependencies, ~10-50MB idle (HTTP tiers handle 70% of pages, no browser needed). Install with one command (`curl | bash`), use `pagehaul` as the CLI name. Profiles: full (all 4 tiers, browser required) and lite (HTTP-only, no browser).
<!-- /AUTO-MANAGED: project-overview -->

## Stack

| Layer | Tech |
|-------|------|
| Runtime | Node.js (ES modules, `.mjs`) |
| HTTP | impit (TLS fingerprint impersonation, replaces got-scraping), native fetch() |
| Browser | puppeteer-extra + stealth plugin (primary), playwright-core (fallback) |
| HTML | happy-dom (DOMPurify + Readability DOM backend, replaces jsdom), cheerio (cleanup), @mozilla/readability (article extraction) |
| Sanitization | DOMPurify (cure53, XSS prevention — on* handlers, javascript: URIs, DOM clobbering, mXSS) |
| Markdown | turndown (HTML → Markdown) |
| Shell | Bash (wrapper scripts, installer) |

<!-- AUTO-MANAGED: architecture -->
## Architecture

Three entry points sharing the same library pipeline:

```
CLI: scrape.sh → scrape.mjs → [Config] → [SSRF Check] → [Rate Limit] → [Cache Check] → [Tier 0..3] → [Captcha Detect] → [Content Quality] → [formatOutput] → [Cache Write] → stdout
CLI batch (pooled): scrape.sh → scrape.mjs → [Config] → [SSRF Check] → [Browser Pool → extractFromContext (per URL)] → [formatOutput] → stdout
CLI crawl: scrape.sh → scrape.mjs --crawl → [crawl.mjs BFS] → [validateUrl per link] → [fetchLight→fetchUltraLight per page] → [JSONL per page to stdout]
HTTP: scrape serve / node serve.mjs → [/scrape] parseQuery/SSRF/RateLimit/Cache/Tiers/formatOutput → JSON, [/extract] parseQuery/SSRF/Cache/fetchLight→fetchUltraLight fallback/extractStructured → JSON (separate cache key), [/crawl] parseQuery/SSRF/RateLimit/crawl.mjs BFS → streaming JSONL (chunked transfer), [/health /]
MCP: node lib/mcp.mjs → [handleRequest] → [tools/list (4 tools: scrape, crawl, extract, map)] → [tools/call] → scrape (via scrapeUrl, per-handler SSRF validate), crawl (via crawl.mjs BFS, maxPages capped 200, maxDepth capped 10, delay+checkRobots options), extract (via extractStructured + spec validation, per-handler SSRF validate, error log on light failure), map (via fetchSitemap + per-handler SSRF validate on input + per-URL) → JSON-RPC response over stdout
```

- **Config**: `scrape.config.json` in cwd or `~/.scrape/config.json` (CLI always wins); `scrape.config.json.example` ships with the repo as a documented template

- **Tier 0** (ultralight / Instant): impit (replaces got-scraping), ~30MB, 20s timeout. Proxy fallback: retries without proxy on proxy failure.
- **Tier 1** (light / Light): native fetch(), ~0MB, 15s timeout. Proxy fallback: retries without proxy on proxy failure. Native markdown detection via `Accept: text/markdown` header.
- **Tier 2** (balanced / Medium): Chromium + stealth, ~200MB, blocks images/fonts/analytics. Firefox via playwright-core (~150MB) when detected/selected.
- **Tier 3** (heavy / Heavy): Chromium full, ~350MB, networkidle wait
- **Auto mode**: tries tiers in order, escalates on quality failure. SPA detected by HTTP tier skips remaining HTTP tiers and jumps to first browser tier (balanced). CAPTCHA detection stops escalation immediately. Browser detection is lazy (first scrape call, not module import) so CLI flags can override before detection runs.

- **Anti-detection**: 40 real browser UAs (ua.mjs), impit TLS/header randomization/impersonation (JA4+), puppeteer-extra stealth plugin, rebrowser-patches (CDP detection fix, Chromium only), --no-rotate-ua to disable per-request UA rotation
- **Safety**: SSRF validation pre/post redirect with per-hop DNS resolution + net.Blocklist CIDR blocking (ssrf.mjs, OWASP May 2025), CAPTCHA detection (captcha.mjs), opt-in robots.txt compliance via --check-robots (robots.mjs), sitemap.xml fetch mode (--sitemap)
- **Proxy**: Round-robin proxy rotation from file (--proxy-list), HTTP(S) proxy (--proxy), automatic proxy fallback for HTTP tiers (retry without proxy on connection failure)
- **Quality**: Text density heuristic 0-100 (threshold 40), login wall + paywall detection, cookie consent banner detection (9 CMP providers: OneTrust, CookieBot, Osano, TrustArc, Quantcast, Didomi, Complianz, Cookie Consent by Insites, Cookie Law Info), SPA pattern recognition
- **Output**: DOMPurify HTML sanitization (cure53), Mozilla Readability extraction (with pre-clean that strips cookie banners, popups, modals, ads, nav, and scripts before extraction), turndown HTML->Markdown, token budget (SCRAPER_MAX_TOKENS), optional screenshot (--screenshot), CSS selector extraction (--selector), metadata extraction (JSON-LD/OpenGraph/Twitter Card), table extraction
- **Extraction** (Plan 06): Multi-field CSS extraction via --extract spec (field=selector|attr format, max 37 keys, max depth 5). extractStructured() in extract.mjs returns JSON with source attribution. Bypasses scrapeUrl() — fetches HTML directly via fetchLight + validateUrl.
- **Crawl** (Plan 06, DONE): BFS deep crawl via --crawl, --crawl-depth, --crawl-max-pages. crawl() async generator in crawl.mjs yields {url, html, depth, links} raw HTML. HTTP tiers only (no browser). SSRF validation on every discovered link before BFS queue entry AND SSRF-blocked URLs filtered from links array before yielding. Rate-limited (default 1000ms delay), same-domain by default. 231/231 tests pass.
- **Browser pool** (Plan 06): createBrowserPool()/closeBrowserPool() in fetch.mjs for batch mode. Reuses one Chromium with incognito contexts (~250MB peak vs N*200MB), bypasses launchScrape() entirely. Pool path in runBatch() for balanced/heavy tiers when no proxy rotator is active. extractFromContext() factored out of launchScrape() for pool reuse. Signal handler calls closeBrowserPool() before triggerShutdown(). Pool restart TTL + mutex prevents concurrent close/restart races when URLs finish near-simultaneously.
<!-- /AUTO-MANAGED: architecture -->

<!-- AUTO-MANAGED: key-files -->
## Key Files

| File | Purpose |
|------|---------|
| `src/scrape.mjs` | Entry point: CLI, dispatch, auto-scrape, batch, sitemap, serve subcommand, extract sub-mode, crawl sub-mode (exports parseArgs/setVerbosity/TIER_ORDER, delegates tier logic to engine.mjs, dynamic imports for serve.mjs + robots.mjs). Features: --version flag, --quiet/--verbose verbosity, --check-robots, --tierCap enforcement, --crawl/--crawl-depth/--crawl-max-pages flags (BFS deep crawl via crawl.mjs, JSONL per page to stdout), --extract flag (structured extraction via fetchLight->fetchUltraLight fallback, separate 'extract' cache key, no browser), improved arg parsing (split on first =, enabling --extract=title=h1|text), clig.dev-compliant 100ms status print before browser launch, SPA skip in auto mode, batch mode browser pool integration (createBrowserPool -> extractFromContext per URL -> closeBrowserPool in finally), signal handling (closeBrowserPool before triggerShutdown + 10s force-exit pkill safety net, double-trigger guard), process.exit replaced with thrown Error for unknown tier, --help examples-first layout per clig.dev |
| `src/serve.mjs` | HTTP server: startServer, handleRequest, parseScrapeQuery, parseQuery, addCors, scrapeUrl, VERSION, checkRateLimit, RATE_MAX, acquire, release, MAX_CONCURRENT (~345 lines, SSRF validation centralised in scrapeUrl shared with MCP entry point, rate limit 30/min per-IP, concurrency semaphore max 2, delegates tier logic to engine.mjs, default bind 127.0.0.1). Routes: /scrape (full tier pipeline), /crawl (crawl.mjs BFS via streaming JSONL chunked transfer, rate limit + semaphore enforced), /extract (structured extraction via fetchLight→fetchUltraLight fallback + extractStructured, separate cache key, no rate limit/semaphore — HTTP-only, no browser OOM risk), /health, /. |
| `src/lib/mcp.mjs` | MCP server: handleRequest, TOOLS (~300 lines after Plan 06 expansion to 4 tools: scrape, crawl, extract, map. Model Context Protocol over stdio transport, JSON-RPC 2.0 methods: initialize, tools/list, tools/call, notifications/initialized. Crawl tool wraps crawl.mjs async generator, extract tool wraps extractStructured with direct fetchLight (not scrapeUrl), map tool wraps fetchSitemap with SSRF validation on every discovered URL. All tools have outputSchema annotations.) |
| `src/lib/detect.mjs` | Browser detection: detectBrowsers, selectBrowser, formatBrowserList, printBrowserInfo (Chrome/Chromium/Firefox/Edge) |
| `src/lib/ssrf.mjs` | SSRF protection: validateUrl (DNS resolution + DNS result cache 5s TTL + 2s failure TTL, LRU-100 + net.BlockList CIDR blocking per OWASP May 2025, TOCTOU mitigation, fail-closed, IPv6 ULA fc00::/7, IPv4-mapped IPv6 decode), validateFinalUrl, clearDnsCache |
| `src/lib/quality.mjs` | Content quality: scoreContent, detectLoginWall, detectCookieBanner (9 CMP providers: OneTrust, CookieBot, Osano, TrustArc, Quantcast, Didomi, Complianz, Cookie Consent by Insites, Cookie Law Info), assessContentQuality (incl CAPTCHA, SPA pattern detection) |
| `src/lib/cache.mjs` | Disk cache: getCacheKey, cacheRead, cacheWrite (LRU, 100 entries) |
| `src/lib/crawl.mjs` | BFS crawl engine (Task 7, DONE): crawl() async generator yields {url, html, depth, links} raw HTML. SSRF validation on every discovered link before BFS queue entry (defense-in-depth) AND SSRF-blocked URLs filtered from links array before yielding (fix ee1a966). HTTP tiers only (no browser, fetchLight→fetchUltraLight fallback). Same-domain scoping, delay-based rate limiting (default 1000ms). Wired into CLI (--crawl), HTTP (/crawl streaming JSONL), and MCP (crawl tool). 231/231 tests pass. |
| `src/lib/extract.mjs` | Structured extraction (Plan 06): parseExtractSpec() parses field=selector|attr specs, extractStructured() runs multi-field CSS extraction via cheerio with source attribution (selector path + offset). Max 37 fields, max depth 5. Fetches HTML directly via fetchLight + validateUrl (NOT via scrapeUrl). |
| `src/lib/fetch.mjs` | All 4 tiers: fetchUltraLight (impit, per-hop SSRF via manual redirect loop, proxy fallback), fetchLight (native fetch, per-hop SSRF via manual redirect loop, proxy fallback), scrapeBalanced, scrapeHeavy, launchScrape (lazy browser detection, Firefox engine support via playwright-core, undici ProxyAgent for native fetch, AbortController signal for SIGINT/SIGTERM clean shutdown). Plan 06 additions: impit, rebrowser-patches CDP fix (Chromium only), native markdown detection via Accept: text/markdown header + \x00MD: prefix marker, _buildBrowserEngines() refactor, extractFromContext() for shared extraction, createBrowserPool()/closeBrowserPool() with borrow/return/close lifecycle and restart TTL + mutex fix, BALANCED_BLOCK_PATTERNS/HEAVY_BLOCK_PATTERNS exports for pool path. |
| `src/lib/format.mjs` | Output: DOMPurify sanitization (cure53, XSS prevention — strips on* handlers, javascript: URIs, DOM clobbering, mXSS), happy-dom replaces jsdom (~30-50% memory reduction), extractReadable (pre-clean strips cookie banners/popups/modals/ads/nav before Readability), htmlToMarkdown, cleanHtml (defense-in-depth: cheerio strips on* handlers + javascript: URIs that DOMPurify misses with happy-dom backend), formatOutput, extractTables (structured CSV output), addLinkFooter, extractMetadata (JSON-LD, OpenGraph, Twitter Card). Readability fallback returns cleaned HTML (not flat text) preserving headings/lists/links |
| `src/lib/retry.mjs` | Error handling: withRetry (SSL/rate-limit/OOM classification), rateLimit |
| `src/lib/config.mjs` | Config file loading: loadConfig (cwd + ~/.scrape/config.json, defaults incl browser:'auto') |
| `src/lib/engine.mjs` | Shared tier engine: TIER_ORDER, TIER_FETCH, autoEscalate (extracted from scrape.mjs and serve.mjs). SPA auto-skip (HTTP tiers jump to browser tier). CAPTCHA detection stops escalation. Retry counts: 1 for HTTP tiers, 2 for browser tiers |
| `src/lib/captcha.mjs` | CAPTCHA detection: reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic |
| `src/lib/proxy.mjs` | Proxy rotation: loadProxyList, createRotator (round-robin from file) |
| `src/lib/robots.mjs` | Robots.txt compliance: fetchRobotsTxt, isAllowed |
| `src/lib/ua.mjs` | User-Agent rotation: randomUA, getUAs (40 real browser UAs) |
| `src/eslint.config.mjs` | ESLint flat config: @eslint/js + globals, targets .mjs with Node globals, rules (eqeqeq, prefer-const, no-var, no-redeclare), ignores node_modules/.cache/tests |
| `src/.prettierrc` | Prettier config: singleQuote, trailingComma all, printWidth 100, tabWidth 2 |
| `src/tests/scrape.test.mjs` | Core unit tests: SSRF incl IPv4-mapped IPv6 + extended ranges (CGNAT/docs/bench/multicast/reserved) + deprecated fec0::, login wall, cookie banner (9 CMP), content scoring, quality gate, cache keys, HTML cleaning (XSS on* handler + javascript: URI strip), markdown conversion, CLI parsing (all flags), UA, proxy, robots, CAPTCHA, URL normalization, metadata extraction, table extraction, structured extraction (parseExtractSpec 13 cases + extractStructured with charset), autoEscalate (quality pass, escalation, CAPTCHA stop, login wall, SPA skip, all-fail, maxTierIdx), proxy redaction |
| `src/tests/serve.test.mjs` | Server unit tests: parseScrapeQuery (12 cases incl defaults, SSRF urls pass through), parseQuery, addCors, rate limiting (3 cases), concurrency semaphore |
| `src/tests/engine.test.mjs` | Tier engine tests: autoEscalate using mock.module (Node 22+), coverage of quality gate pass, escalation on failure, CAPTCHA detection stop, login wall escalation, SPA skip to browser tier, all-tiers-fail error, maxTierIdx respect, log callback, balanced lower quality bar |
| `src/tests/retry.test.mjs` | Retry + rate limit tests: error classification (SSL/OOM/429), backoff, timing |
| `src/tests/cache.test.mjs` | Cache tests: read/write round-trip, TTL expiry, LRU eviction |
| `src/tests/format.test.mjs` | Output formatter tests: markdown/html/json, selector, front matter, link dedup, Readability extraction, HTML/cookie banner cleaning |
| `src/tests/proxy-fallback.test.mjs` | Proxy fallback tests: impit mock, retry without proxy on failure, throw on dual failure, direct success |
| `src/tests/robots-extra.test.mjs` | Sitemap fetch tests: XML parsing, error handling |
| `src/tests/detect.test.mjs` | Browser detection tests: PATH/macOS/env overrides, version parsing, selectBrowser preference |
| `src/tests/mcp.test.mjs` | MCP server tests: tools/list schema, initialize handshake, tools/call error handling (unknown tool, missing URL, SSRF-blocked URL, invalid URL), notifications, unknown methods |
| `src/tests/crawl.test.mjs` | Crawl engine tests (Plan 07, NEW): 13 test cases covering basic BFS flow, depth/pages limits, dedup, same-domain filtering, relative URL resolution, empty pages, fetch failure fallback, SSRF-filtered links, robots.txt blocking |
| `src/tests/setup-mocks.mjs` | Shared mock declarations with setupMocks()/teardownMocks() pattern (refactored from module-scope mock.module to prevent cross-test leaks) |
| `src/package.json` | Dependencies (8 runtime + 4 dev), scripts (test/lint/format) |
| `ARCHITECTURE.md` | Full architecture doc: module structure, data flow, content pipeline, deps |
| `QUICKSTART.md` | 10-step quick start guide: install → first scrape → HTTP server |
| `README.md` | Project overview: VPS/agent-first positioning, features, tiers (RAM shown as measured ranges: ~10-50MB idle, ~30-50MB ultralight), output formats, config documentation with key reference table, AI agent integration (MCP + HTTP), competitive comparison (pagehaul vs crawl4ai vs firecrawl), deploy-anywhere architecture |
| `CHANGELOG.md` | Version history with detailed per-release Added/Changed/Fixed entries |
| `CONTRIBUTING.md` | Contribution guide: fork workflow, commit conventions, PR checklist, testing instructions |
| `FAQ.md` | Frequently asked questions: install, usage, performance, security, comparison |
| `TESTING.md` | Full test matrix: functional (TF-*), error recovery (ER-*), content quality (CQ-*), performance (PT-*), security (ST-*), server (SV-*) tests, cross-device matrix, quality targets/benchmarks |
| `scripts/scrape.sh` | Bash wrapper (sources .env, delegates to scrape.mjs) |
| `scripts/patch-playwright.sh` | Patches playwright-core for Android platform detection |
| `scrape.config.json.example` | Documented config template with all 13 keys and defaults (tier, format, timeout, waitUntil, proxy, concurrency, tierCap, noCache, noRateLimit, verbose, quiet, headers, browser); ships with the repo for `cp scrape.config.json.example scrape.config.json` workflow |
| `scripts/update.sh` | Updates dependencies and re-applies patches |
| `benchmark/bench.mjs` | RAM benchmark harness: measures per-tier RSS + timing against real URLs, outputs markdown table, uses process.memoryUsage() + CDP Performance.getMetrics |
| `install.sh` | Cross-platform installer: full/lite profiles, RAM detection (recomends lite under 4GB), browser auto-detection (Chrome/Chromium/Firefox/Edge/macOS), smart sudo (never on Termux, only for apt install chromium-browser), --dry-run/--yes/--help flags, RECOMMENDED_PROFILE override via PROFILE env var |
| `.superpowers/sdd/task-6-report.md` | Task 6 completion report: structured extraction module. Status DONE. Confirms 159/159 scrape+serve tests pass, scope boundaries (no LLM, no XPath, no MCP changes). |
| `.superpowers/sdd/task-7-report.md` | Task 7 completion report: BFS deep crawl mode. Status DONE. Confirms 231/231 tests pass, scope boundaries (sequential only, no browser tiers, no persistent state, returns raw HTML). |
| `.superpowers/sdd/task-8-report.md` | Task 8 completion report: MCP server expanded to 4 tools (scrape, crawl, extract, map) with outputSchema annotations, lazy dynamic imports, stdio transport guard, SSRF validation on map tool input URL. Status DONE. Commits 44da88e..c279c8c. Confirms 263 tests pass across 9 test files. |
| `.superpowers/sdd/task-9-report.md` | Task 9 completion report: README repositioned for VPS/agent-first. Status DONE. Commit e4aff81. Confirms 263 tests pass, gitleaks clean, README only (40 insertions, 23 deletions). |
| `.superpowers/sdd/progress.md` | Progress ledger: tracks all 9 Plan 06 tasks with commit hashes and review status. All tasks marked complete. |
| `SECURITY.md` | Security policy: threat model, mitigations (SSRF, Chromium), dependency audit, known limitations |
| `.env.example` | Env vars: PLAYWRIGHT_BROWSERS_PATH=0, CHROMIUM_PATH (optional), PAGEHAUL_BROWSER, NODE_OPTIONS=512MB, NODE_ENV=production, PAGEHAUL_PORT=7717 |
| `TODO.md` | Pending tasks: section 0 (all 8 launch blockers DONE), section 1 (all items DONE except RAM ranges, config docs+XDG, playwright-core patch), section 2 (research-backed items — R2 confirmed/changed), section 7 (Priorities: repositioning, crawl mode, structured extraction, MCP upgrade, browser pool DONE — remaining ~1 day). Audit report at `docs/plans/05-audit-report.md`. Active plan: `docs/plans/07-audit-fixes.md` (Plan 07 — fix all 33 audit findings, 12 tasks across 4 phases). Updated 2026-07-06 |
| `RESEARCH-PROMPT.md` | Deep research prompt for agents: 9 topics (competitors, browser automation, content quality, security hardening, CLI best practices, platform compat, benchmarks, docs/positioning, dependency/versioning), 5-10 research loops per topic with methodology, cites, and deliverables |
| `docs/research/RECURRING-RESEARCH.md` | Bi-weekly recurring research sweep: delta checks across 9 topics, quick sweep (30 min) and full run workflows, delta report format for round-N/ files, archive management. Next run: 2026-07-08. |
| `docs/research/ROUND-2-PROMPT.md` | Round-2 research prompt using crawl4ai for web fetching. Same 9 topics + council consultation, with verification/challenge/deepen focus. Compares round-1 vs round-2 findings. |
| `docs/research/round-1/` | Round-1 research archive: 10 files (01-competitor-analysis through 10-council-consultation), 330KB. Uses WebSearch/WebFetch. Findings provisional until round-2 verification. |
| `docs/research/round-2/03-content-quality.md` | Round-2 content quality deep-dive: defuddle v0.19.0 evaluation (not a drop-in replacement, best as optional alternative for browser tiers), Readability v0.6.0 + turndown v7.2.4 confirmed as correct pipeline, node-html-markdown v2.0.0 (no meaningful change since R1), Jina Reader comparison. Corrects R1 errors: node-html-markdown stars (264 actual vs 1.6k claimed), defuddle external DOM requirement not flagged. All 15 R1 recommendations still valid; R1#11 (defuddle as replacement) updated. |
| `docs/research/round-2/04-security-hardening.md` | Round-2 security hardening deep-dive: OWASP SSRF cheat sheet (May 2025), ipaddr.js v2.4.0 analysis, net.BlockList (zero-dep alternative), DOMPurify v3.4.11 integration. Confirms regex-based PRIVATE_IP_RE is vulnerable to IPv4-mapped IPv6 bypasses (CVE-2026-43929 et al.). Gaps: DNS resolution before IP check not implemented, no redirect-hop validation, incomplete blocklist. |
| `docs/research/round-2/06-platform-compatibility.md` | Round-2 platform compatibility deep-dive: Termux ecosystem refresh (Node.js LTS v24.17.0, current v26.3.1), Chromium NOT in main repos (only via TUR, single-maintainer, 48 releases, Chromium 137), Playwright still absent from termux-packages, F-Droid Termux v0.118.3 as canonical distribution, Android low-RAM docs restructured/removed from known AOSP URLs, RAM budget analysis (~250-400MB Chromium+Node). Corrects R1: Chromium not optional dependency, chromium-builder velocity underestimated. Recommends Firefox as Termux fallback. |
| `docs/research/round-2/08-documentation-positioning.md` | Round-2 docs/positioning deep-dive: awesome-list inclusion criteria (web-scraping list bans AI/MCP framing; selfhosted list borderline as CLI tool; CLI-apps list needs 20+ stars), launch playbooks (Product Hunt/Show HN/Dev.to rules and timing), token counting tools benchmark methodology (gpt-tokenizer for cl100k_base), and positioning hierarchy table with per-channel constraints. Submission order recommendation: awesome-cli-apps AI section first, then awesome-web-scraping, then awesome-selfhosted. |
| `docs/research/round-2/10-council-consultation.md` | Round-2 cross-round council consultation: synthesizes R1 vs R2 findings across architecture, security, and DX/positioning. Scorecard (R1 vs R2), priority matrix (MUST/SHOULD/SHOULD within 30/90 days), 7 new findings (net.BlockList, DOMPurify, Scrapling, Chromium-on-Termux risk, YAML injection, redirect hops, cheerio engine req). Escalates SSRF to CRITICAL and MCP to CRITICAL (42,871 repos, all competitors have MCP). |
| `docs/research/round-2/` | Round-2 research archive: 13 files covering benchmarking methodology, competitor analysis, browser automation, content quality, security hardening, CLI best practices, platform compat, docs/positioning, dependency/versioning, council consultation. Uses crawl4ai for live web fetching. Verifies round-1 assumptions against live data. |
| `docs/research/competitive-analysis-2026-07.md` | Full competitive analysis: 24 tools across 4 weight classes, 8 parallel research agents. Confirms PageHaul occupies a unique niche (4-tier auto-escalation, 0MB idle RAM, Android/Termux native, MCP server). 5-phase priority stack: Phase 0 (impit migration — BLOCKING), Phase 1 (anti-detection hardening), Phase 2 (structured extraction), Phase 3 (deep crawl), Phase 4 (MCP expansion). Key patterns: impit TLS impersonation, rebrowser-patches CDP fix, Accept:text/markdown shortcut, source attribution, schema constraints <=37 keys/depth <=5. Produced plan 06. |
| `docs/stress-test-2026-07-06.md` | Business stress test (2026-07-06): 7 parallel adversarial agents (competitor war game, customer betrayal, investor teardown, SPOF scan, market shift, pricing pressure, attack surface). Key findings: no users/revenue/distribution (existential), narrow moat ($5 VPS/Termux/MIT), supply chain is the real attack surface, "free forever" is a liability, launch window closing as content ecosystem hardens. Priority: launch publicly, add installer integrity (SHA256), ship monetization experiment within 30 days. |
| `docs/strategic-plan-2026-07-06.md` | Full strategic plan: MIT license (revisit FSL at 1,000+ stars), sponsorware revenue model (GitHub Sponsors $5/$25/$100 tiers, enterprise support fallback on inquiry), auto-escalation-first positioning ("The web scraper that tries lightweight first," local-first as supporting benefit), single-channel GTM (Show HN + compounding SEO flywheel), 5-phase roadmap (pre-launch hardening, HN launch, community flywheel, sponsor validation, post-launch sustainability), risk register, time budget (~960 hrs/yr). Synthesized from 5 councils + 5 adversarial critiques. Replaces assumptions with decisions — consult before any business/monetization/licensing work. |
| `docs/plans/01-repositioning.md` | Plan: Reposition pagehaul from Termux-first to VPS/agent-first — README rewrite, Docker, systemd, npm global install, env config, health endpoint |
| `docs/plans/02-crawl-mode.md` | Plan: Add `--crawl` mode for recursive page discovery and fetching — BFS queue, cheerio link extraction, depth limits, output modes |
| `docs/plans/03-structured-extraction.md` | Plan: Add `--extract` for structured JSON extraction — CSS selectors, XPath, or LLM-assisted (Anthropic/OpenAI) |
| `docs/plans/04-mcp-improvement.md` | Plan: Upgrade MCP server to multi-tool — scrape (upgraded), crawl, extract, info tools, structured error handling, resource listing, fix mock.module leak |
| `docs/plans/05-audit-report.md` | Plan: Comprehensive codebase audit — security + functional + architectural (3-pass parallel). 2 CRITICAL, 12 HIGH, 26 MEDIUM, 14 LOW findings. Sprint 1-3 remediation plan. Completed 2026-06-24 |
| `docs/plans/06-research-driven-improvement.md` | Plan: Research-driven re-prioritization from competitive analysis of 24 tools. 6 patterns: impit migration (CRITICAL), rebrowser-patches, native markdown detection, structured extraction, deep crawl, MCP expansion. Sprint 1-3 plan (~17d). Created 2026-07-04 |
| `docs/plans/07-audit-fixes.md` | Plan: Fix all 33 audit findings for v1.4.0. 12 tasks across 4 phases (Security Critical+High, Medium, Dead Code Cleanup, Test Coverage). Files: ssrf.mjs (DNS 30s->5s TTL, rm dead code, clearDnsCache export), format.mjs (universal on* handler strip, Readability fallback fix, link dedup TDZ, JSON-LD logging), serve.mjs (security headers, rate limit stale eviction, async shutdown + browser cleanup, error logging+URL redaction), config.mjs+extract.mjs (prototype pollution via JSON reviver + field name rejection), fetch.mjs (screenshot path traversal, Firefox proxy via context, sandbox cache simplify, 50MB body limit, TOCTOU DNS cache bypass, screenshot logging), scrape.mjs (sitemap+crawl seed SSRF, --out path traversal, URL redaction, retry swap, config headers array-to-object), mcp.mjs+serve.mjs (MCP shutdown+SIGTERM+SIGINT, URL redaction in errors, CORS IPv6, maxConnections 20), robots.mjs+cache.mjs (logging fetch failures, stat+unlink race fix), ua.mjs (rm dead getUAs export), scrape.test.mjs (security regression tests). Created 2026-07-06. |
| `plan.md` | Previous active plan (Plan 06 — all 9 tasks DONE). Active plan is now docs/plans/07-audit-fixes.md (Plan 07 — audit fix execution). |
| `docs/plans/README.md` | Master plan index: execution order (01->02->03->04->05->06), dependency chain, cross-cutting concerns, ~17 day estimate |
| `docs/superpowers/specs/2026-07-06-ssrf-hardening-design.md` | SSRF hardening design spec (Approach A — Defense-in-Depth): replaces custom CIDR with net.BlockList + SocketAddress, adds DNS result cache (30s TTL, 100-entry LRU), fixes IPv4-mapped IPv6 bypass. 5-layer architecture. Status: Approved. Drives ssrf.mjs rewrite. |
| `docs/superpowers/specs/2026-07-06-ssrf-hardening-plan.md` | SSRF hardening implementation plan (9 steps): net.BlockList initialization, DNS cache (Map LRU 30s TTL), resolveAndCheck(), rewrite validateUrl/validateFinalUrl/createRedirectHook, remove old functions, add 4 IPv4-mapped IPv6 tests, update docs. Drives ssrf.mjs rewrite. |
<!-- /AUTO-MANAGED: key-files -->

<!-- AUTO-MANAGED: commands -->
## Commands

```bash
# Start MCP server (stdio transport — configure in MCP client settings)
node src/lib/mcp.mjs

# MCP client config (add to Claude Desktop / Cline / etc.):
# {
#   "command": "node",
#   "args": ["src/lib/mcp.mjs"]
# }

# Start HTTP server (default port 7717)
node src/serve.mjs
# or via scrape.mjs subcommand:
node src/scrape.mjs serve --port=7717

# Server endpoints
curl http://localhost:7717/scrape?url=https://example.com
curl http://localhost:7717/scrape?url=https://example.com\&tier=light\&format=json
curl http://localhost:7717/scrape?url=https://example.com\&selector=article
curl http://localhost:7717/extract?url=https://example.com\&extract=title=h1|text
curl http://localhost:7717/health
curl http://localhost:7717/

# Scrape a URL (auto mode, markdown output)
node src/scrape.mjs https://example.com

# Specific tier + format
node src/scrape.mjs https://example.com --tier=balanced --format=json

# Batch mode with concurrency
node src/scrape.mjs --batch urls.txt --tier=auto --format=markdown --concurrency=3

# Save to file
node src/scrape.mjs https://example.com --out=output.md

# With proxy
node src/scrape.mjs https://example.com --proxy=http://proxy:8080

# Rotate proxies from file
node src/scrape.mjs --batch urls.txt --proxy-list=proxies.txt

# Custom header (repeatable)
node src/scrape.mjs https://example.com --header="X-Api-Key: abc123"

# Respect robots.txt
node src/scrape.mjs https://example.com --check-robots

# BFS deep crawl (CLI — outputs JSONL to stdout)
node src/scrape.mjs https://example.com --crawl
node src/scrape.mjs https://example.com --crawl --crawl-depth=3 --crawl-max-pages=100
node src/scrape.mjs https://example.com --crawl --crawl-depth=2 --crawl-max-pages=50 --check-robots

# BFS deep crawl (HTTP — streaming JSONL via chunked transfer)
curl http://localhost:7717/crawl?url=https://example.com
curl http://localhost:7717/crawl?url=https://example.com\&depth=3\&maxPages=100

# Fetch sitemap URLs (no scrape)
node src/scrape.mjs --sitemap https://example.com

# Scope extraction to a CSS selector
node src/scrape.mjs https://example.com --selector=article

# Structured extraction (multi-field CSS selector)
node src/scrape.mjs https://example.com --extract='title=h1|text,price=.price|text'

# Choose a specific browser
node src/scrape.mjs https://example.com --browser=firefox
node src/scrape.mjs https://example.com --browser=chrome

# Include metadata YAML front matter
node src/scrape.mjs https://example.com --metadata

# Limit auto tier escalation
node src/scrape.mjs https://example.com --tierCap=light

# Custom header (repeatable)
node src/scrape.mjs https://example.com --header="X-Api-Key: abc123"

# Rotate proxies from file
node src/scrape.mjs --batch urls.txt --proxy-list=proxies.txt

# Screenshot after scrape
node src/scrape.mjs https://example.com --screenshot=page.png

# Disable UA rotation
node src/scrape.mjs https://example.com --no-rotate-ua

# Quiet mode (clean stdout for piping)
node src/scrape.mjs https://example.com --quiet | jq .

# Bash wrapper (sources .env first)
~/scrape/scrape.sh https://example.com

# Lint all source files
npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs

# Auto-fix lint issues
npx eslint --fix src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs

# Format all .mjs files with Prettier
npx prettier --write '**/*.mjs' --ignore-path .gitignore

# Check formatting without changes
npx prettier --check '**/*.mjs' --ignore-path .gitignore
```
<!-- /AUTO-MANAGED: commands -->

## Coding Rules

- **ES modules** — always `.mjs` extension, `import`/`export` syntax
- **CJS interop** — use `createRequire(import.meta.url)` for packages without ESM exports (cheerio, Readability, turndown, happy-dom, puppeteer-extra)
- **Error handling** — every tier catches errors and falls through; never crash on one tier's failure
- **Memory budget** — assume 2.7GB RAM device; Chromium flags must stay aggressive
- **No telemetry, no eval, no eval-like constructs** — security boundary
- **User-Agent** — default spoofs Android Chrome 120 on Redmi 4; do not change without reason

<!-- AUTO-MANAGED: testing -->
## Testing

```bash
cd src && npm test    # Run all unit tests (includes ESLint + Prettier check)
```

Unit tests use Node's built-in test runner (`node:test` + `node:assert/strict`) — zero new dependencies. Engine tests use `mock.module()` (Node 22+, experimental flag required) to replace fetch/retry/quality dependencies.
Tests cover: SSRF validation, login wall detection, cookie consent banner detection, content scoring, quality gate, cache keys, HTML cleaning (pre-clean, XSS prevention), markdown conversion, CLI parsing, verbosity control, CAPTCHA detection, UA rotation, proxy loading/rotation, proxy fallback (impit mock, retry without proxy on failure, dual failure, direct success), robots.txt parsing + allow/block rules, sitemap URL extraction, structured metadata extraction (JSON-LD, OpenGraph, Twitter Card), table extraction, URL normalization, all CLI flags, Readability extraction, parseExtractSpec (13 cases: single field, multi-field, default attr, html/custom attrs, empty/overflow errors, selector with attr separator, attr with value, attr without |text), extractStructured (text, null missing, html, attr, charset normalization, meta attr), --extract CLI arg parsing, autoEscalate tier escalation logic (quality gate pass, escalation on failure, CAPTCHA stop, login wall escalation, SPA skip to browser, all-tiers-fail, maxTierIdx, log callback, balanced lower quality bar), withRetry error classification (SSL/OOM/429), rateLimit timing, cache read/write/TTL/LRU, formatOutput markdown/html/json branches, browser detection (PATH/macOS paths, env var overrides, version parsing, selectBrowser preference), MCP server methods (tools/list, initialize, tools/call error handling, notifications, unknown methods), HTTP server (parseScrapeQuery 12 cases, parseQuery, addCors 4 cases, rate limiting 3 cases, concurrency semaphore), and crawl BFS engine (13 cases: basic flow, depth/pages limits, dedup, same-domain filtering, relative URL resolution, empty pages, fetch failure fallback, SSRF-filtered links, robots.txt blocking).

For manual testing (browser tiers, batch mode, Termux-specific, server), see `TESTING.md`. It documents the full test matrix: functional (TF-*), error recovery (ER-*), content quality (CQ-*), performance (PT-*), security (ST-*), server (SV-*) tests, cross-device matrix, and quality benchmarks.
<!-- /AUTO-MANAGED: testing -->

## Development Practices (MANDATORY)

These are non-negotiable rules for all code changes to this project:

### Git Workflow
- **`main`** is stable. Feature branches: `feat/<name>`, `fix/<name>`, `refactor/<name>`. One concern per branch.
- **Conventional commits**: `type: description` (feat, fix, refactor, docs, test, chore, perf, ci).
- **Tests before every commit**: `cd src && npm test`
- **One logical change per commit** — no "WIP" or "fix everything" commits.
- **No secrets in commits** — gitleaks scans automatically. `.gitignore` excludes `.env`, `node_modules/`, logs.
- **Session startup**: verify git repo exists (`git rev-parse --is-inside-work-tree`). If not, `git init` first.
- **Never force-push `main`**. Never commit untested code to `main`.

### Code Quality
- **Boring over clever** — simple, readable code. No abstract patterns, no unnecessary abstractions. If a `for` loop works, use it.
- **Why, not what** — every non-obvious decision gets a `// why:` comment explaining the constraint that forced it.
- **Small modules** — each file in `src/lib/` owns one concern. If a file exceeds ~200 lines, split it.
- **No new dependencies** without explicit justification. Termux's npm ecosystem is limited; prefer stdlib or existing deps.

### Testing
- **Run tests before marking work done**: `cd src && npm test`
- **Add tests for new pure functions** — no network calls, no I/O. Test inputs → outputs.
- **Tests caught a real SSRF bug** (v2.3.0). Tests aren't optional — they're the safety net.

### Security (CRITICAL — Launch Blocker)

This project is public and handles arbitrary URLs from untrusted sources.
Security findings are launch blockers, not backlog items. Round-2 research
confirmed active CVEs (CVE-2026-43929, CVSS 8.2) targeting our exact SSRF pattern.

- **SSRF protection is in `lib/ssrf.mjs`** — all URL validation goes through `validateUrl` / `validateFinalUrl`. Never skip SSRF checks.
- **Post-fix: SSRF must resolve DNS** — `net.BlockList` + `dns.lookup()`. Regex-only hostname checks are provably bypassable (3 CVEs in 2026).
- **Post-fix: HTML output MUST use DOMPurify** — `cleanHtml()` regex is insufficient. DOMPurify handles `on*` handlers, `javascript:` URIs, DOM clobbering, mXSS.
- **Server defaults to 127.0.0.1** — never expose 0.0.0.0 without explicit `--host` flag.
- **No secrets in code** — all sensitive values via env vars or `~/.env`. Proxy credentials never in logs.
- **No `eval()`, no `Function()`, no dynamic code execution** — security boundary.
- **Every new function handling URLs, HTML, or user input gets a security review before merge.**
- **SSRF, XSS, SSRF redirect hops — run `npm test` and verify security tests pass.**

### Architecture
- **Entry point stays focused** — `scrape.mjs` is CLI + dispatch + batch (~400 lines). Business logic lives in `src/lib/`.
- **CJS interop** — use `createRequire(import.meta.url)` for packages without ESM exports.
- **Memory budget** — assume 2.7GB RAM device. Chromium flags stay aggressive. No feature is worth OOM.

### Before Committing
1. Tests pass: `cd src && npm test`
2. Live scrape works: `node src/scrape.mjs https://example.com --tier=ultralight`
3. No new files exceed 300 lines
4. New functions have JSDoc + `// why:` comments if the logic isn't obvious

<!-- AUTO-MANAGED: gotchas -->
## Gotchas

- `happy-dom` replaces jsdom (~30-50% memory reduction) — provides `Window` + `DOMParser` for DOMPurify and Readability. DOMPurify's `<script>` strip doesn't work with happy-dom, but cheerio post-processing in `cleanHtml()` handles it.
- `patch-playwright.sh` must be re-run after every `npm update playwright-core` — patches `process.platform` check to accept `"android"`
- `--no-sandbox` is mandatory on Android/Termux — no workaround exists
- `PLAYWRIGHT_BROWSERS_PATH=0` prevents Playwright from downloading its own Chromium
- `CHROMIUM_PATH` env var must point to Termux chromium-binary; Chromium not found emits a warning at import time
- Cache key = base64url of `url|tier|format`, truncated to 64 chars — cache is tier+format specific
- `PAGEHAULT_PORT` env var sets the server port (fallback to `--port` flag, then 7717)
- Puppeteer-extra loaded via try/catch — silently falls back to playwright-core if unavailable
- Undici ProxyAgent loaded via try/catch — proxy support silently disabled if undici is unavailable (Node &lt; 18)
- Proxy env var `SCRAPER_PROXY` used as fallback when no --proxy or --proxy-list is given
- `--proxy-list` creates a round-robin rotator; each URL in a batch chunk gets the next proxy
- `robots.txt` is opt-in via `--check-robots` flag — not checked by default (unlike what earlier docs said)
- MCP server runs over stdio — no HTTP server, no network port. It imports `scrapeUrl` from `serve.mjs` but does not start the HTTP server.
- MCP test file (`mcp.test.mjs`) imports `handleRequest` directly — tests exercise the JSON-RPC handler without needing a transport layer.
- impit (Plan 06): Manual redirect loop (same pattern as fetchLight). SSRF per-hop validation via validateFinalUrl. Proxy fallback: both fetchUltraLight and fetchLight retry without proxy when the proxied request fails (dual try/catch — first with proxy, fallback without). Errors from the direct fallback throw the original proxy error, not the fallback error.
- rebrowser-patches (Plan 06): CLI-only (no JS API) — applied via `execFileSync` at runtime in `launchScrape()`. APPLY TO CHROMIUM ONLY. Applying to Firefox (Marionette, not CDP) is at best a no-op, at worst a crash. NOTE: Patches don't apply to playwright-core 1.61.0+ (bundled architecture); will work when playwright-core is upgraded/downgraded to an unpackaged version.
- Native markdown (Plan 06): `Accept: text/markdown` header falls through to normal pipeline if server ignores it. Return type preserved via `\x00MD:` prefix marker — formatOutput checks prefix, strips it, returns text as-is. No interface change needed.
- Browser pool (Plan 06): Pool reuses one Chromium with incognito contexts. Bypasses `launchScrape()` entirely. Single-URL scrapes still use `launchScrape()`. Pool must be closed in signal handler alongside `triggerShutdown()` — pool close is idempotent. Pool restart TTL + mutex fix (commit b1bac2a): prevents concurrent close/restart races when multiple URLs finish near-simultaneously.
- Crawl (Plan 06): SSRF validation on EVERY discovered link before BFS queue entry (defense-in-depth — not just at fetch time). Additionally, SSRF-blocked URLs are filtered from the yielded `links` array so consumers never see internal IPs (fix ee1a966, 3 lines). HTTP tiers only (no browser, saves RAM on 2.7GB devices). Returns raw HTML, not formatted (saves Readability overhead). HTTP `/crawl` endpoint enforces rate limit and concurrency semaphore (same as `/scrape`) — streaming JSONL via chunked transfer encoding, per-page errors as `{$error: ...}` lines.
- Extract (Plan 06): Bypasses `scrapeUrl()` — fetches HTML directly via `fetchLight` + `validateUrl()` (CLI `--extract` and HTTP `/extract` both use the same pattern). Different return type (JSON object with fields, not formatted string). Uses separate cache key: `format: 'extract'`. HTTP `/extract` has no rate limit or concurrency semaphore — HTTP-only tiers only, no browser OOM risk.
- Cookie consent banner detection (quality.mjs): detectCookieBanner() checks 9 CMP providers via fixed-string matching (not regex). Case-insensitive, no false-positives from script attribute values. Does NOT trigger auto-escalation — browser tiers can't click cookie accept buttons either.
- RAM benchmark (benchmark/bench.mjs): Run with `node benchmark/bench.mjs [--url=<url>] [--iterations=<n>]`. Uses process.memoryUsage() for RSS measurement, calls forceGC() before each measurement. Browser tiers use CDP Performance.getMetrics for JSHeapUsedSize. Defaults: https://httpbin.org/html, 3 iterations.
<!-- /AUTO-MANAGED: gotchas -->
