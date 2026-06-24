# PLAN.md — pagehaul Roadmap

## Current Status: v1.4.0

Fully working 4-tier scraper with auto-escalation, cache, rate limiting, SSRF protection, login wall detection, content scoring, LRU cache, token budget, link footer, config file support, proxy support, batch concurrency, verbose/quiet modes, JSDoc annotations, smart installer with RAM detection, profile-based tier capping, structured data extraction, table extraction, robots.txt/sitemap support, URL normalization for cache dedup, CSS selector scoping, cross-platform browser auto-detection, Firefox support, and smart sudo handling.

## Completed (v1.1.0)

- ✅ SSRF protection (private IP blocking, scheme validation, post-redirect validation)
- ✅ Login wall detection (regex patterns on stripped HTML)
- ✅ Content scoring (text density heuristic, 0-100)
- ✅ Quality gate (score >= 40 && !loginWall && !hasEmptyBody)
- ✅ Bounded cache with LRU eviction (MAX_CACHE_ENTRIES=100)
- ✅ Token budget (SCRAPER_MAX_TOKENS env var)
- ✅ Link footer (deduplicated, resolved URLs in markdown)
- ✅ Error classification in withRetry (SSL non-retryable, rate limit backoff, OOM bail)
- ✅ Browser tier retry (all tiers wrapped in withRetry)
- ✅ Batch mode fix (process.exit → throw, continues past failures)
- ✅ Browser SSRF (validateFinalUrl after page.goto)
- ✅ IPv6 SSRF coverage (fd00::/8, fe80::/10, ::, ::ffff:, bare 0)
- ✅ page.content() timeout (8s Promise.race)
- ✅ Dead options parameter removed
- ✅ Relative URLs resolved in link footer
- ✅ Documentation synced (ARCHITECTURE.md, CHANGELOG.md, SECURITY.md)
- ✅ Smart installer: RAM detection → PROFILE=lite|full, conditional Chromium install
- ✅ Profile-based tier capping: PROFILE env var / --tierCap flag limits auto escalation
- ✅ TIER_ORDER loop replaces hardcoded cascade in autoScrape
- ✅ Structured data extraction: JSON-LD, OpenGraph, Twitter Card → metadata in JSON output
- ✅ Table extraction: HTML tables → { headers, rows, csv } in JSON output
- ✅ YAML front matter: --metadata flag adds structured metadata to markdown output
- ✅ CSS selector scoping: --selector=<css> extracts only matching element
- ✅ robots.txt + sitemap: --check-robots flag, --sitemap mode (new lib/robots.mjs)
- ✅ URL normalization: normalizeUrl() strips fragments, sorts params, removes www for cache dedup
- ✅ 71 tests passing (was 47, +24 new tests for Phase 1-3 features)

## Completed (v1.4.0)

- ✅ Browser auto-detection (lib/detect.mjs): detects Chromium, Chrome, Firefox, Edge via PATH scan + macOS /Applications/ paths
- ✅ Browser selection: PAGEHAUL_BROWSER env var, --browser CLI flag, config file support
- ✅ Firefox support via playwright-core (lighter alternative to Chromium, ~150-250MB)
- ✅ Resource tier labels: ⚡ Instant, 🟢 Light, 🟡 Medium, 🔴 Heavy
- ✅ Startup browser display: shows detected browser, stealth status, available tiers (--verbose)
- ✅ Lazy detection: browser detected on first scrape call, not module import
- ✅ Installer sudo improvements: try without sudo first, prompt with exact command, sudo ONLY for apt install chromium-browser
- ✅ Installer browser detection: detects installed Chrome/Firefox/Chromium before asking to install
- ✅ Installer browser choice menu: use existing browser (no sudo) vs install Chromium vs lite profile
- ✅ Marketing repositioning: "Lightweight web scraper CLI — runs anywhere, even on your phone"
- ✅ README comparison table: pagehaul vs crawl4ai vs firecrawl with hard numbers
- ✅ README Browser Support section: auto-detection, --browser flag, resource labels
- ✅ README Termux section: dedicated niche angle for AI agents on Android
- ✅ 200 tests passing (was 178, +22 new detect tests + pre-existing network tests mocked)

## Short-Term Fixes

### 1. ✅ Automated tests
- **What**: Create `tests/scrape.mjs` using Node's built-in test runner (`node --test`)
- **Status**: Done — 71 tests covering SSRF, login wall, content scoring, quality gate, cache, HTML cleaning, markdown conversion, CLI parsing, verbosity, tier order, URL normalization, metadata extraction, table extraction, new CLI flags

### 2. Install.sh placeholder URL
- **What**: `YOURNAME` in GitHub URL needs to be replaced with actual repo owner
- **Status**: 🔲 Open — user handles manually before publishing

### 3. ✅ update.sh cache path
- **Status**: Already correct — false positive in original PLAN.md

### 4. ✅ Wire --timeout and --wait-until
- **Status**: Done — forwarded through runScrape → autoScrape → all tiers

## Medium-Term Improvements

### 5. ✅ JSDoc annotations
- **Status**: Done — all exported functions across all 8 modules documented

### 6. ✅ Config file support
- **Status**: Done — `scrape.config.json` in cwd or `~/.scrape/config.json`, CLI always wins

### 7. ✅ CHROMIUM_PATH validation
- **Status**: Done — `fs.existsSync` check at startup, warns with install instructions

## Long-Term / Nice-to-Have

### 8. ✅ Proxy support
- **Status**: Done — `--proxy=<url>` via undici ProxyAgent (HTTP tiers) + Chromium `--proxy-server` flag

### 9. ✅ Batch concurrency
- **Status**: Done — `--concurrency=<n>`, chunked Promise.allSettled, capped at 4

### 10. ✅ Batch progress
- **Status**: Done — `[3/10] avg 2.1s, ~15s remaining` under --verbose

### 11. ✅ Verbose/quiet modes
- **Status**: Done — `--quiet` suppresses all stderr except errors, `--verbose` adds tier details

## Future Work — Benchmark Suite

### 12. Build automated quality benchmark (50-page test set)
- **What**: Curate 50 test URLs across 5 categories, with manual quality scoring. Automate extraction precision, token efficiency, tier accuracy, and anti-detection rates.
- **Categories**: 10 static HTML, 10 JS-heavy, 10 SPAs, 10 paywalled/walled-garden, 10 anti-bot protected
- **Metrics**:
  - Content extraction precision (% of output that's real article text)
  - Token efficiency (tokens in markdown output vs raw HTML)
  - Tier accuracy (% of auto-mode picks that get first-try success)
  - Anti-detection bypass rate (% of bot-protected sites that return real content)
  - Latency per tier (p50/p95)
- **Why**: No scraper has a reproducible, public benchmark. This would be a genuine differentiator.
- **Status**: 🔲 Not started

### 13. Anti-detection improvements (proxy rotation, fingerprint randomization)
- **What**: Add proxy rotation support (--proxy-chain), user-agent rotation, and WebDriver flag randomization
- **Why**: Crawl4AI, Firecrawl, ScrapingBee all have proxy networks. pagehaul's stealth is basic (TLS randomization + puppeteer-extra). This is the main competitive gap.
- **Status**: 🔲 Not started

### 14. CAPTCHA solver integration (optional, opt-in)
- **What**: Optional integration with local CAPTCHA solvers (2captcha, capsolver, or local ML models)
- **Why**: Some sites require CAPTCHA solving. Not core functionality — opt-in only, with clear cost/latency tradeoffs.
- **Status**: 🔲 Not started

---

## Known Issues to Fix

| Issue | Severity | Status |
|-------|----------|--------|
| `jsdom` not in `package.json` | HIGH | ✅ Fixed |
| No `.gitignore` | LOW | ✅ Fixed |
| `package.json` `"type"` was `"commonjs"` but main is `.mjs` | LOW | ✅ Fixed |
| `RATE_LIMIT_FILE` unused constant | LOW | ✅ Removed |
| `sleep()` helper unused | LOW | ✅ Removed |
| `--no-cache` was parsed but never checked | MEDIUM | ✅ Fixed |
| fetchUltraLight overrode got-scraping headers (defeating anti-detection) | HIGH | ✅ Fixed |
| process.exit(1) aborting batch mode | HIGH | ✅ Fixed |
| No SSRF redirect validation in browser tiers | HIGH | ✅ Fixed |
| Silent browser engine failure in launchScrape | MEDIUM | ✅ Fixed |
| Incomplete IPv6 SSRF coverage | MEDIUM | ✅ Fixed |
| page.content() no timeout in error path | MEDIUM | ✅ Fixed |
| Dead options parameter in HTTP tier functions | LOW | ✅ Fixed |
| Relative URLs in link footer | LOW | ✅ Fixed |
| install.sh placeholder YOURNAME URL | MEDIUM | 🔲 Open |
| update.sh wrong cache path | LOW | ✅ Already correct |
| --timeout/--wait-until not wired through runScrape | MEDIUM | ✅ Fixed |
