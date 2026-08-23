# Changelog — pagehaul

## [0.2.0] — 2026-08-16

### Added
- **SKILL.md** — AI agent onboarding document for Claude Code / Cursor integration
- **docs/pagehaul-vs-competitors.md** — Feature comparison against Firecrawl, Crawl4AI, fastCRW, and Scrapling

### Changed
- **MCP protocolVersion bumped to 2026-07-28** — aligns with latest MCP spec RC
- **README restructured for MCP-first** — Quick Start leads with MCP config; "For AI Agents" section updated
- **Dependency count corrected** — "8 dependencies" (was "7")

### Fixed
- **detectWaf signature mismatch** — `index.d.ts` corrected from 2-param to 1-param matching `waf.mjs`

### Added
- **Programmatic API** — `lib/index.mjs` exports `scrapeUrl()`, `crawl (generator)`, `extractStructured()` for library use
- **Examples directory** — `examples/` with programmatic API usage samples
- **CodeQL SAST scanning** in CI pipeline
- **Release Please** automated release workflow
- **Browser pool integration tests**
- **MCP happy-path tool tests**
- **scrapeUrl() tests** for shared pipeline

### Security
- **Browser-tier SSRF interceptor** — `page.route()` validates every outbound request in `extractFromContext()`. Prevents attacker-controlled redirect to cloud metadata.
- **cleanHtml script/style tag stripping** — HTML output now strips `<script>`, `<style>`, and event handlers. DOMPurify + happy-dom doesn't strip `<script>` tags — cheerio defense-in-depth fills the gap.
- **MCP crawl minimum delay guard** — Prevents abuse via negative or zero delay values.
- **IPv6 bracket stripping + Teredo/6to4 blocking** — `resolveAndCheck()` strips brackets from IPv6 hostnames before DNS lookup. Added `2001::/32` (Teredo) and `2002::/16` (6to4) to IPv6 BlockList.
- **NUL byte SSRF bypass guard** — Blocks URLs containing `\0` or `%00` before URL parsing. Node <24.17.0 truncates hostnames at NUL bytes.
- **Per-hop SSRF validation for robots.mjs redirects** — OWASP-mandated redirect chain validation. Each hop re-validates scheme, DNS, and IP classification.
- **Rate limiting on /extract endpoint** — Sliding-window rate limit (30/min/IP) on the /extract endpoint.
- **Orphaned semaphore cleanup on timeout** — HTTP server cleans up orphaned concurrency semaphore entries when requests timeout.
- **MCP 120s timeout on tool handlers** — Prevents indefinite hangs when upstream fetch stalls.
- **Error message redaction in /crawl endpoint** — Crawl endpoint error responses now strip internal details.
- **Crawl depth cap at 10** — Server-side /crawl endpoint now caps maxDepth at 10.

### Changed
- **Version reset to 0.1.0** — Project was local-only during 1.x development. Reset to 0.1.0 for first public release on GitHub.
- **Replaced rebrowser-patches + playwright-core with patchright-core** — Playwright fork (Apache-2.0) with built-in Chromium stealth. Eliminates `execFileSync` monkey-patching of a third-party file. Runtime deps reduced from 8 to 7 (net: removed rebrowser-patches, added patchright-core). Dead dependency (rebrowser-patches: Chromium 136, 12 versions behind) fully removed.
- **Enriched MCP outputSchema** — All 4 MCP tools now declare accurate output schemas (scrape, crawl, extract, map). Helps LLM agents understand response shapes without sampling.

### Fixed
- **Flaky retry timing test** — Replaced absolute timing assertion with relative comparison.
- **Deterministic rate-limit map pruning** — Replaced probabilistic `Math.random() < 0.01` sweep with deterministic counter-based pruning (every 100 requests).
- **Non-HTTP URL error recovery guard** — `extractFromContext` error path now handles non-HTTP URLs gracefully.
- **robotsCache memory leak** — Added max-size cap (200 entries) with oldest-first eviction.
- **macOS sed compatibility** — `sed -i` in shell scripts now uses `.bak` suffix for BSD sed compatibility.
- **Shell safety improvements** — `install.sh` now uses `set -euo pipefail`. `install-verified.sh` adds macOS `shasum` fallback.
- **Semaphore release-fn pattern** (`serve-helpers.mjs`): `acquire()` returns release function instead of separate acquire/release pair
- **Browser-pool** (`browser-pool.mjs`): idempotent `close()`, idle-TTL eviction, `canAdmitBrowser()` hysteresis gate
- **Crawl checkpoint flush** (`crawl.mjs`): flush interval reduced, queue compaction every 1000 entries
- **Nonce MCP framing** (`mcp.mjs`): per-call `[BEGIN-{UUID}]`/`--END-{UUID}--` replaces session-static delimiter
- **Crawl defaults** (`crawl.mjs`): depth 2, maxPages 50 (was 10/100)
- **Regex hoist** (`format.mjs`): compile patterns once at module scope
- **page.close() in finally** (`browser.mjs`): guaranteed cleanup on extraction
- **Post-fetch DNS rebinding check** (`fetch.mjs`): impit tier validates URL after connection
- **Fresh DNS resolve on cache miss** (`fetch.mjs`): light tier dispatcher resolves DNS on cache expiry
- **Rate limit before auth** (`serve.mjs`): rate limit enforced before auth check
- **Config 0o600 permissions** (`admin-commands.mjs`): owner-only read/write
- **Crawl 100s deadline** (`serve-handlers.mjs`): wall-time cap before server.requestTimeout
- **Chromium memory tracking** (`crawl.mjs`): `activeBrowserCrawls * 300MB` added to RSS check
- **Streaming body reads** (`fetch.mjs`): `ReadableStream.getReader()` enforces MAX_BODY_SIZE on actual bytes
- **CLI crawl HTML strip** (`cli-commands.mjs`): HTML field removed from output
- **npm audit gate** (`release.yml`): `npm audit --audit-level=moderate` before publish
- **macOS RAM detection** — `install.sh` now detects RAM via `sysctl hw.memsize` on macOS.
- **isNaN guards** — CLI and MCP crawl parameters now reject non-numeric values.
- **Cache path leak** — Error messages no longer expose internal filesystem paths.
- **Package.json version alignment** — Aligned to `1.5.0` matching git tag.

### Changed
- **Refactored scrape.mjs** — Extracted `fetchAndExtract()`, mode handlers (`handleScrape`, `handleCrawl`, `handleExtract`), and `VERSION` to dedicated modules
- **Removed fetch.mjs barrel re-exports** — Updated all imports to direct module paths
- **Parameterized cache and retry** — Library use: `createCache()`, `createRetry()` accept options instead of reading globals
- **Code readability improvements** — Renamed `_yv` → `_escapeYamlValue` and `hasSPA_pattern` → `hasSpaPattern` for clarity
- **extract formatOutput() into per-format functions** — `formatMarkdown`, `formatHtml`, `formatJson` split from monolith
- **URL redaction in browser.mjs errors** — All error paths now use `redactUrl()` from ssrf.mjs

### Removed
- **puppeteer-extra dependency** — Benchmarks showed <5% stealth delta; `rebrowser-patches` covers critical evasions. Runtime deps reduced from 10 to 8.
- **Unused test helper** — Removed `setup-mocks.mjs` (zero imports anywhere).
- **Unused imports** — Cleaned up across source files.

### Docs
- **Replaced "anti-detection" language** — 7 locations across README, ARCHITECTURE, TROUBLESHOOTING, install.sh. Legal risk mitigation.
- **Rewrote ARCHITECTURE.md dependency table** — Updated to match actual 8 runtime deps (was listing removed packages)
- **Fixed dep count** — README now correctly says 8 runtime dependencies (was 10)
- **Added Responsible Use section** — README
- **Fixed SECURITY.md placeholder email** — Replaced with actual contact
- **Added SPDX license headers** to all source files
- **Added badges** — CI status, npm version, license to README
- **Fixed 6 misleading/stale comments** across source files
- **Synced CLAUDE.md root shadow** with vault source

## [1.4.0] — 2026-06-23

### Added
- **Browser auto-detection** (`lib/detect.mjs`): Detects installed Chromium, Google Chrome, Firefox, and Microsoft Edge via PATH scan (Linux) and `/Applications/` paths (macOS). Results cached after first call. Each browser classified with resource tier labels (⚡ Instant, 🟢 Light, 🟡 Medium, 🔴 Heavy) and stealth plugin compatibility.
- **`--browser` flag**: Explicitly choose which browser to use: `--browser=auto|chromium|chrome|firefox|edge`. Default: `auto` (detect best available). Wired through CLI, config file, and `PAGEHAUL_BROWSER` env var.
- **Firefox support**: Chromium tiers now work with Firefox via playwright-core when Firefox is detected or selected. Lighter alternative (~150-250MB) vs Chromium (~200-350MB). Note: puppeteer-extra stealth plugin is Chromium-only — Firefox uses playwright's built-in fingerprinting.
- **Startup browser info**: When no browser is found, prints a warning with installation instructions. Detected browsers show stealth compatibility.
- **Lazy detection**: Browser detection runs on first scrape call, not at module import, so the `--browser` CLI flag can override before detection runs.
- **Installer browser detection**: `install.sh` now detects installed browsers on non-Termux systems before prompting to install Chromium.
- **Installer browser choice menu**: When a browser is found, offers: [1] Use detected browser (no sudo) [2] Install Chromium (sudo) [3] Switch to lite profile.
- **Installer sudo philosophy**: sudo is ONLY used for `apt install chromium-browser` on non-Termux. Tries without sudo first. Prompts with exact command before elevation. User can decline and choose alternatives.
- **Installer detected .env**: Writes `CHROMIUM_PATH` to `.env` based on detected/installed browser instead of hardcoded Termux path.
- **22 new tests** (`tests/detect.test.mjs`): 22 tests covering browser detection paths, env var overrides, macOS paths, version parsing, selectBrowser preference, formatBrowserList output, printBrowserInfo callability. Total: 200 tests.
- **Pre-existing network tests mocked**: `fetchRobotsTxt` tests (`parses a real robots.txt`, `caches by domain`) no longer hit the network — mocked with `globalThis.fetch`.

### Changed
- **Marketing repositioning**: README headline changed from "A 4-tier intelligent web scraper for AI agents on Android/Termux" to "Lightweight web scraper CLI — runs anywhere, even on your phone". Subheadline: "Scrape any website from your terminal. Outputs clean Markdown for LLMs. 8 dependencies. Zero infrastructure. Free and private."
- **README structure reorganized**: New sections — "Why pagehaul" (6 bullets), "On Android / Termux" (dedicated niche section), "Browser Support" (auto-detection, --browser flag, resource labels), "pagehaul vs crawl4ai vs firecrawl" (comparison table with hard numbers).
- **README comparison table**: Replaced ScrapingBee/Playwright+Server comparison with crawl4ai/firecrawl focused table. Covers: dependencies, install size, min RAM, idle RAM, browser strategy, external services, mobile support, license.
- **README project structure**: Added `detect.mjs` to key files table.
- **`lib/fetch.mjs`**: Replaced hardcoded `CHROMIUM_PATH` with lazy detection-based selection. Firefox engine support in `launchScrape()`. Verbose JSDoc comments condensed to single-line (291→279 lines).
- **`lib/config.mjs`**: Added `browser: 'auto'` to defaults schema.
- **`scrape.mjs`**: Added `--browser` flag to help text. Browser display at startup via `printBrowserInfo()`. Detection cache reset when `--browser` flag is set.
- **`install.sh`**: Rewritten for cross-platform browser detection, smart sudo handling, browser choice menu. Updated `.env` generation with detected browser paths. Updated step messaging. (337→488 lines — shell installer, not subject to 300-line JS rule.)

### Fixed
- **Flaky network tests**: `fetchRobotsTxt` tests that hit `google.com` directly are now mocked — no network dependency.

---

## [1.3.0] — 2026-06-23

### Added
- **HTTP server mode**: `scrape serve` starts a local HTTP server on port 7717 (configurable via `--port` or `PAGEHAUL_PORT`). Endpoints: `GET /scrape?url=<url>`, `GET /health`, `GET /`. Returns JSON responses. Designed for AI agent consumption — Hermes, Claude Code, OpenAI agents can call `GET http://localhost:7717/scrape?url=<url>` instead of shelling out.
- **Server CORS**: Localhost-only CORS headers for agent access from browser-based tools.
- **Server SSRF protection**: All incoming URLs pass through the same `validateUrl()` checks as CLI mode.
- **QUICKSTART.md**: 10-step copy-paste guide for first-time users with zero terminal experience. Covers install, first scrape, file output, JSON format, and HTTP server.
- **Orchestration layer tests**: 53 new tests across 5 files covering `autoEscalate` (tier escalation, CAPTCHA/login/SPA detection), `withRetry` (error classification: SSL→throw, 429→backoff, OOM→throw), `rateLimit` (timing), `cacheRead`/`cacheWrite` (round-trip, TTL, LRU eviction), `formatOutput` (markdown/html/json branches, selector scoping, link dedup), `extractReadable`, and `fetchSitemap`. Total: 178 tests.

### Changed
- **CLI subcommand**: `scrape serve` now detected in `main()` — dynamically imports `serve.mjs` and starts the server.
- **README.md**: Added server mode to features table, updated "For AI Agents" section with HTTP endpoint, linked to QUICKSTART.md.
- **AGENTS.md**: Updated architecture pipeline to show dual entry points (CLI + HTTP), added serve.mjs to key files.

---

## [1.2.0] — 2026-06-22

### Added
- **UA rotation**: Embedded list of 40 real Chrome/Firefox/Edge/Safari user agents. Random selection per request defeats basic UA fingerprinting. `--no-rotate-ua` to disable.
- **CAPTCHA detection**: Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, and generic CAPTCHA keywords in scraped HTML. Reports type for transparency — no silent failures on challenge pages.
- **Proxy rotation**: `--proxy-list=<file>` reads proxies from file (one per line) or comma-separated env var. Round-robin selection per URL in batch mode.
- **Custom headers**: `--header="Key: Value"` (repeatable) adds custom HTTP headers to all tiers. Config file `headers` object supported; CLI wins on key collision.
- **Screenshot capture**: `--screenshot[=<dir>]` saves full-page PNG after Chromium scraping. Useful for debugging rendered output.
- **Browser context isolation**: Chromium tiers now use `createIncognitoBrowserContext()` — cookies, localStorage, and cache don't leak between scrapes. Critical for batch mode reliability.
- **New modules**: `lib/ua.mjs` (UA rotation), `lib/captcha.mjs` (CAPTCHA detection), `lib/proxy.mjs` (proxy list + rotator).
- **48 new tests**: UA rotation, CAPTCHA detection, proxy rotation, new CLI flags. Total: 95 tests.

### Changed
- **Quality gate updated**: `qualityPassed` now also requires `!captcha.detected` — CAPTCHA pages no longer pass the quality gate.
- **Auto-tier escalation**: Breaks early when CAPTCHA detected — escalating tiers won't help if the site is actively challenging.
- **fetchLight()**: Now uses `randomUA()` instead of hardcoded user agent.
- **Chromium tiers**: UA set via `randomUA()` + custom headers merged via `setExtraHTTPHeaders()`.
- **Batch mode**: Rotates proxy per URL when `--proxy-list` is set.

---

## [1.1.0] — 2026-06-22

### Added
- **Interactive profile selection**: Installer now asks users to choose between lite and full profiles, with recommendation based on detected RAM.
- **Resource warnings**: Clear messages about memory requirements for each profile.
- **Permission handling**: Checks directory writability before installing; non-Termux apt fallback with sudo.
- **Missing tool detection**: Warns about missing curl, git, node, npm before proceeding.
- **CLI flags**: `--yes`/`-y` (skip prompts), `--dry-run`, `--help` for non-interactive installs.

### Changed
- **install.sh**: Rewritten with interactive prompts, RAM detection, and graceful permission handling.
- **End message**: Shows how to switch profiles: `PROFILE=full bash install.sh`.

---

## [1.0.0] — 2026-06-22

First public release. Fresh versioning — all internal pre-release history is preserved in git.

### Added
- **Config file support**: Load defaults from `scrape.config.json` in cwd or `~/.scrape/config.json`. CLI flags always override.
- **Proxy support**: `--proxy=<url>` routes all tiers through an HTTP(S) proxy — got-scraping (dispatcher), native fetch (undici ProxyAgent), Chromium (`--proxy-server` flag).
- **Batch concurrency**: `--concurrency=<n>` processes URLs in parallel chunks (default: 1, max: 4). Chunked approach prevents OOM on 2.7GB RAM devices.
- **Batch progress**: `--verbose` shows per-URL average time and ETA during batch processing.
- **Verbose/quiet modes**: `--verbose` shows tier selection details and timing. `--quiet` suppresses all stderr except errors for clean piped output.
- **CHROMIUM_PATH warning**: Startup warning when Chromium binary is not found at the expected path.
- **JSDoc annotations**: All exported functions across all 8 modules documented.
- **12 new tests**: parseArgs (10 tests), setVerbosity (2 tests) — total test count: 47.

### Changed
- **Version reset**: Fresh v1.0.0 for public release. Internal v2.x history preserved in git.
- **Help text**: Updated with all new CLI flags (proxy, concurrency, verbose, quiet, timeout, wait-until).
- **install.sh**: `YOURNAME` placeholder replaced with `TERMUX_SCRAPER_REPO:?` fail-fast — users set the env var before running.

### Fixed
- **False positive (item #3)**: `update.sh` cache path was already correct — not a bug.

---

## [2.3.0] — 2026-06-20

### Added
- **Module split**: Extracted 6 focused modules from 766-line monolith into `src/lib/` (ssrf, quality, cache, fetch, format, retry). Entry point reduced to ~220 lines.
- **Automated tests**: 35 unit tests using Node's built-in test runner (`node:test`) covering SSRF validation, login wall detection, content scoring, quality gate, cache keys, HTML cleaning, and markdown conversion.
- **"Why" comments**: Decision rationale added to 8 non-obvious code locations (puppeteer silent failure, viewport/UA values, regex SSRF, score threshold, Promise.race timeout, retry limits, balanced tier quality gate).
- **Dev Container**: `.devcontainer/devcontainer.json` for desktop development (Node 24 + Chromium).
- **Git repository**: Initialized with `.gitignore`, `.node-version` (24.16.0), and initial commit.
- **Main() guard**: `scrape.mjs` no longer executes `main()` when imported by tests.

### Fixed
- **SSRF regex (critical)**: Removed `$` anchor from `PRIVATE_IP_RE` — the `$` meant `^127\.$` only matched the literal string `127.`, never `127.0.0.1`. All private IPs were silently passing validation. This was a pre-existing bug since v2.1.0. Caught by the new test suite.

### Changed
- **Architecture docs**: Updated ARCHITECTURE.md with new module structure and data flow.
- **CLAUDE.md**: Updated key files table, testing instructions, and project structure.
- **README.md**: Updated project structure section to reflect module split.

---

## [2.2.0] — 2026-06-20

### Added
- **SSRF Protection**: Blocks private IPs (RFC 1918, loopback, link-local, IPv6 ULA/link-local) and non-HTTP schemes. Validates URLs before scraping and validates final URLs after redirects in all tiers (HTTP + browser).
- **Login Wall Detection**: Regex patterns against stripped HTML text (not raw HTML, to avoid false positives from attributes/metadata). Detects "sign in to continue", "members only", "captcha", etc.
- **Content Scoring**: Text density heuristic — ratio of non-link text to total body text, scaled 0-100. Used in auto mode to decide whether to escalate tiers.
- **Quality Gate**: `qualityPassed = contentScore >= 40 && !loginWall && !hasEmptyBody` — replaces simple boolean checks.
- **Bounded Cache**: LRU eviction at 100 entries. Cache no longer grows unbounded.
- **Token Budget**: `SCRAPER_MAX_TOKENS` env var truncates markdown output (~4 chars/token).
- **Link Footer**: Deduplicated, resolved URL list appended to markdown output (like Jina Reader's X-With-Links-Summary). Relative URLs resolved against base URL.
- **Error Classification**: `withRetry` now classifies errors: SSL/DNS non-retryable (throw immediately), rate limit (exponential backoff), OOM (bail immediately), generic (linear backoff).
- **Browser Tier Retry**: All tiers (including balanced/heavy) now wrapped in `withRetry` for error classification consistency.

### Fixed
- **Batch mode abort**: `process.exit(1)` replaced with `throw` in `runScrape` — batch mode now continues past failing URLs.
- **Browser SSRF gap**: `launchScrape` now calls `validateFinalUrl()` after `page.goto()` to catch redirect-based SSRF attacks.
- **Silent engine failure**: `launchScrape` now logs puppeteer-extra launch errors before falling through to playwright.
- **IPv6 SSRF coverage**: Extended `PRIVATE_IP_RE` to block `fd00::/8`, `fe80::/10`, `::`, `::ffff:` IPv4-mapped, and bare `0`.
- **page.content() timeout**: Error path in `launchScrape` now uses `Promise.race` with 8s timeout to prevent 30s hang.
- **Dead parameter**: Removed unused `options` parameter from `fetchUltraLight` and `fetchLight`.
- **Relative URLs in link footer**: All hrefs now resolved against base URL before output.
- **Case-insensitive javascript: check**: Link filter now uses `/^javascript:/i` instead of string prefix.

### Changed
- **Error handling**: `runScrape` now throws instead of calling `process.exit(1)`. `main()` catches and exits with code 1. `runBatch` catches per-URL and continues.
- **Architecture docs**: Updated dependency versions, added SSRF/login wall/content scoring/LRU cache features, fixed tier diagram.

---

## [2.1.0] — 2026-06-16

### Added
- **`--timeout=<ms>` option**: Configure request timeout per tier (ultralight: 20000ms, light: 15000ms, balanced: 25000ms, heavy: 45000ms)
- **`--wait-until` option**: Control Chromium navigation wait strategy (domcontentloaded|networkidle)
- **`puppeteer-core` dependency**: Required peer dependency for puppeteer-extra on Android

### Fixed
- Puppeteer stealth now works correctly on Android with puppeteer-core
- Auto-tier now passes timeout options correctly to all tiers
- Timeout handling improved for anti-bot sites (Reuters, AP News)

---

## [2.0.0] — 2026-06-13

### Added
- **4th tier (ultralight)**: `got-scraping` anti-detection HTTP client — handles ~70% of pages without launching a browser
- **Markdown output**: `--format=markdown` via Mozilla Readability + turndown — saves 5-10x tokens for LLM consumption
- **JSON output**: `--format=json` — structured output with title, excerpt, content text, links, metadata
- **Mozilla Readability integration**: Automatic article extraction strips nav, ads, sidebars, comments
- **Anti-detection**: `puppeteer-extra` + `puppeteer-extra-plugin-stealth` for Chromium tiers — evades Cloudflare and headless browser detection
- **Disk cache**: 5-minute TTL cache in `src/.cache/` — second call to same URL returns instantly
- **Rate limiting**: 1.5s minimum interval between scrapes — configurable via `RATE_LIMIT_MS` constant
- **Retry logic**: 2 automatic retries with exponential backoff (1s, 2s delays)
- **Memory cap**: `NODE_OPTIONS=--max-old-space-size=512` — prevents OOM on 2.7GB RAM devices
- **One-line installer**: `install.sh` — sets up everything automatically
- **Full test matrix**: TESTING.md with 25+ test cases
- **Architecture docs**: ARCHITECTURE.md with system diagrams and data flow

### Changed
- **Tier system**: 3-tier → 4-tier (ultralight added as first pass)
- **CLI flags**: `--format` replaces implicit format selection; `--tier` explicit naming
- **Error handling**: All errors now logged with tier prefix for debugging
- **Chromium fallback**: Attempts puppeteer-extra first; falls back to playwright-core if unavailable

### Fixed
- **Memory leak**: Browser processes now properly terminated in `finally` blocks
- **Batch mode**: Fixed URL iterator to properly await each scrape before proceeding
- **Cache collisions**: Cache key now includes tier and format to prevent stale cross-format matches

## Development History (pre-release)

### Added
- Original 3-tier scraper (light/balanced/heavy)
- Android platform patch for playwright-core
- Auto-tier detection with content quality assessment
- Batch mode for URL lists
- Shell wrapper and maintenance scripts