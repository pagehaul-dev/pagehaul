# AGENTS.md — pagehaul

## Project Overview

Lightweight web scraper CLI built for AI agents and servers, with 4-tier auto-escalation and LLM-friendly Markdown/HTML/JSON output. Runs on a $5 VPS, laptop, or Android/Termux (2.7GB RAM min). TLS-compatible HTTP (impit TLS fingerprint + stealth plugin), CAPTCHA detection, cookie consent banner detection (9 CMP providers), proxy rotation with automatic fallback (HTTP tiers retry without proxy on proxy failure), SSRF protection via DNS resolution + CIDR blocking with per-hop redirect validation (OWASP May 2025), DOMPurify HTML sanitization. Shared tier engine (`engine.mjs`) extracted from CLI + server entry points — SPA auto-skip skips wasted HTTP-tier roundtrips, CAPTCHA stop prevents pointless escalation. Signal handling via AbortController for clean browser shutdown on SIGINT/SIGTERM/SIGHUP. CLI v1.6.x+ switches from modal flags (`--crawl`, `--extract`, `--sitemap`) to proper subcommands (`pagehaul scrape/crawl/extract/map/serve`). Old modal flags still work with deprecation warnings; bare `pagehaul <url>` silently defaults to scrape. Includes RAM benchmark harness (`benchmark/bench.mjs`) with BenchmarkTracker, URL registry mode (20 URLs, fuzzy similarity matching), regression detection, mock-server mode for deterministic runs, and GitHub Actions CI workflow (weekly + push-to-main). Auto-detects installed browsers (Chrome, Chromium, Firefox, Edge) with Firefox as a lighter alternative. `--browser` flag for explicit browser selection (auto|chromium|chrome|firefox|edge). Includes HTTP server mode (`pagehaul serve` or `scrape serve`) for AI agents with rate limiting and concurrency semaphore, and MCP server mode (Model Context Protocol) over stdio for LLM agent integration. v1.6.0 adds structured JSON logging (lib/logger.mjs, opt-in via JSON_LOG=true), Prometheus /metrics endpoint (lib/metrics.mjs), deep health checks (/health?deep=true probes DNS+memory+tiers), per-engine browser circuit breaker (3 failures → OPEN 60s → HALF_OPEN probe), crawl memory guard (200MB RSS warning, 400MB RSS hard stop), structured error codes (lib/errors.mjs, PagehaulError class with 11 machine-readable codes + HTTP status mapping), TypeScript type declarations (lib/index.d.ts), Docker support (two variants: lite ~80MB HTTP-only, full ~450MB with Chromium/all 4 tiers; multi-arch linux/amd64+arm64; multi-stage; non-root pagehaul user; 2G memory limit; docker-compose.yml), E2E smoke tests (gated behind PAGEHAUL_E2E=1), and 69 adversarial URL fuzz tests. Ponytail cleanup (Phase 1-2): VALID_TIERS/VALID_FORMATS consolidated into engine.mjs, rebrowser-patches helper extracted to patches.mjs, dead code removed (--block-ads phantom flag, 19 mock-server routes, overlapping tests), version aligned to 1.6.0. Integration test suite uses mock HTTP server for deterministic, no-network testing of tier escalation, format pipeline, and full scrape pipeline. MIT license, GitHub Sponsors funding, Contributor Covenant v2.1 Code of Conduct, Dependabot for automated npm + GitHub Actions updates. 8 runtime dependencies (impit 0.14.3, playwright-core, rebrowser-patches 1.0.19, cheerio, dompurify, happy-dom 20.11.0, @mozilla/readability, turndown), ~10-50MB idle (HTTP tiers handle 70% of pages, no browser needed). Install with one command (`curl | bash`), use `pagehaul` as the CLI name. Profiles: full (all 4 tiers, browser required) and lite (HTTP-only, no browser).

## Stack

| Layer | Tech |
|-------|------|
| Runtime | Node.js >=24.17.0 (ES modules, `.mjs`, strict engine enforcement) |
| HTTP | impit (TLS fingerprint impersonation, replaces got-scraping), native fetch |
| Browser | playwright-core (puppeteer-extra optional dep removed) |
| HTML | happy-dom (DOMPurify + Readability DOM backend, replaces jsdom), cheerio (cleanup), @mozilla/readability (article extraction) |
| Sanitization | DOMPurify (cure53, XSS prevention — on* handlers, javascript: URIs, DOM clobbering, mXSS) |
| Markdown | turndown (HTML → Markdown) |
| Shell | Bash (wrapper scripts, installer) |

## Architecture

Three entry points sharing the same library pipeline:

```
CLI: scrape.sh → scrape.mjs → [Config] → [SSRF Check] → [Rate Limit] → [Cache Check] → [Tier 0..3] → [Captcha Detect] → [Content Quality] → [formatOutput] → [Cache Write] → stdout
CLI batch (pooled): scrape.sh → scrape.mjs → [Config] → [SSRF Check] → [Browser Pool → extractFromContext (per URL)] → [formatOutput] → stdout
CLI crawl: scrape.sh → scrape.mjs crawl → [crawl.mjs BFS] → [validateUrl per link] → [fetchLight→fetchUltraLight per page] → [formatOutput per page when --format set] → [JSONL per page to stdout]
HTTP: scrape serve / node serve.mjs → [/scrape] parseQuery/SSRF/RateLimit/Cache/Tiers/formatOutput → JSON, [/extract] parseQuery/SSRF/Cache/fetchLight→fetchUltraLight fallback/extractStructured → JSON (separate cache key), [/crawl] parseQuery/SSRF/RateLimit/crawl.mjs BFS → streaming JSONL (chunked transfer), [/map] parseQuery/SSRF/fetchSitemap → JSON URL array, [/health /]
MCP: node lib/mcp.mjs → [handleRequest] → [tools/list (4 tools: scrape, crawl, extract, map)] → [tools/call] → scrape (via scrapeUrl, per-handler SSRF validate), crawl (via crawl.mjs BFS, maxPages capped 50, maxDepth capped 10, delay+checkRobots options), extract (via extractStructured + spec validation, per-handler SSRF validate, error log on light failure), map (via fetchSitemap + per-handler SSRF validate on input + per-URL) → JSON-RPC response over stdout
```

- **Config**: `scrape.config.json` in cwd or `~/.scrape/config.json` (CLI always wins); `scrape.config.json.example` ships with the repo as a documented template

- **Tier 0** (ultralight / Instant): impit (replaces got-scraping), ~30MB, 20s timeout. Proxy fallback: retries without proxy on proxy failure.
- **Tier 1** (light / Light): native fetch, ~0MB, 15s timeout. Proxy fallback: retries without proxy on proxy failure. Native markdown detection via `Accept: text/markdown` header.
- **Tier 2** (balanced / Medium): Chromium + stealth, ~200MB, blocks images/fonts/analytics. Firefox via playwright-core (~150MB) when detected/selected.
- **Tier 3** (heavy / Heavy): Chromium full, ~350MB, networkidle wait
- **Auto mode**: tries tiers in order, escalates on quality failure. SPA detected by HTTP tier skips remaining HTTP tiers and jumps to first browser tier (balanced). CAPTCHA detection stops escalation immediately. Browser detection is lazy (first scrape call, not module import) so CLI flags can override before detection runs.

- **TLS-compatible HTTP**: 40 real browser UAs (ua.mjs), impit TLS/header randomization/impersonation (JA4+), rebrowser-patches (CDP detection fix, Chromium only, cached per-process), --no-rotate-ua to disable per-request UA rotation
- **Safety**: SSRF validation pre/post redirect with per-hop DNS resolution + net.Blocklist CIDR blocking (ssrf.mjs, OWASP May 2025), CAPTCHA detection (captcha.mjs), opt-in robots.txt compliance via --check-robots (robots.mjs)with SSRF-validated sitemap/robots.txt redirects, sitemap fetch via `map` subcommand (`--sitemap` backward compat)
- **Proxy**: Round-robin proxy rotation from file (--proxy-list), HTTP(S) proxy (--proxy), automatic proxy fallback for HTTP tiers (retry without proxy on connection failure)
- **Quality**: Text density heuristic 0-100 (threshold 40), login wall + paywall detection, cookie consent banner detection (9 CMP providers: OneTrust, CookieBot, Osano, TrustArc, Quantcast, Didomi, Complianz, Cookie Consent by Insites, Cookie Law Info), SPA pattern recognition
- **Output**: DOMPurify HTML sanitization (cure53), Mozilla Readability extraction (with pre-clean that strips cookie banners, popups, modals, ads, nav, and scripts before extraction), turndown HTML->Markdown, token budget (SCRAPER_MAX_TOKENS), optional screenshot (--screenshot), CSS selector extraction (--selector), metadata extraction (JSON-LD/OpenGraph/Twitter Card), table extraction
- **Extraction**: Multi-field CSS extraction via `extract` subcommand (`--extract` spec, field=selector|attr format, max 37 keys, max depth 5). extractStructured in extract.mjs returns JSON with source attribution. Bypasses scrapeUrl — fetches HTML directly via fetchLight + validateUrl.
- **Crawl**: BFS deep crawl via `crawl` subcommand (`--crawl` backward compat), --crawl-depth, --crawl-max-pages. crawl async generator in crawl.mjs yields {url, html, depth, links} raw HTML. When --format is explicitly set (non-default), formatOutput applied per-page — adds `content` field alongside raw `html` in JSONL output. HTTP tiers only (no browser). SSRF validation on every discovered link before BFS queue entry AND SSRF-blocked URLs filtered from links array before yielding. Memory guard (200MB RSS warning, 400MB RSS hard stop). HTML truncation to 500KB per page (SEC-068). Rate-limited (default 1000ms delay), same-domain by default. Mixed-mode tier routing via --tier-hint (per-domain tier override file or inline JSON). Per-domain throttling via --throttle (createDomainRateLimiter with same/different domain delays). Checkpoint save/restore via --checkpoint/--resume (queue, visited, results, head persistence).
- **Browser pool**: createBrowserPool/closeBrowserPool in browser-pool.mjs for batch mode. Reuses one Chromium with incognito contexts (~250MB peak vs N*200MB), bypasses launchScrape entirely. Pool path in runBatch for balanced/heavy tiers when no proxy rotator is active. extractFromContext factored out of launchScrape for pool reuse. Signal handler calls closeBrowserPool before triggerShutdown. Pool restart TTL + mutex prevents concurrent close/restart races when URLs finish near-simultaneously.

## Key Files

| File | Role |
|------|------|
| `src/scrape.mjs` | CLI entry, subcommand-based dispatch (scrape/crawl/extract/map/serve/doctor/config/completion/init). Early dispatch block in main routes admin subcommands before scrape pipeline setup. Delegates CLI parsing to args.mjs. Backward-compat deprecation warnings for old modal flags (--crawl/--extract/--sitemap). Bare `pagehaul <url>` silently defaults to scrape. Crawl params (depth, maxPages, delay) guarded with isNaN + range checks. Unknown flags cause immediate exit(1) with message (typos like --tiem). Browser info (printBrowserInfo) suppressed for explicitly HTTP-only tiers (ultralight/light) unless --verbose. --version prints `pagehaul v${VERSION}` (was bare semver). Format/tier validation before URL validation for clearer error messages. --host support for server mode (--host=0.0.0.0 for external access). Crawl mode applies formatOutput when --format is explicitly set (adds `content` field alongside raw `html`). process-level unhandledRejection/uncaughtException handlers log errors and set exitCode=1. runCrawl catch uses process.exitCode=1 instead of process.exit(1). pkill scoped to same user via -u flag |
| `src/serve.mjs` | HTTP server: /scrape, /crawl, /extract, /map, /health. Imports VALID_TIERS/VALID_FORMATS from engine.mjs (consolidated from local const). scrapeUrl extracted to lib/scrape.mjs — imports from there instead of defining locally. Exports parseScrapeQuery, acquire/release/MAX_CONCURRENT for semaphore testing. /map endpoint lists sitemap URLs with SSRF validation on returned URLs (HIGH-2) — validates each URL via validateUrl before inclusion in response, preventing SSRF via compromised sitemap responses Version removed from / (SEC-020), in-flight dedup (SEC-017), _ipHits capped 1000 (SEC-016), /crawl maxPages 50 (SEC-007)+depth 10+redacted errors, IPv6-mapped IPv4 normalized via normalizeIp, selector-aware cache key, 1000ms min crawl delay (SSRF amplification prevention), deep health check (DNS+memory+tiers). Security: SSRF before cache, isNaN guards, generic 500 (no schema leak), CSP `default-src 'none'`, semaphore timeout. SEC-042: non-loopback PAGEHAUL_API_KEY Bearer auth. CORS IPv6 ::1. SEC-064: temp files 0o600. SEC-065: SIGHUP handler + 10s force-exit + pkill orphaned chromium. HSTS `Strict-Transport-Security: max-age=31536000; includeSubDomains` on non-loopback HTTP responses. process-level unhandledRejection/uncaughtException handlers log errors and set exitCode=1 |
| `src/lib/args.mjs` | CLI argument parsing: parseArgs, printHelp, printSubcommandHelp, SUBCOMMANDS, DEPRECATED_FLAGS, SUBCOMMAND_FLAGS. Extracted from scrape.mjs. Color helper with ANSI bold/dim/cyan for --help output (respects NO_COLOR and !isTTY). Enhanced printSubcommandHelp: serve help lists 6 endpoints (/scrape, /crawl, /extract, /map, /health, /), crawl help uses correct throttle default "0 = disabled" (was "2000ms"). printHelp for doctor/config/completion/init subcommands |
| `src/lib/mcp.mjs` | MCP server (4 tools) over stdio. Imports scrapeUrl from lib/scrape.mjs (was serve.mjs). Generic error responses hide internals from clients (SEC-027), readline sequential stdin processing eliminates buffer race condition (SEC-009), Number coercion + isNaN + range guards on crawl params to reject non-numeric/negative depth/maxPages/delay, _withTimeout (120s) prevents stuck handlers from blocking subsequent requests — clearTimeout in finally block prevents timer leak. SEC-044: crawl memory cap (50 results or 10MB cumulative JSON, strips html field from results). SEC-051: sanitized error responses via safeMsg construction. SEC-052: prototype guard on tierHint Object.entries. rl.on('error', gracefulShutdown) handler for readline errors. process-level unhandledRejection/uncaughtException handlers — uncaughtException calls process.exit(1) |
| `src/lib/engine.mjs` | Tier engine: autoEscalate, TIER_ORDER, TIER_FETCH, getRetryCount, VALID_TIERS, VALID_FORMATS |
| `src/lib/errors.mjs` | Structured error codes: PagehaulError class with machine-readable codes (SSRF_BLOCKED, FETCH_FAILED, TIER_FAILED, etc.), HTTP status mapping (CODE_TO_STATUS), createError factory. Used by HTTP/MCP entry points for status code mapping without fragile regex |
| `src/lib/index.d.ts` | TypeScript type declarations for public API: CrawlOptions, CrawlResult, WafResult, scrapeUrl, crawl (AsyncGenerator), autoEscalate, getRetryCount, extractStructured, parseExtractSpec, formatOutput, validateUrl, redactUrl, clearDnsCache, stripUrlCredentials, validatePath, fetchSitemap, detectWaf, and VERSION |
| `src/lib/logger.mjs` | Structured JSON logging: createLogger({module}) factory, opt-in via JSON_LOG=true. Backward-compatible callable interface |
| `src/lib/metrics.mjs` | Prometheus /metrics endpoint: uptime, request counts (ok/error), active scrapes, RSS memory. Text format, no new dependencies |
| `src/lib/fetch.mjs` | HTTP tiers (ultralight, light) + re-exports browser and pool modules. Deduplicated proxy fallback via shared _withProxyFallback wrapper (exported for testing). SEC-047: proxy fallback retries only on connection-level errors (ECONNREFUSED/ETIMEDOUT/ENOTFOUND/ECONNRESET), not HTTP 4xx/5xx. Binary content detection (assertNotBinary) guards against image/audio/video/font/PDF/zip/gzip responses. Per-hop SSRF redirect validation uses validateRedirectUrl (not validateFinalUrl) in both tiers. SEC-051: redactUrl in SSRF error messages. SEC-063: stripProxyCredentials strips user:pass from proxy URL before passing to impit/native fetch — prevents credential leak in process listings (ps aux) |
| `src/lib/browser.mjs` | Browser tiers (balanced, heavy): launchScrape, extractFromContext, scrapeBalanced, scrapeHeavy. Deduplicated Firefox launcher, URL redaction in error messages. SEC-050: WebRTC leak protection via _getWebRtcFlags — blocks STUN/TURN when proxy active. Per-engine circuit breaker (3 failures → OPEN 60s → HALF_OPEN probe). triggerShutdown for clean browser exit on SIGINT/SIGTERM. Proxy credential stripping uses stripUrlCredentials from ssrf.mjs (was inline URL parsing) |
| `src/lib/browser-pool.mjs` | Browser pool: createBrowserPool, closeBrowserPool (reuses one Chromium with incognito contexts). Proxy credential stripping uses stripUrlCredentials from ssrf.mjs (was inline URL parsing) |
| `src/lib/patches.mjs` | rebrowser-patches helper: applyRebrowserPatches(idempotent, Chromium-only). Extracted from browser.mjs (commit 82204fb). SEC-041: version allowlist (v1.0.19 only) prevents supply-chain RCE |
| `src/lib/ssrf.mjs` | SSRF protection (DNS + net.BlockList). stripUrlCredentials (consolidated from 2 identical credential strippers). validatePath (shared path traversal guard). DNS cache TTL 5s (reduced from 30s) |
| `src/lib/format.mjs` | DOMPurify + Readability + turndown output |
| `src/lib/crawl.mjs` | BFS crawl engine (async generator). SEC-052: prototype guard on tierHint. SEC-064: crawl progress logging (start + completion with stats). SEC-066: informational warning when robots.txt checking disabled, checkpoint v2 depth restore. SEC-068: HTML truncation to 500KB per page to prevent memory blowup |
| `src/lib/extract.mjs` | Structured CSS extraction |
| `src/lib/scrape.mjs` | Shared scrape orchestration: scrapeUrl extracted from serve.mjs — SSRF validation, tier dispatch via autoEscalate/getRetryCount, formatOutput, WAF detection. Throws PagehaulError (SSRF_BLOCKED) on blocked URLs. Used by CLI (via serve.mjs re-export), HTTP, and MCP entry points |
| `src/lib/checkpoint.mjs` | Checkpoint/resume for long-running crawls (BFS state serialization). SEC-066: v2 stores depth alongside URL in queue (v1 lost depth on resume) |
| `src/lib/session.mjs` | Persistent browser sessions with cookie jar (Playwright userDataDir) |
| `src/lib/turnstile.mjs` | Cloudflare Turnstile/interstitial solver (best-effort, isolated module) |
| `src/lib/doctor.mjs` | Environment diagnostics (doctor subcommand): 6 checks (Node.js version via compareVersions, config file/values, browser via selectBrowser, network with 5s AbortSignal.timeout, RAM thresholds, SSRF self-test). Follows _real* + public wrapper testability pattern from extract.mjs |
| `src/lib/completions.mjs` | Shell completion generators for bash, zsh, fish. Subcommands sourced from SUBCOMMANDS set. Per-subcommand flags from SUBCOMMAND_FLAGS export. Flag value completions for --tier, --format, --browser, --wait-until. Generates bash (compgen/complete), zsh (compadd/compdef), fish (complete -c) scripts. Returns empty string for unknown shells |
| `src/lib/config.mjs` | Config file support: `loadConfig()` loads `scrape.config.json` from cwd or `~/.scrape/config.json`, merged with `DEFAULTS` export (tier, format, timeout, waitUntil, proxy, concurrency, tierCap, noCache, noRateLimit, verbose, quiet, headers, browser). CLI flags always override config file values |
| `src/tests/completions.test.mjs` | Shell completion tests: 5 tests covering bash/zsh/fish output format, subcommand presence in all shells, unknown shell returns empty. Commit 57f6664 |
| `src/tests/cli-bugfixes.test.mjs` | CLI bugfix tests: 10 tests covering unknown flag exit(1), --version format, --help subcommand output, server --host flag, crawl param guards |
| `src/tests/cli-colors.test.mjs` | ANSI color tests: 2 tests covering --help color output (respects NO_COLOR, respects !isTTY) |
| `src/tests/config-subcommand.test.mjs` | Config subcommand tests: 3 tests covering config display, config --path, config --raw |
| `src/tests/doctor.test.mjs` | Doctor subcommand tests: 3 tests covering node version check, config check, network check |
| `src/tests/init.test.mjs` | Init subcommand tests: 3 tests covering pagehaul init behavior |
| `src/.npmrc` | npm config hardening: ignore-scripts=true, save-exact=true, provenance=true — supply chain security |
| `.dockerignore` | Docker build context exclusions — keeps context lean by excluding node_modules, .cache, .git, .github, .claude, vault |
| `Dockerfile.full` | Full multi-stage Dockerfile (~450MB final): all 4 tiers with Chromium, multi-arch (linux/amd64+arm64), node:24-slim, non-root pagehaul user, HEALTHCHECK, EXPOSE 7717 |
| `Dockerfile.lite` | Lite multi-stage Dockerfile (~80MB final): HTTP-only tiers (ultralight+light), no Chromium, node:24-slim, non-root pagehaul user, HEALTHCHECK, EXPOSE 7717 |
| `docker-compose.yml` | Docker Compose: pagehaul-lite and pagehaul-full services, 2G memory limit, 7717:7717, restart unless-stopped |
| `SECURITY.md` | Security policy: 11-item threat model (SSRF via query params, cross-origin, DoS, non-loopback auth, SSRF via /crawl, /extract, /map sitemap), mitigations (SSRF DNS+CIDR+per-hop with DNS dedup mutex, non-loopback PAGEHAUL_API_KEY auth, DOMPurify+cheerio defense-in-depth HTML sanitization, CRIT-1 URI decode bypass fix, MED-11 markdown injection prevention, HIGH-4 raw HTML stripping, mXSS regression tests (7 mutation-based XSS cases covering SVG/MathML namespace confusion, encoding tricks, DOM clobbering), MED-2 --disable-webrtc, HIGH-1 WebSocket SSRF interception, MED-7 validatePath traversal prevention, MED-6 CSS selector 200-char cap, GAP-6 config validation, GAP-5 Readability 10s timeout, GAP-7 browser pool 120s context timeout), npm hardening (MED-8 lifecycle script isolation, MED-5 rebrowser-patches SHA integrity), server hardening (GAP-3 in-flight dedup failure isolation, MED-4 extract cache key isolation, HIGH-3 crawl memory guard), dependency audit, known limitations, reverse proxy patterns for LAN/TLS, supply chain hardening (installer git commit pinning + SHA-256), version pinning strategy (exact exec vs caret import) |
| `.env.example` | Env vars: PLAYWRIGHT_BROWSERS_PATH=0, CHROMIUM_PATH (optional), PAGEHAUL_BROWSER, NODE_OPTIONS=512MB, NODE_ENV=production, PAGEHAUL_PORT=7717 |

## Commands

```bash
cd src && npm test                    # Lint + format + 951 tests
cd src && npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs
cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore
node src/scrape.mjs scrape https://httpbin.org/html --tier=ultralight  # Smoke test
```

```bash
docker compose up pagehaul-lite          # HTTP-only variant (~80MB image)
docker compose up pagehaul-full          # All tiers with Chromium (~450MB)
docker compose run --rm pagehaul-lite scrape https://httpbin.org/html --tier=ultralight --format=markdown  # CLI mode
docker build -f Dockerfile.lite -t pagehaul/scrape:lite .  # Build lite image
docker build -f Dockerfile.full -t pagehaul/scrape:full .  # Build full image
```

## Coding Rules

- **ES modules** — always `.mjs` extension, `import`/`export` syntax
- **CJS interop** — use `createRequire(import.meta.url)` for packages without ESM exports (cheerio, Readability, turndown, happy-dom)
- **Error handling** — every tier catches errors and falls through; never crash on one tier's failure
- **Memory budget** — assume 2.7GB RAM device; Chromium flags must stay aggressive
- **No telemetry, no eval, no eval-like constructs** — security boundary
- **User-Agent** — default spoofs Android Chrome 120 on Redmi 4; do not change without reason
- **Node.js imports** — all Node.js built-in imports use the `node:` prefix scheme (`node:fs`, `node:path`, `node:url`, `node:module`, `node:child_process`); bare import names are not used

## Testing

```bash
cd src && npm test    # Run all tests (includes ESLint + Prettier + 951 tests: unit, regression, adversarial, security, performance, edge-cases, e2e, reliability)
cd src && npm run test:fast    # Fast subset: unit tests only (excludes integration, regression, adversarial, E2E smoke)
cd src && npm run test:regression    # Issue-traced regression tests (20 tests)
cd src && npm run test:adversarial    # Hostile input tests (107 tests)
cd src && npm run test:integration    # Integration tests (no network — uses mock HTTP server, 4 files, 43 tests)
cd src && npm run test:security    # Security tests (SSRF, XSS, injection, auth)
cd src && npm run test:performance    # Performance tests (latency SLOs, concurrent load)
cd src && npm run test:edge-cases    # Edge case tests (boundary conditions, error paths)
cd src && npm run test:e2e    # E2E tests (CLI, MCP, Docker, user scenarios)
cd src && npm run test:reliability    # Reliability tests (race conditions, state management)

# Run fetch-specific tests (uses --experimental-test-module-mocks)
node --experimental-test-module-mocks --test src/tests/fetch.test.mjs
```

## Gotchas

- `happy-dom` replaces jsdom (~30-50% memory reduction) — provides `Window` + `DOMParser` for DOMPurify and Readability. DOMPurify's `<script>` strip doesn't work with happy-dom. `cleanHtml` uses cheerio defense-in-depth: strips script/style/noscript/iframe/object/embed tags, on* handlers, and javascript: URIs. `_preCleanHtml` (runs before Readability only) does the same tag stripping for the markdown pipeline.
- Docker: two variants — lite (Dockerfile.lite, ~80MB, HTTP-only tiers) and full (Dockerfile.full, ~450MB, all 4 tiers with Chromium). Build with `docker compose up pagehaul-lite` or `pagehaul-full`. Multi-arch: `docker buildx build --platform linux/amd64,linux/arm64 -f Dockerfile.full -t pagehaul/scrape:full .`. CHROMIUM_FLAGS="--no-sandbox --disable-setuid-sandbox" set by default in full image. SYS_ADMIN cap commented out in docker-compose.yml — only needed if Chromium sandbox fails on certain hosts.
- SSRF browser interceptor (browser.mjs): `page.route('**/*')` registered AFTER block patterns — Playwright applies routes LIFO, so this fires FIRST on every request (sub-resources, redirects, navigation). Uses `validateFinalUrl` for IP validation. Block patterns (ads/trackers) become dead code since the interceptor catches everything first, but they remain for defense-in-depth if the interceptor is ever removed.
- WebSocket SSRF interception (HIGH-1, browser.mjs): `page.route('**/*')` doesn't intercept WebSocket upgrade requests. `page.routeWebSocket('**', handler)` (Playwright 1.58+) closes this gap — validates `ws.url` via `validateFinalUrl`, calls `ws.abort` on blocked destinations.
- `patch-playwright.sh` must be re-run after every `npm update playwright-core` — patches `process.platform` check to accept `"android"`
- `--no-sandbox` is mandatory on Android/Termux — no workaround exists
- `PLAYWRIGHT_BROWSERS_PATH=0` prevents Playwright from downloading its own Chromium
- `CHROMIUM_PATH` env var must point to Termux chromium-binary; Chromium not found emits a warning at import time
- Cache key = SHA-256 hash of normalized `url|tier|format`, hex-encoded, truncated to 64 chars — cache is tier+format specific
- `PAGEHAULT_PORT` env var sets the server port (fallback to `--port` flag, then 7717). `PAGEHAULT_HOST` env var sets the bind address (fallback to `--host` flag, then `127.0.0.1`).
- Undici ProxyAgent loaded via try/catch — proxy support silently disabled if undici is unavailable (Node &lt; 18)
- `--proxy-list` creates a round-robin rotator; each URL in a batch chunk gets the next proxy
- `robots.txt` is opt-in via `--check-robots` flag — not checked by default (unlike what earlier docs said)
- `robots.txt` cache (robots.mjs): Entries expire after 1 hour (ROBOTS_CACHE_TTL=3600000). Cache lookup checks `cached.expiresAt` — expired entries are deleted before re-fetch. Matches DNS cache TTL pattern in ssrf.mjs.
- MCP server runs over stdio — no HTTP server, no network port. It imports `scrapeUrl` from `serve.mjs` but does not start the HTTP server.
- MCP test file (`mcp.test.mjs`) imports `handleRequest` directly — tests exercise the JSON-RPC handler without needing a transport layer.
- impit (Plan 06): Manual redirect loop (same pattern as fetchLight). SSRF per-hop validation via validateFinalUrl. Proxy fallback: both fetchUltraLight and fetchLight retry without proxy when the proxied request fails (dual try/catch — first with proxy, fallback without). Errors from the direct fallback throw the original proxy error, not the fallback error.
- rebrowser-patches (patches.mjs): CLI-only (no JS API) — applied via `applyRebrowserPatches` at runtime in `launchScrape`. Extracted from inline execFileSync code in browser.mjs (commit 82204fb). APPLY TO CHROMIUM ONLY. Applying to Firefox (Marionette, not CDP) is at best a no-op, at worst a crash. NOTE: Patches don't apply to playwright-core 1.61.0+ (bundled architecture); will work when playwright-core is upgraded/downgraded to an unpackaged version.
- Native markdown (Plan 06): `Accept: text/markdown` header falls through to normal pipeline if server ignores it. Return type preserved via `\x00MD:` prefix marker — formatOutput checks prefix, strips it, returns text as-is. No interface change needed.
- Browser pool (Plan 06): Pool reuses one Chromium with incognito contexts. Bypasses `launchScrape` entirely. Single-URL scrapes still use `launchScrape`. Pool must be closed in signal handler alongside `triggerShutdown` — pool close is idempotent. Pool restart TTL + mutex fix (commit b1bac2a): prevents concurrent close/restart races when multiple URLs finish near-simultaneously.
- Crawl (Plan 06): SSRF validation on EVERY discovered link before BFS queue entry (defense-in-depth — not just at fetch time). Additionally, SSRF-blocked URLs are filtered from the yielded `links` array so consumers never see internal IPs (fix ee1a966, 3 lines). HTTP tiers only (no browser, saves RAM on 2.7GB devices). Returns raw HTML, not formatted (saves Readability overhead). HTTP `/crawl` endpoint enforces rate limit and concurrency semaphore (same as `/scrape`) — streaming JSONL via chunked transfer encoding, per-page errors as `{$error: ...}` lines. CLI uses `crawl` subcommand (`--crawl` modal flag deprecated but still works with warning).
- Extract (Plan 06): Bypasses `scrapeUrl` — fetches HTML directly via `fetchLight` + `validateUrl` (CLI `extract` subcommand and HTTP `/extract` both use the same pattern). Different return type (JSON object with fields, not formatted string). Uses separate cache key: `format: 'extract'`. HTTP `/extract` has no rate limit or concurrency semaphore — HTTP-only tiers only, no browser OOM risk. CLI `--extract` modal flag deprecated but still works with warning.
- Cookie consent banner detection (quality.mjs): detectCookieBanner checks 9 CMP providers via fixed-string matching (not regex). Case-insensitive, no false-positives from script attribute values. Does NOT trigger auto-escalation — browser tiers can't click cookie accept buttons either.
- RAM benchmark (benchmark/bench.mjs): Run with `node benchmark/bench.mjs [--url=<url>] [--iterations=<n>] [--mock] [--save-baseline] [--check-baseline]`. Uses process.memoryUsage for RSS measurement, calls forceGC before each measurement. Browser tiers use CDP Performance.getMetrics for JSHeapUsedSize. Uses BenchmarkTracker from benchmark/helpers/benchmark-tracker.mjs (moved from src/tests/helpers/) for per-tier stats (avg, min, max, p95, memory delta, quality score). --mock uses deterministic mock server. --save-baseline/--check-baseline enables regression detection (>20% fails). Browser tier imports from browser.mjs (was fetch.mjs). Defaults: https://httpbin.org/html, 3 iterations.
- PID-tracked cleanup (SEC-018, browser.mjs + scrape.mjs): `_activeBrowsers` Set tracks live Chromium instances via `_trackBrowser`/`_untrackBrowser`. On SIGINT/SIGTERM, `closeBrowserPool` closes the pool browser, then `triggerShutdown` iterates `_activeBrowsers` calling `browser.close` on each. pkill fallback narrowed from `'chromium'` to `'chromium.*--headless'` to avoid killing Electron apps.
- Cache security (SEC-011/SEC-012/SEC-013/SEC-028, cache.mjs): SHA-256 hash keys replace base64url (prevents filename collision/sniffing), files 0o600/dir 0o700 permissions, one-time startup sweep clears expired files accumulated across restarts, credential stripping in `normalizeUrl` removes username/password.
- Proxy credential stripping (SEC-026, browser.mjs + browser-pool.mjs): `--proxy-server` flag strips username/password before passing to Chromium — visible in `ps aux` process listings. Both `launchScrape` (browser.mjs) and `createBrowserPool` (browser-pool.mjs) use `stripUrlCredentials` from `ssrf.mjs` (was inline URL parsing).
- Screenshot path safety (SEC-015/SEC-025, browser.mjs): `realpathSync` + `path.sep` suffix on `startsWith` prefix check prevents path traversal. Random 6-char suffix on filenames prevents concurrent-collision overwrites.
- CHROMIUM_PATH validation (SEC-023, browser.mjs): Binary path validated via `existsSync` before launch with explicit warning — prevents cryptic Chromium launch failures from missing binaries.
- Browser pool mutex (SEC-024, browser-pool.mjs): `_urlCount++` moved inside `mutex.run` — prevents TOCTOU race between count check and context creation at TTL boundary.
- YAML front matter injection (SEC-021/SEC-022, format.mjs): `_escapeYamlValue` helper escapes backslashes, double quotes, newlines, and Unicode line/paragraph separators (\x85, U+2028, U+2029) in YAML double-quoted strings. Markdown link text newlines stripped to prevent markdown syntax breakage.
- javascript: URI defense (SEC-019, format.mjs): `cleanHtml` now checks all URIs case-insensitively (`/javascript:/i` instead of `/^javascript:/`) — catches `JavaScript:`, `JAVASCRIPT:`, etc.
- MCP generic errors (SEC-027, mcp.mjs): `_mcpError` helper logs detailed error server-side, returns generic message to client — prevents internal path/schema leaks. Applied to all 4 tool handlers.
- MCP stdin processing (SEC-009, mcp.mjs): `readline` replaces raw `stdin.on('data')` — processes lines sequentially, eliminates the `_buffer` race condition from concurrent data events.
- Server info leak fix (SEC-020, serve.mjs): `GET /` endpoint no longer exposes version number — only endpoint listing and defaults. Unauthenticated callers get no implementation detail.
- In-flight request dedup (SEC-017, serve.mjs): `_inflight` Map deduplicates identical concurrent scrape requests (keyed by `url|tier|format|selector`) — second caller waits for the first instead of launching a duplicate Chromium (~200-350MB RAM savings).
- Rate limiter map cap (SEC-016, serve.mjs): `_ipHits` Map capped at 1000 entries — prevents unbounded growth from spoofed/rotating IPs. Stale-IP pruning at ~1% probability per request.
- Crawl maxPages cap (SEC-007, serve.mjs): `/crawl` endpoint caps `maxPages` at 50 regardless of client value — prevents runaway crawl loops. MCP crawl handler also caps at 50.
- Starting fresh cache directory cleanup (cache.mjs): On first `cacheWrite`, one-time `_sweepExpired` removes any files older than TTL in `.cache/` — prevents stale entries from old versions from lingering indefinitely.
- redactUrl hash stripping (SEC-034, ssrf.mjs): `redactUrl` strips URL hash fragments before returning — prevents fragment-based URL parsing bypasses in downstream consumers. Returns `'[invalid URL]'` on `new URL` parse failure instead of raw string.
- SSRF validation-before-cache (SEC-035, serve.mjs): SSRF `validateUrl` runs before cache lookup — prevents cache serving on SSRF-blocked URLs that match a cache key.
- Query param type guards (SEC-036, serve.mjs + mcp.mjs): `isNaN` guards on server query params (port, timeout, concurrency, depth, maxPages) reject non-numeric values that would crash or confuse downstream parsers. MCP crawl handler also applies `Number` coercion + isNaN guards.
- Generic 500 errors (SEC-037, serve.mjs): All caught exceptions in request handlers return `{error: "Internal server error"}` — no path names, file references, or stack traces leaked to clients.
- Content-Security-Policy header (SEC-038, serve.mjs): Default CSP added to all HTML responses — `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:`. Prevents inline script injection in HTML error pages.
- Body size enforcement (SEC-039, fetch.mjs): `response.text` body checked against 50MB cap after full read — prevents OOM on large responses where `Content-Length` header is absent. Streaming check (SEC-005) handles the `Content-Length` present case.
- Pool crash auto-restart (browser-pool.mjs): `createBrowserPool` replaces crashed browser instance automatically on borrow — pool is non-recoverable only after restart also crashes.
- TurndownService singleton (format.mjs): `htmlToMarkdown` reuses a module-level `TurndownService` instance instead of creating one per call — avoids ~5-10ms setup overhead per conversion.
- `_preCleanHtml` dedup (format.mjs): `extractReadable` and `htmlToMarkdown` share a single `_preCleanHtml` call instead of each running their own — strips cookie banners/popups/modals once.
- Crawl norm lowercase (crawl.mjs): `norm` normalizes URLs to lowercase hostname — prevents same-domain check false negatives from case-sensitive hostname comparisons.
- CLI maxPages cap (scrape.mjs): `--crawl-max-pages` capped at 200 — prevents runaway crawl on CLI. HTTP and MCP entry points cap at 50 (stricter).
- Unknown flag warnings (args.mjs + scrape.mjs): unrecognized `--flags` are collected by `parseArgs` via `KNOWN_FLAGS` Set and reported to stderr, then `process.exit(1)` — catches typos like `--tiem=ultralight` before scraping starts. Multiple unknown flags reported on a single line (`Unknown flags: --X, --Y`).
- Server `--host` (scrape.mjs + serve.mjs): `scrape.mjs serve` now accepts `--host=<ip>` to control the bind address. Default remains 127.0.0.1; `--host=0.0.0.0` exposes the server externally.
- Crawl format output (scrape.mjs): `crawl` subcommand with `--format=markdown` or `--format=json` now applies `formatOutput` to each crawled page — adds a `content` field alongside the raw `html` field in JSONL output. Default crawl behavior (no --format) still returns raw HTML.
- Format/tier validation (scrape.mjs): `--format` and `--tier` values are validated early in `main` — invalid values (e.g. `--format=csv`) produce a clear error message instead of being silently consumed and failing later with a misleading "Provide a valid URL" error.
- MCP handler timeout (mcp.mjs): `_withTimeout` wraps every tool handler with a 120s timeout (matches browser tier timeout). A stuck handler (e.g. hung HTTP request) no longer blocks all subsequent requests on the stdio transport. Exported for testing.
- V8 heap cap (browser.mjs): `--js-flags=--max-old-space-size=256` added to CHROMIUM_BASE_FLAGS — prevents V8 OOM on large pages.
- DOM size cap (browser.mjs): `extractFromContext` enforces 50MB limit on `page.content` output — matches HTTP tier MAX_BODY_SIZE, prevents OOM during serialization.
- DOM navigation-failure recovery timeout (browser.mjs): `extractFromContext` wraps `page.content` in `Promise.race` with 8s timeout — prevents indefinite stall on low-RAM Android when Chromium navigation fails but DOM extraction hangs.
- rebrowser-patches caching (patches.mjs): `_patchApplied` boolean caches per-process patch result — avoids 1-5s `execFileSync` blocking call on every launchScrape.
- BFS visited ceiling (crawl.mjs): 50K unique URL ceiling on `visited` set — prevents unbounded memory growth on link-heavy sites.
- stripDataUri rule (format.mjs): TurndownService strips `data:` URI links from markdown output — prevents embedded HTML/JS in markdown via data URIs.
- YAML unicode escape (format.mjs): `_escapeYamlValue` covers Unicode line separator (\x85, U+2028, U+2029) in addition to \r\n — prevents YAML injection via exotic Unicode.
- Readability output sanitized (format.mjs): `article.content` goes through `cleanHtml` before turndown — defense-in-depth XSS prevention.
- DNS cache TTL reduced (ssrf.mjs): `DNS_CACHE_TTL` lowered from 30s to 5s, `DNS_FAIL_TTL` set to 2s — smaller TOCTOU window for SSRF mitigation.
- DNS lookup timeout (ssrf.mjs): 5s timeout on `dns.lookup` — prevents slow DNS server from stalling entire crawl.
- IPv4-mapped IPv6 rate limiting (serve.mjs): `normalizeIp` extracts embedded IPv4 from `::ffff:` addresses — ::ffff:127.0.0.1 and 127.0.0.1 now share the same rate limit bucket.
- Selector-aware cache (serve.mjs): cache key includes `selector` param — scoped extraction results cached separately from full-page results.
- Minimum crawl delay (serve.mjs): `/crawl` enforces minimum 1000ms delay — prevents SSRF amplification attacks via rapid-fire requests.
- Non-loopback TLS warning (serve.mjs): Server warns on startup when binding to non-loopback address — unencrypted HTTP traffic exposed on the network.
- Puppeteer-extra optionalDependencies removed (package.json): `puppeteer-extra` and `puppeteer-extra-plugin-stealth` deleted from optionalDependencies. No longer installable or needed — browser tier uses playwright-core exclusively.
- CI SHA pinning (ci.yml): All GitHub Actions pinned to commit SHAs instead of semver tags — prevents supply chain attacks from tag mutability.
- CI permissions (ci.yml): `permissions: contents: read` at workflow level — least-privilege GITHUB_TOKEN scoping.
- CI audit level (ci.yml): `npm audit --audit-level=moderate` (was `high`) — blocks on moderate CVEs for tighter supply chain security.
- scrape.sh strict mode (scripts/scrape.sh): Added `set -euo pipefail` — fails fast on pipeline errors, unset variables, and failed commands.
- Crawl param type guards (SEC-036, scrape.mjs + mcp.mjs): isNaN + negative/range guards added to crawl params (depth, maxPages, delay). `Number(args.maxPages) || 50` previously passed through negative values. Minimum 1000ms delay enforced in CLI crawl path to prevent SSRF amplification.
- Cache path leak fix (cache.mjs): `console.warn('[cache] write failed:', err.message)` changed to `err.code || 'write error'` — prevents cache directory path from leaking in error output.
- Browser URL redaction (browser.mjs): Error messages in `launchScrape` now include `redactUrl(url)` — browser engine failure messages no longer expose raw URLs with potential credentials/PII.
- Firefox launcher dedup (browser.mjs): Shared `launchFirefox` function extracted — used by both primary and fallback engine slots instead of duplicated inline launch code.
- Proxy fallback dedup (fetch.mjs): `_withProxyFallback(impl, url, options)` wrapper extracts the retry-without-proxy-on-failure pattern used by both `fetchUltraLight` and `fetchLight`. Eliminates duplicate try/catch blocks.
- getRetryCount extracted (engine.mjs): Retry count logic moved from inline in `autoEscalate` to exported `getRetryCount(tier)` function — used by both serve.mjs and scrape.mjs. HTTP tiers get 2 retries, browser tiers get 1.
- CI matrix update (ci.yml): Test matrix expanded to Node 20/22/24 with macOS runner (Node 24). CodeQL SAST scanning added. Code coverage upload via codecov on Ubuntu + Node 24. npm audit --audit-level=moderate (was --omit=dev, now includes dev deps). Docker job: build lite image, smoke test (ultralight tier HTTP), build full image.
- CODEOWNERS (CODEOWNERS): Security-sensitive paths (`ssrf.mjs`, `browser.mjs`, `browser-pool.mjs`) require explicit owner review.
- SEC-041 (patches.mjs): rebrowser-patches version allowlist — only v1.0.19 accepted. Unknown versions produce a console warning and skip patching, preventing supply-chain RCE via compromised rebrowser-patches.
- SEC-042 (serve.mjs): Non-loopback auth — `checkAuth` middleware requires `PAGEHAUL_API_KEY` Bearer token when `PAGEHAUL_HOST` is not 127.0.0.1/::1/localhost. `/health` remains unauthenticated. Auth state computed once at module init (not per-request).
- SEC-044 (mcp.mjs): MCP crawl memory cap — max 50 results or 10MB cumulative JSON, whichever hits first. `html` field stripped from each result to reduce memory. Prevents OOM on large crawls via MCP transport.
- SEC-047 (fetch.mjs + proxy-fallback.test.mjs): Proxy fallback retries only on connection-level errors (ECONNREFUSED, ETIMEDOUT, ENOTFOUND, ECONNRESET) — NOT on HTTP 4xx/5xx or SSL errors. Prevents silent fallback to direct (unproxied) connections on application-layer failures. `_withProxyFallback` exported for testing.
- SEC-050 (browser.mjs): WebRTC leak protection via `_getWebRtcFlags(proxyActive)` — adds `--disable-webrtc*` flags when proxy is active. Auto-blocked when proxy configured (not just when `--block-webrtc` flag set). Prevents Chromium from bypassing proxy via STUN/TURN, leaking real IP.
- SEC-051 (mcp.mjs): Sanitized error responses — `_mcpError` uses `safeMsg` (generic `Error ${action} ${redacted}`) instead of raw `err.message` to prevent internal path/schema leaks.
- SEC-052 (crawl.mjs + mcp.mjs): Prototype guard on `Object.entries` for tierHint — `Object.hasOwn` skip rejects inherited prototype properties that could inject unexpected tier values.
- SEC-053 (format.mjs): CSS selector length cap at 200 chars in `formatOutput` — prevents ReDoS/catastrophic backtracking via overly long selectors. Null-safe optional chaining on OpenGraph/Twitter meta attr access (`?.replace`).
- SEC-054 (install.sh): INSTALL_DIR validation before bashrc alias write — rejects shell metacharacters (backtick, $, !, |, ;, &, <, >, quote) to prevent shell injection via crafted `TERMUX_SCRAPER_REPO`. Sanity checks directory exists before writing alias.
- SEC-055 (install.sh): Supply chain hardening — `npm ci --ignore-scripts` prevents postinstall scripts from executing during initial install. MED-8: removed `npm rebuild --ignore-scripts=false` that re-enabled lifecycle scripts (pagehaul has no native addons).
- SEC-057 (patch-playwright.sh + install.sh): SHA-256 hash verification of `coreBundle.js` before patching — warns and skips on mismatch. Prevents silent corruption when playwright-core version changes. Both scripts share the same expected hash (update both on playwright-core version bumps).
- SEC-063 (proxy.mjs): `redactProxy` always used when logging proxy URLs — redacts `user:pass` to `***:***`. Only use this function for proxy URL logging; never log raw proxy URLs.
- SEC-063 (fetch.mjs): `stripProxyCredentials` strips user:pass from proxy URL before passing to impit/native fetch — prevents proxy credential leak in process listings (ps aux). Shared by both HTTP tiers.
- SEC-064 (crawl.mjs): Crawl progress logging — `[crawl] starting: <redactedUrl> (depth=X, maxPages=Y)` at start and `[crawl] done: X pages fetched, Y URLs visited` at completion. Helps diagnose stalled/long-running crawls.
- SEC-064 (serve.mjs): Temp file write uses explicit `{ mode: 0o600 }` — restricts access on shared systems to owner-only.
- SEC-065 (serve.mjs): SIGHUP handler added alongside SIGTERM/SIGINT — force-exit extended to 10s with pkill fallback for orphaned chromium processes.
- SEC-066 (crawl.mjs): Informational warning when robots.txt checking disabled — `[crawl] robots.txt checking disabled — respect target site policies` logged to stderr.
- SEC-068 (crawl.mjs): HTML truncation to 500KB per page in crawl results — prevents memory blowup on large pages (news articles with embedded media, etc.). Truncated silently with `slice(0, 500*1024)`.
- SEC-068 (SECURITY.md): Version pinning strategy documented — exact-pin for exec'd packages (impit 0.14.2, rebrowser-patches 1.0.19), caret-pin for imported libraries (cheerio, dompurify, happy-dom, @mozilla/readability, turndown, playwright-core). Exact-pinning what you exec minimizes supply-chain RCE surface; caret-pinning what you import allows security patches without manual intervention.
- CLI early dispatch (scrape.mjs): Admin subcommands (doctor, config, completion, init) dispatch before scrape pipeline setup — they don't need browser, proxy, or URL validation. Dynamic imports keep the fast path lightweight.
- Unknown flags exit(1) (scrape.mjs): Unknown `--flags` cause `process.exit(1)` immediately (was just stderr warning). Catches typos like `--tiem=ultralight` before scraping starts. Multiple unknown flags reported on a single line.
- Config file precedence (config.mjs): CLI flags > `scrape.config.json` in cwd > `~/.scrape/config.json` > DEFAULTS. Config loaded via `loadConfig()`, never mutated — returns plain object.
- Doctor checks (doctor.mjs): `runDoctor()` runs 6 sequential checks (Node version, config, browser, network, RAM, SSRF). Follows _real* + public wrapper pattern for testability. Network check uses 5s AbortSignal.timeout.
- Color in --help (args.mjs): ANSI bold/dim/cyan for --help output — respects `NO_COLOR` env var and `!isTTY`. No new dependency, manual ANSI escape codes.
- `pagehaul config` subcommand: Shows current config path and merged values. `--path` prints config file location, `--raw` prints raw JSON.

### Scrapling Gap Closure Plan — Design Decisions

- **DoH dropped**: DNS-over-HTTPS evasion was considered for fingerprint hardening but dropped — it introduces SSRF divergence risk (DoH resolvers bypass pagehaul's DNS-level SSRF validation) and has no native Node.js support without a new dependency.
- **Canvas noise in extractFromContext**: Canvas fingerprint noise is injected in `extractFromContext` (browser.mjs) — the page is created there, not in `launchScrape`. This keeps the noise injection scoped to pages where we control the execution context.
- **Sessions use launchPersistentContext**: Playwright's `launchPersistentContext` is the only API that accepts a `userDataDir` for persistent state. `browser.newContext` does NOT accept `userDataDir`, so sessions cannot share browser instances with non-session pages.
- **Checkpoint stores normalized URLs**: All URLs in checkpoint files are pre-normalized via `crawl.mjs`'s `norm` (lowercased hostname). On restore, the `visited` Set is reconstructed from normalized URLs, ensuring BFS dedup works correctly after resume.
- **autoEscalate replaces direct fetch in crawl.mjs**: `crawl.mjs`'s mixed-mode routing uses `autoEscalate` from `engine.mjs` instead of calling fetch tiers directly — the try/catch in `autoEscalate` preserves continue-on-failure behavior across all tiers.
- **Tier matching is EXACT hostname**: Not hierarchical (no subdomain matching) — YAGNI. Exact hostname matching is simpler and covers all current use cases.
- **Behavioral change: ultralight-first crawl**: Crawl now starts with ultralight tier before light (was light-first). This is a deliberate behavioral change accepted to reduce RAM on crawl pages.
- **DomainRateLimiter as factory function**: `DomainRateLimiter` matches `retry.mjs`'s factory function pattern (not a class) — consistent with existing codebase conventions.
