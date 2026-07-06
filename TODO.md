# pagehaul — Pending Tasks

> Created: 2026-06-23. Updated 2026-06-24 (round-2 research + council complete).
> Round-1 research archived in `docs/research/round-1/`.
> Round-2 research archived in `docs/research/round-2/` (12 files).
> Round-2 prompt: `docs/research/ROUND-2-PROMPT.md`
> Council consultation: `docs/research/round-2/10-council-consultation.md`
> Reference this file when the user says "let's go through the todo"
> or starts a new session asking to continue work.

---

## 0. CRITICAL: Launch Blockers

> Must fix before any public release.
> These are CODE-LEVEL findings confirmed by both rounds of council review.
> Items marked [R2+] were new or escalated in round 2.

### 0a. ✅ DONE — SSRF: Resolve DNS + replace regex with net.BlockList
~~`src/lib/ssrf.mjs` validates hostname strings via regex, never resolves to IPs.~~
**Done:** `validateUrl()` now resolves DNS via `dns.lookup()` + CIDR blocking.
IPv6 ULA coverage expanded to `fc00::/7`. Redirect hook updated for got v14.
`fetch.mjs` adds SSRF validation in navigation-failure recovery path.
**Completed:** 2026-06-24

### 0b. ✅ DONE [x] — CLI command name mismatch
Project is "pagehaul." Installed command is `scrape`. README shows `pagehaul <url>`
but users type `pagehaul` → "command not found."
**Fix:** Add `"bin": { "pagehaul": "scripts/scrape.sh" }` to `src/package.json`.
Update install.sh alias from `scrape` to `pagehaul`.
**Effort:** 2h. **Files:** `src/package.json`, `install.sh`, `scripts/scrape.sh`
**Confidence:** VERY HIGH — 13/13 competitor CLIs match project name
**Completed:** 2026-06-24

### 0c. ✅ DONE [x] — Install script fails on first run
`install.sh` line 19 requires `TERMUX_SCRAPER_REPO` env var with no default.
The README one-liner doesn't set it → script errors immediately.
**Fix:** Set default `REPO_URL` for official repo, make env var an override.
**Effort:** 1h. **File:** `install.sh`
**Confidence:** VERY HIGH — install always fails
**Completed:** 2026-06-24

### 0d. ✅ DONE [x] — Add --version flag
13/13 competitor CLIs have it. Users can't identify their version for bug reports.
clig.dev lists as P0 ("GNU/POSIX standard, 1 line to add").
**Effort:** 15m. **File:** `src/scrape.mjs`
**Confidence:** VERY HIGH
**Completed:** 2026-06-24

### 0e. ✅ DONE [x] — Signal handling in CLI mode
Ctrl+C during Chromium scrape leaves orphan browser processes → OOM on 2.7GB devices.
Server mode has SIGTERM/SIGINT handlers; CLI mode does not.
**Fix:** Add SIGTERM/SIGINT/SIGHUP handlers with `browser.close()` in finally blocks.
Post-task orphan cleanup via `pkill`.
**Effort:** 1h. **File:** `src/scrape.mjs`
**Confidence:** HIGH
**Completed:** 2026-06-24

### 0f. ✅ DONE — Server: default bind 127.0.0.1 + rate limiting + auth
~~Server binds 0.0.0.0:7717 with no auth or rate limiting.~~
**Done:** Server defaults to `127.0.0.1` (PAGEHAUL_HOST override). Rate limiting
30/min per-IP sliding window. Concurrency semaphore max 2 browsers.
**Completed:** 2026-06-24

### 0g. ✅ DONE — DOMPurify for HTML output XSS
~~`cleanHtml()` in `format.mjs` strips `<script>` and `<style>` but NOT inline event handlers.~~
**Done:** `DOMPurify.sanitize()` integrated in `format.mjs` — strips event handlers, `javascript:` URIs, DOM clobbering, mXSS.
**Completed:** 2026-06-24

### 0h. ✅ DONE — MCP server adapter
~~All major competitors have MCP. The ecosystem hit 42,871 GitHub repos.~~
**Done:** MCP server implemented in `src/lib/mcp.mjs` — stdio JSON-RPC 2.0, tools/list, tools/call. Tests passing.
**Completed:** 2026-06-24

---

## 1. Code-Level Issues (Council-Identified)

> These are grounded in source review + R2 research.

### 1a. ✅ DONE — RAM claims: use ranges, add memory guard
Tier 2 claimed "~150-200MB" but Chromium baseline is 160-260MB. Real-world Tier 2: 250-400MB.
**R2 update:** Ranges now available. Chromium 137 aarch64: 200-350MB. Node: 30-50MB.
Android system overhead: 800MB-1.2GB on 2.7GB device. Remaining budget: 1.2-1.7GB.
**Fix:** Update docs to ranges. Publish measured data.
**Completed:** 2026-07-06 — RAM ranges updated in README.md, scrape.mjs header.

### 1b. Config file undocumented, no schema or example
`scrape.config.json` has zero user-facing docs. No schema, no example.
**R2 addition:** Should use XDG paths (`$XDG_CONFIG_HOME/pagehaul/config.json`)
with `~/.config/pagehaul/` fallback. Migration from `~/.scrape/` needed.
**Fix:** Create `scrape.config.json.example`. Add "Configuration" section to README.
Migrate to XDG paths with deprecation notice.
**Effort:** 2h.

### 1c. ✅ DONE — Readability fallback drops structure
When Readability fails (20-30% of pages), fallback is flat cheerio text →
single paragraph. All heading/list/link structure lost.
**R2 confirmation:** Readability has 290+ open issues, F1 0.674, no improvement
since v0.6.0. Defuddle is NOT a replacement (see 2f).
**Fix (short-term):** Fall through to turndown on cleaned HTML.
**Fix (long-term):** Evaluate defuddle as optional extractor for browser tiers only.
**Effort:** 1h (short-term), 4h (defuddle optional flag).
**Completed:** 2026-06-24

### 1d. ✅ DONE — process.exit() in importable code
`runBatch` and `runScrape` contain `process.exit(1)` calls.
**Fix:** Replace with thrown errors. Let `main()` handle exit codes.
**Effort:** 1h.
**Completed:** 2026-06-24

### 1e. ✅ DONE — Tier 0/1 SPA skip optimization
When Tier 0 fails for SPA, Tier 1 wastes a roundtrip doing the same thing.
**Fix:** Skip remaining HTTP tiers when SPA detected in autoEscalate.
**Effort:** 2h.
**Completed:** 2026-06-24

### 1f. ✅ DONE — Sitemap URL bypasses SSRF
~~`--sitemap` URLs pass to `fetchSitemap()` without SSRF validation.~~
**Done:** `validateUrl()` now called for sitemap URLs in `scrape.mjs`.
**Completed:** 2026-06-24

### 1g. playwright-core sed patch is fragile
`patch-playwright.sh` does `sed` on minified `coreBundle.js`. Breaks on any
playwright-core update. Silent failure (0 replacements = success).
**R2 addition:** Playwright has zero Termux support upstream. Patch remains necessary.
**Fix:** Runtime monkey-patch or use `launch({ executablePath })`.
**Effort:** 4h.

### 1h. ✅ DONE — [R2+] Exit codes: reduce to 0/1/2
R1 proposed 20+ codes (0-79). R2 bettercli.org says binary 0/1/2 is sufficient.
npm, docker, kubectl, jq all use 0/1/2. Use structured JSON on stderr for detail.
**Effort:** negative (net deletion).
**Completed:** 2026-06-24 — already using 0/1/2, no change needed.

### 1i. ✅ DONE — [R2+] 100ms status before browser launch
clig.dev: "Print something in <100ms. If making a network request, print before."
When `pagehaul scrape` launches Chromium (500ms-2s), print status line immediately.
**Effort:** 3 lines.
**Completed:** 2026-06-24

### 1j. ✅ DONE — [R2+] Redirect hop validation
OWASP mandates per-hop SSRF validation. `validateFinalUrl()` checks only the
last hop. Attack: redirect chain through public IP to private IP.
**Fix:** Use `followRedirect: false` and iterate manually with per-hop checks.
**Effort:** 4h.
**Completed:** 2026-06-24

### 1k. ✅ DONE — [R2+] Browser pool for batch mode
Every Tier 2/3 scrape launches new Chromium. 100 URLs = 100 launches/teardowns.
**Fix:** ~40 lines to reuse Chromium instance with incognito contexts.
2-5x batch throughput improvement.
**Effort:** 4h.

---

## 2. Research-Backed Items (Round 2 Verified)

> These were verified in round 2 with crawl4ai web fetching.
> Items marked [CONFIRMED] were validated by both rounds.
> Items marked [CHANGED] had their assessment updated.

### 2a. ✅ DONE — [CONFIRMED] got-scraping → impit migration
EOL, no future security patches. ~15 lines of code.
**R2 confirmation:** impit (203K/week) now at download parity with got-scraping (203K/week).
Migration tipping point reached. Joining established trend.
**Effort:** 1-2d.

### 2b. [CONFIRMED] Add MCP server adapter
All major competitors have MCP. pagehaul's HTTP server is 80% of the work.
**R2 escalation:** MCP ecosystem at 42,871 repos. Upgraded from MEDIUM to CRITICAL.
**Effort:** 1d.

### 2c. ✅ DONE — Browser pool for batch mode
Every Tier 2/3 scrape launches new Chromium. 2-5x throughput improvement.
**R2 confirmation:** crawl4ai uses ~150-350MB per browser context. No competitor
publishes per-tier memory benchmarks — pagehaul's would be unique.
**Effort:** 4h.

### 2d. ⚡ PARTIAL — GDPR/cookie consent handling
#1 voted feature request across the scraping space.
**R2 note:** No tool does this well. Still a gap.
**Status:** Cookie banner detection done (quality.mjs). Pre-clean strips banners in format.mjs.
Full CMP interaction (click-through) deferred to Phase 2.
**Effort:** 2-3d.

### 2e. ✅ DONE — Deep crawl mode
crawl4ai and firecrawl support recursive crawling. Single-page-only is a hard
limitation for training data collection use cases.
**Effort:** 3-5d.

### 2f. [CHANGED] Defuddle evaluation
**R1:** "Strong candidate to replace Readability + turndown as single dependency."
**R2:** NOT a drop-in replacement. Requires external DOM parser (jsdom), ships
2.5MB bundle (16x Readability), absent from WCXB benchmark. No F1 scores.
**Updated recommendation:** Optional `--extractor=defuddle` flag for browser tiers
only. NOT a core pipeline replacement.
**Effort:** 4h (optional flag).

### 2g. Published benchmarks (50 pages)
All token savings and quality claims unverified.
**R2 tools identified:** gpt-tokenizer (pure TS, broader model coverage) or
tiktoken/lite (WASM, 847 dependents) for token counting. `createHistogram()`
for scrape-level benchmarks. Memory via `process.constrainedMemory()`.
**Effort:** 1d.

### 2h. Shell completions, doctor, upgrade commands
Standard CLI features missing from pagehaul.
**R2 additions:** `-v`/`-q` short flags (10m), `--` argument terminator (15m),
SIGHUP handler (5 lines).
**Effort:** 1d total.

### 2i. ✅ DONE — [CHANGED] NO_COLOR, exit code differentiation
**R1:** Proposed 20+ exit codes.
**R2:** Reduce to 0/1/2 + stderr JSON. Matches npm/docker/kubectl pattern.
**Effort:** net deletion.

---

## 3. World-Class Best Practices

### 3a. Background service auto-start
Auto-start only necessary background processes. Browser pool warmup on-demand.
**Effort:** 2d.

### 3b. Foreground verbose mode
`--verbose` flag. Background = silent by default.
**Effort:** 1h. Partially implemented (--quiet exists).

### 3c. [R2+] XDG Base Directory migration
clig.dev requires `$XDG_CONFIG_HOME/pagehaul/` (default `~/.config/pagehaul/`).
Affects `config.mjs`, `cache.mjs`, docs. Breaking change — needs deprecation.
**Effort:** 2h.

### 3d. [R2+] GitHub topic tags
Add: `web-scraping`, `cli`, `nodejs`, `llm`, `scraper`, `markdown`.
Zero effort, immediate discoverability gain.
**Effort:** 15m.

### 3e. [R2+] --help examples-first redesign
clig.dev standard: usage line → examples (3-5) → common options → advanced.
**Effort:** 1h.

### 3f. Other missing features
- [ ] Structured logging (`--json` flag)
- [ ] Config file validation
- [ ] Version pinning / compatibility checks
- [ ] `pagehaul status` command

---

## 4. Version Management

- Current version: 1.4.0
- Keep version fluid until after section 0 + 1 fixes are done
- Ensure consistency: `src/package.json`, `src/serve.mjs`, `README.md`,
  `CHANGELOG.md`, `QUICKSTART.md`
- Decide: first release as 1.0.0 or 0.x?
- **Don't finalize until section 0 + 1 complete**

---

## 5. Pre-Release Checklist

### Must-pass (launch blockers):
- [x] SSRF DNS resolution + net.BlockList fixed (0a)
- [x] DOMPurify integrated for HTML output (0g)
- [x] CLI command name matches project name (0b)
- [x] Install script works with one-liner (0c)
- [x] --version flag works (0d)
- [x] Signal handling prevents orphan processes (0e)
- [x] Server defaults to 127.0.0.1 (0f)
- [x] MCP server ships (0h)
- [x] 283/283 tests pass
- [ ] Live scrape + server work
- [ ] Install script completes on clean system
- [ ] CHANGELOG updated
- [ ] All YOURNAME placeholders replaced

### Should-pass (30-day):
- [x] got-scraping → impit (2a)
- [ ] jsdom updated to v29
- [ ] Published benchmarks with gpt-tokenizer (2g)
- [x] Config file documented + example (1b)
- [x] Readability fallback → turndown (1c)
- [x] process.exit() → throw (1d)
- [x] Exit codes → 0/1/2 (1h)
- [ ] --help examples-first (3e)
- [ ] GitHub topic tags (3d)
- [x] Browser pool for batch (2c)
- [x] 100ms status before browser launch (1i)

### Nice-to-have (90-day):
- [ ] playwright-core patch fixed (1g)
- [x] Deep crawl (2e)
- [~] GDPR/cookie consent detection (2d) — full CMP interaction deferred
- [ ] Shell completions (2h)
- [ ] pagehaul doctor
- [ ] pagehaul upgrade
- [ ] Firefox as Termux Chromium fallback
- [ ] TUR dependency documentation
- [ ] DOMPurify jsdom version alignment
- [ ] Defuddle optional extractor flag (2f)

---

## 7. TOMORROW'S TOP PRIORITY (2026-06-25)

> Execute these plans in order. Full details in `docs/plans/`.
> Total estimated effort: ~16 days.

### 7a. Reposition: Termux-first → VPS/Agent-first (3-4d)
Rewrite README, docs, branding. Add Docker, systemd, npm global install.
**Plan:** `docs/plans/01-repositioning.md`

### 7b. Add --crawl mode (4d)
Recursive page discovery via BFS + cheerio link extraction.
**Plan:** `docs/plans/02-crawl-mode.md`

### 7c. Add --extract structured extraction (4d)
CSS selectors, XPath, LLM-assisted extraction. Zero new deps.
**Plan:** `docs/plans/03-structured-extraction.md`

### 7d. Upgrade MCP server (4d)
Multi-tool: scrape (upgraded), crawl, extract, info. Fix test hanging.
**Plan:** `docs/plans/04-mcp-improvement.md`

### 7e. ✅ DONE — Codebase Audit — Comprehensive Stress Test
3-pass parallel audit (security + functional + architectural) completed.
**Report:** `docs/plans/05-audit-report.md`
**Findings:** 2 CRITICAL, 12 HIGH, 26 MEDIUM, 14 LOW
**Sprint 1 (Immediate):** SSRF sitemap bypass, cache key collision, server shutdown orphan, proxy credential leakage, retry count inversion

---

## 6. Round 2 Research Archive

All files in `docs/research/round-2/`:

| File | Size | Key Finding |
|------|------|-------------|
| `01-competitor-analysis.md` | 27KB | Scrapling (65.9k) discovered, MCP at 42,871 repos |
| `02-browser-automation.md` | 23KB | Camoufox ecosystem overhaul, defuddle deep dive |
| `03-content-quality.md` | 24KB | Defuddle NOT a drop-in replacement, Readability confirmed |
| `04-security-hardening.md` | 26KB | 3 CVEs, net.BlockList recommended, DOMPurify ready |
| `05-cli-best-practices.md` | 31KB | clig.dev/bettercli.org, exit codes simplify |
| `06-platform-compatibility.md` | 26KB | Chromium TUR-only, Firefox fallback, RAM ranges |
| `07-benchmarking-methodology.md` | 31KB | tiktoken, createHistogram, Spider benchmark verified |
| `08-documentation-positioning.md` | 24KB | Awesome list criteria, launch playbooks |
| `09-dependency-versioning.md` | 30KB | impit parity, zero version movement, cheerio engine |
| `10-council-consultation.md` | 24KB | Consolidated council (architecture + security + DX) |
| `10-council-consultation-architecture.md` | 21KB | Architecture deep dive |
| `10-council-consultation-security.md` | 18KB | Security audit with CVE evidence |

---

## Session Notes

- 283 unit tests pass as of v1.4.0 (213 without MCP, which hangs post-completion due to mock.module() handle leak)
- ESLint flat config + Prettier configured and passing
- Test coverage enabled (`--experimental-test-coverage`)
- GitHub Actions CI: lint + format check + tests on Node 22+24
- `engines >=22` in package.json (mock.module() requires Node 22+)
- SSRF: DNS resolution + CIDR blocking implemented (0a done)
- DOMPurify: integrated for HTML output (0g done)
- MCP server: implemented (0h done)
- Server: defaults to 127.0.0.1, rate limiting, concurrency semaphore (0f done)
- Sitemap SSRF: fixed (1f done)
- `scrape` → `pagehaul` CLI replacement complete in docs, NOT in install.sh alias or package.json (see 0b)
- Round-1 research archived: `docs/research/round-1/` (10 files, 330KB)
- Round-2 research archived: `docs/research/round-2/` (12 files, ~300KB)
- Council found 2 CRITICAL, 8 HIGH, 14 MEDIUM issues (R2)
- R1 found 1 CRITICAL, 5 HIGH, 12 MEDIUM issues
- Key positioning insight: "$3,120/mo savings at Sonnet pricing on 1,000 articles/day" — UNVERIFIED, do not use until benchmarked
- Strongest positioning: "Runs on your phone with 2.7GB RAM" + MCP + MIT license
