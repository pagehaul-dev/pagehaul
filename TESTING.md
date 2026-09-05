# Test Matrix & Procedures — pagehaul

<a href="https://github.com/pagehaul-dev/pagehaul/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/Tests-~1391-blue?style=flat" alt="Test count"></a>
<a href="https://codecov.io/gh/pagehaul-dev/pagehaul"><img src="https://img.shields.io/badge/Coverage-80%25%2B-brightgreen?style=flat" alt="Coverage target"></a>

This document defines the complete testing framework. Every new version **must** pass all tests before release.

---

## 🔧 Test Environment Requirements

Before running tests:
```bash
# Fresh install
cd pagehaul/src
source ~/.bashrc

# Check prerequisites
echo "Node: $(node --version)"
echo "Browser check (auto-detected):"
echo "  Chromium: $(which chromium-browser 2>/dev/null || echo MISSING)"
echo "  Chrome: $(which google-chrome-stable 2>/dev/null || echo MISSING)"
echo "  Firefox: $(which firefox 2>/dev/null || echo MISSING)"
echo "Stealth available: $(node -e "try { require('patchright-core'); console.log('yes') } catch { console.log('no') }")"
```

---

## ✅ Functional Tests

### TF-01: Static HTML page (ultralight tier)
```bash
pagehaul scrape https://httpbin.org/html --tier=ultralight --format=markdown
```
**Expected:** Clean Markdown with article title "Herman Melville - Moby-Dick", body text, no raw HTML tags. Completes in <5s.

### TF-02: Static HTML page (light tier)
```bash
pagehaul scrape https://httpbin.org/html --tier=light --format=markdown
```
**Expected:** Same content as TF-01. Completes in <3s.

### TF-03: JS-heavy SPA (auto tier)
```bash
pagehaul scrape https://news.ycombinator.com --tier=auto --format=markdown
```
**Expected:** Page content with Hacker News stories. Should succeed via balanced/heavy tier if ultralight fails. Completes in <20s.

### TF-04: JSON output

pagehaul scrape https://httpbin.org/html --tier=light --format=json
**Expected:** Valid JSON with keys: `url`, `title`, `description`, `content`, `excerpt`, `htmlLength`, `textLength`, `linkCount`, `links`. JSON parses cleanly with `jq` or `python3 -m json.tool`.

### TF-04B: Timeout control

pagehaul scrape https://httpbin.org/delay/2 --tier=light --timeout=3000 2>&1 || true
**Expected:** Fails with timeout error ("The operation was aborted due to timeout") in ~3s. Verify `--timeout` controls request duration.

### TF-05: HTML output
```bash
pagehaul scrape https://httpbin.org/html --tier=light --format=html
```
**Expected:** Clean HTML — no `<script>`, no `<style>`, no `<nav>`, no `<footer>`. Validatable as XML (all tags closed).

### TF-06: Save to file
```bash
pagehaul scrape https://httpbin.org/html --out=/tmp/test-output.md
cat /tmp/test-output.md | head -5
```
**Expected:** File exists, first lines start with "# Herman Melville".

### TF-07: Cache hit
```bash
# First call (cold)
time scrape https://httpbin.org/html --tier=light 2>&1 | grep -c 'cache' || echo "cold"
# Second call (should be cache hit)
time scrape https://httpbin.org/html --tier=light 2>&1
```
**Expected:** Second call shows `[cache] HIT for https://httpbin.org/html`. Returns in <500ms.

### TF-08: Auto-tier escalation
```bash
pagehaul scrape https://httpbin.org/html --tier=auto --format=markdown
```
**Expected:** Should succeed. Stderr shows which tier succeeded: `[auto] ultralight OK` or `[auto] light OK`. Completes in <10s.

### TF-09: Batch mode
```bash
echo "https://httpbin.org/html" > /tmp/urls.txt
echo "https://example.com" >> /tmp/urls.txt
pagehaul scrape --batch /tmp/urls.txt --tier=light --format=markdown
```
**Expected:** Both URLs processed. Output separated by `---`. Each result is valid Markdown.

### TF-10: Rate limiting
```bash
# Two rapid calls — second should be delayed
pagehaul scrape https://httpbin.org/html --tier=ultralight 2>&1 &
pagehaul scrape https://httpbin.org/html --tier=ultralight 2>&1 &
wait
```
**Expected:** At least one call shows `[rate-limit] waiting`. Both return content.

### TF-11: Structured data extraction (JSON output)
```bash
pagehaul scrape https://example.com --tier=ultralight --format=json
```
**Expected:** JSON output includes `metadata` key with `jsonLd`, `openGraph`, `twitterCard` objects. If the page has OG tags, they appear in `metadata.openGraph`.

### TF-12: Table extraction (JSON output)
```bash
pagehaul scrape https://en.wikipedia.org/wiki/List_of_countries_by_GDP_(nominal) --tier=auto --format=json
```
**Expected:** JSON output includes `tables` array. Each entry has `headers`, `rows`, and `csv` properties. CSV is parseable.

### TF-13: CSS selector scoping
```bash
pagehaul scrape https://en.wikipedia.org/wiki/Web_scraping --selector=#mw-content-text --format=markdown
```
**Expected:** Markdown output contains only the article body, no sidebar, no "Contents" box, no footer links.

### TF-14: Metadata front matter
```bash
pagehaul scrape https://en.wikipedia.org/wiki/Web_scraping --tier=auto --format=markdown --metadata
```
**Expected:** Markdown output starts with `---` YAML front matter block containing `title` and possibly `url`, `structured_data`.

### TF-15: Profile tier cap
```bash
PROFILE=lite pagehaul scrape https://httpbin.org/html --tier=balanced 2>&1 || true
```
**Expected:** Error: "Tier 'balanced' exceeds profile cap (max: light). Use --tier=auto."

### TF-16: Tier cap via flag
```bash
pagehaul scrape https://httpbin.org/html --tierCap=light --tier=auto 2>&1 | head -5
```
**Expected:** Auto escalation stops at `light` tier. Stderr shows only `[auto] ultralight` and/or `[auto] light` attempts, no `balanced` or `heavy`.

### TF-17: Sitemap mode
```bash
pagehaul --sitemap https://httpbin.org
```
**Expected:** Lists URLs found in sitemap.xml (may be empty if site has no sitemap). Does not attempt to scrape content.

### TF-18: Custom headers
```bash
pagehaul scrape https://httpbin.org/headers --tier=ultralight --format=json --header "X-Custom: test123"
```
**Expected:** JSON output shows `X-Custom: test123` in the request headers (httpbin echoes them). Multiple --header flags work.

### TF-19: UA rotation
```bash
pagehaul scrape https://httpbin.org/user-agent --tier=ultralight --format=json 2>/dev/null | python3 -c "import sys,json; print(json.load(sys.stdin)['content'])"
```
**Expected:** User-Agent string changes between calls. One of the 40 embedded real UAs.

### TF-20: Proxy list rotation
```bash
echo -e "http://proxy1:8080\nhttp://proxy2:8080" > /tmp/proxies.txt
pagehaul scrape https://httpbin.org/html --proxy-list=/tmp/proxies.txt --tier=ultralight 2>&1 | head -3
```
**Expected:** Log shows `[proxy] loaded 2 proxies for rotation`. Requests attempt to use proxies (may fail if proxies don't exist — that's OK for this test).

### TF-21: Screenshot capture
```bash
pagehaul scrape https://example.com --tier=balanced --screenshot=/tmp 2>&1 | grep screenshot
```
**Expected:** Log shows `[screenshot] saved /tmp/example.com-*.png`. PNG file exists and is >0 bytes.

### TF-22: no-rotate-ua flag
```bash
pagehaul scrape https://httpbin.org/user-agent --tier=ultralight --format=json --no-rotate-ua 2>/dev/null | python3 -c "import sys,json; print(json.load(sys.stdin)['content'])"
```
**Expected:** User-Agent is always the default (Android Chrome 120), not rotated.

### TF-23: CAPTCHA detection (auto mode)
```bash
# Auto mode should break early when CAPTCHA detected
echo '<!DOCTYPE html><html><body><div class="g-recaptcha"></div><p>Verify you are human</p></body></html>' | node src/scrape.mjs --tier=ultralight 2>&1 || true
```
**Expected:** Since this is piped HTML (not a real URL), this test verifies the quality gate detects CAPTCHA. Use a real CAPTCHA page for live testing.

### TF-24: Browser auto-detection
```bash
node src/scrape.mjs https://example.com --tier=ultralight --verbose 2>&1 | grep -i "browser\|detected"
```
**Expected:** Stderr shows detected browser (e.g., "Detected: Chromium" or "No browser found"). No crash.

### TF-25: Explicit browser selection
```bash
node src/scrape.mjs https://example.com --tier=ultralight --browser=auto 2>&1 | head -5
```
**Expected:** Works with `--browser=auto|chromium|chrome|firefox|edge`. If selected browser not found, falls back to auto-detect.

### TF-26: Browser flag via env var
```bash
PAGEHAUL_BROWSER=auto node src/scrape.mjs https://example.com --tier=ultralight 2>&1 | head -5
```
**Expected:** `PAGEHAUL_BROWSER` env var is respected. Same behavior as `--browser=auto`.

---

## Error Recovery Tests

### ER-01: Invalid URL
```bash
pagehaul "not-a-url" 2>&1 || true
```
**Expected:** Error message: "Provide a valid URL". Exit code 1.

### ER-02: Non-existent domain
```bash
pagehaul scrape https://this-domain-definitely-does-not-exist-12345.com --tier=ultralight 2>&1 || true
```
**Expected:** Error message about DNS or connection failure. Does NOT crash or hang infinitely.

### ER-03: Network drop mid-scrape
```bash
# With network enabled, start a heavy scrape, then disable WiFi
# (Manual test — run this when you can physically toggle network)
pagehaul scrape https://news.ycombinator.com --tier=heavy 2>&1 || true
```
**Expected:** Error after timeout. Script does not hang. Exit code 1 with clear message.

### ER-04: Process interruption
```bash
# Start a slow scrape, press Ctrl+C
pagehaul scrape https://httpbin.org/html 2>&1 &
PID=$!
sleep 2
kill $PID
```
**Expected:** Process terminates cleanly. No zombie processes. Check with `ps aux | grep chromium` — no orphan browsers.

---

## 🧪 Content Quality Tests

### CQ-01: Article page
```bash
pagehaul scrape https://en.wikipedia.org/wiki/Web_scraping --format=markdown
```
**Expected:** Complete article text. No navigation, no sidebar, no "Contents" box. First heading is "# Web scraping".

### CQ-02: SPA shell detection
```bash
pagehaul scrape https://www.reddit.com --tier=ultralight --format=markdown
```
**Expected:** If ultralight gets only a skeleton page (no real content), auto should escalate to balanced/heavy and return actual content. Minimal "Loading..." text in output.

### CQ-03: Site with anti-bot measures
```bash
pagehaul scrape https://www.nowsecure.nl --tier=balanced --format=markdown
```
**Expected:** Content returned successfully (stealth plugin evades basic detection). If blocked, must report "Blocked" error clearly.

---

## ⚡ Performance Tests

### PT-01: Memory usage (ultralight)
```bash
# Before
free -m | grep Mem
pagehaul scrape https://httpbin.org/html --tier=ultralight > /dev/null
# After — measure delta
free -m | grep Mem
```
**Expected:** Memory delta < 50MB.

### PT-02: Memory usage (balanced)
```bash
free -m | grep Mem
pagehaul scrape https://httpbin.org/html --tier=balanced > /dev/null 2>&1 || true
# Wait for browser close
sleep 2
free -m | grep Mem
```
**Expected:** Peak memory < 250MB. Browser process terminates after scrape.

### PT-03: 10 sequential scrapes
```bash
for i in $(seq 1 10); do
  echo "=== Scrape $i ==="
  pagehaul scrape https://httpbin.org/html --tier=ultralight > /dev/null 2>&1
done
echo "Done"
```
**Expected:** All 10 complete. No progressive slowdown (memory leak check). Time per scrape should be consistent (<5s each).

### PT-04: Large page handling
```bash
pagehaul scrape https://en.wikipedia.org/wiki/Android_(operating_system) --tier=ultralight --format=markdown | wc -c
```
**Expected:** Returns content. Output size should be reasonable (<100KB for cleaned Markdown of a Wikipedia page).

---

## 🔐 Security Tests

### ST-01: Shell injection in URL
```bash
pagehaul "http://example.com'; rm -rf /" 2>&1 || true
```
**Expected:** Error message about invalid URL. File system NOT destroyed. Exit code 1.

### ST-02: Path traversal in --out
```bash
pagehaul scrape https://httpbin.org/html --out=../../etc/passwd 2>&1 || true
```
**Expected:** File written to scripts working directory or error about invalid path (depending on implementation). SHOULD NOT overwrite system files.

### ST-03: Very long URL
```bash
LONG_URL="http://example.com/$(python3 -c \"print('a'*10000)\")"
pagehaul "$LONG_URL" 2>&1 || true
```
**Expected:** Error or graceful handling. Does not crash or consume excessive memory.

### ST-04: mXSS regression (automated)
```bash
cd src && node --test tests/format.test.mjs --test-name-pattern="mXSS"
```
**Expected:** 7 test cases pass — mutation-based nesting, SVG/MathML namespace confusion, HTML comment abuse, encoding tricks in URIs, DOM clobbering, data: URI base64, nested encoding bypass. All verify no active `on*` handlers or dangerous URIs survive `cleanHtml()`. Uses cheerio DOM parsing for assertion accuracy (not raw string matching).

### ST-05: File-write path validation (automated)
```bash
cd src && node --test tests/integration-scrape.test.mjs --test-name-pattern="file-write"
```
**Expected:** 4 test cases pass — valid write within cwd, rejection of `/etc/passwd` traversal, deep `../` escaping homedir, absolute path outside cwd. All verify `validatePath()` throws before any write occurs.

### ST-06: MCP hostile JSON-RPC defense (automated, Round 3)
```bash
cd src && node --test tests/mcp.test.mjs --test-name-pattern="hostile|malformed|invalid"
```
**Expected:** Non-object messages (null, arrays, strings) after `JSON.parse` return `-32600 Invalid Request`. `__proto__` tool name returns `-32602 Method not found`. Unhandled exceptions in handler return `-32603 Internal error` without crashing the server. All error responses include `id ?? null`.

### ST-07: CDP endpoint validation (automated, Round 3)
```bash
cd src && node --test tests/cdp.test.mjs --test-name-pattern="userinfo|URL parse"
```
**Expected:** `ws://localhost:9222@evil.com:9223` is rejected with `SSRF_BLOCKED`. `http://localhost:9222` is rejected with `CDP_ENDPOINT`. Valid `ws://localhost:9222` passes. URL parse catches userinfo that prefix check missed.

### ST-08: Null JSON-LD guard (automated, Round 3)
```bash
cd src && node --test tests/format.test.mjs --test-name-pattern="json-ld|null"
```
**Expected:** `<script type="application/ld+json">null</script>` does not crash `extractMetadataFrom$`. Returns `type: "unknown"` for null JSON-LD. Valid JSON-LD objects still extracted normally.

---

## 📱 Cross-Device Tests

| Device | RAM | Android | Chromium | Tested | Notes |
|--------|-----|---------|----------|--------|-------|
| Redmi 4 | 2.7GB | 14 | 149.x | | Reference device |
| Pixel 8 | 8GB | 15 | 149.x | | |
| Samsung Galaxy S24 | 8GB | 14 | 149.x | | Different WebView variant |
| OnePlus 12 | 16GB | 14 | 149.x | | |
| Xiaomi Pad 6 | 8GB | 13 | 149.x | | Tablet form factor |

Run all functional tests (TF-01 through TF-26) on each device before creating a release.

---

## 🖥️ Server Tests (HTTP mode)

### SV-01: Health check
```bash
node src/serve.mjs &
sleep 1
curl -s http://localhost:7717/health
```
**Expected:** `{"ok":true}`

### SV-02: Root endpoint
```bash
curl -s http://localhost:7717/
```
**Expected:** JSON with `name`, `version`, `endpoints` fields.

### SV-03: Scrape endpoint (markdown)
```bash
curl -s "http://localhost:7717/scrape?url=https://example.com"
```
**Expected:** `{"ok":true,"tier":"ultralight","format":"markdown","content":"# Example Domain..."}`

### SV-04: Scrape endpoint (JSON)
```bash
curl -s "http://localhost:7717/scrape?url=https://example.com&format=json"
```
**Expected:** Valid JSON with `ok`, `tier`, `format`, `content` fields. Content is valid JSON.

### SV-05: Scrape with tier
```bash
curl -s "http://localhost:7717/scrape?url=https://example.com&tier=light"
```
**Expected:** `{"ok":true,"tier":"light",...}`

### SV-06: Missing URL
```bash
curl -s "http://localhost:7717/scrape"
```
**Expected:** `{"ok":false,"error":"url parameter required"}`

### SV-07: SSRF blocked
```bash
curl -s "http://localhost:7717/scrape?url=http://127.0.0.1/admin"
```
**Expected:** `{"ok":false,"error":"URL blocked by SSRF protection"}`

### SV-08: Invalid URL
```bash
curl -s "http://localhost:7717/scrape?url=not-a-url"
```
**Expected:** `{"ok":false,"error":"url must be a valid URL..."}`

### SV-09: Invalid tier
```bash
curl -s "http://localhost:7717/scrape?url=https://example.com&tier=turbo"
```
**Expected:** `{"ok":false,"error":"invalid tier 'turbo'..."}`

### SV-10: 404 endpoint
```bash
curl -s http://localhost:7717/nonexistent
```
**Expected:** `{"ok":false,"error":"Unknown endpoint: /nonexistent"}`

### SV-11: Custom port
```bash
node src/serve.mjs --port=9999 &
sleep 1
curl -s http://localhost:9999/health
kill %1
```
**Expected:** `{"ok":true}` on port 9999.

### SV-12: CORS headers
```bash
curl -sI -H "Origin: http://localhost:3000" http://localhost:7717/health | grep -i access-control
```
**Expected:** `Access-Control-Allow-Origin: http://localhost:3000`

### SV-13: Graceful shutdown
```bash
node src/serve.mjs &
SERVER_PID=$!
sleep 1
kill $SERVER_PID
sleep 1
ps aux | grep serve.mjs | grep -v grep || echo "Server stopped"
```
**Expected:** "Server stopped" — no orphan processes.

### SV-14: Concurrency
```bash
for i in 1 2 3 4 5; do
  curl -s "http://localhost:7717/scrape?url=https://example.com" &
done
wait
```
**Expected:** All 5 requests complete. Some may queue due to rate limiting, but no crashes.

### SV-15: Subcommand from scrape.mjs
```bash
node src/scrape.mjs serve &
sleep 1
curl -s http://localhost:7717/health
kill %1
```
**Expected:** `{"ok":true}` — works via the `scrape serve` subcommand.

---

## 📋 Pre-Release Checklist

- [ ] All TF tests pass (TF-01 through TF-26, including session lifecycle in session.test.mjs)
- [ ] All ER tests pass (manual where applicable)
- [ ] At least one CQ test passes with real-world content
- [ ] PT-01 and PT-02 show acceptable memory usage
- [ ] ST-01 through ST-08 pass
- [ ] Tested on at least 2 different Android devices
- [ ] Browser version > 120 confirmed (Chromium or Firefox)
- [ ] `npm install` from scratch works
- [ ] One-line install command works on fresh Termux
- [ ] README examples all produce correct output
- [ ] CHANGELOG updated
- [ ] Tagged release on GitHub

---

## Quality Targets (Benchmark — 🔲 Not Yet Automated)

> These are the metrics pagehaul must hit to be in the same class as Firecrawl,
> Crawl4AI, and Jina Reader. None of them publish reproducible benchmarks —
> this would be a first in the space.

| Metric | How to Measure | Target | Status |
|--------|---------------|--------|--------|
| Content extraction precision | % of output that's article text (not nav/ads/boilerplate) | ≥90% | 🔲 |
| Token efficiency | Markdown output tokens / raw HTML tokens | ≤20% | 🔲 |
| Tier accuracy (auto mode) | First-try tier that passes quality gate | ≥80% | 🔲 |
| Anti-detection bypass | Real content from top-50 bot-protected sites | ≥70% | 🔲 |
| Latency: UltraLight | Median time per page (static HTML) | <2s | 🔲 |
| Latency: Balanced | Median time per page (JS-rendered) | <15s | 🔲 |
| Latency: Heavy | Median time per page (SPA) | <45s | 🔲 |
| OOM safety | Crash-free runs on 2.7GB device | 100% | 🔲 |
| Markdown fidelity | Headings, links, lists, code blocks preserved from source | ≥95% | 🔲 |
| Login wall detection | Correctly identifies paywall/login-gated pages | ≥80% | 🔲 |

### Benchmark URL Categories (50 pages planned)

| Category | Count | Examples | What We Measure |
|----------|-------|----------|-----------------|
| Static HTML | 10 | httpbin.org/html, Wikipedia, news articles | Baseline extraction speed + precision |
| JS-heavy | 10 | Hacker News, Reddit old.reddit, GitHub repos | Tier escalation behavior |
| SPAs | 10 | React/Vue/Next.js apps | Chromium tier correctness |
| Paywalled | 10 | NYT, Medium, Substack | Login wall detection accuracy |
| Anti-bot | 10 | Cloudflare-protected, DataDome sites | Stealth bypass rate |

### How to Run the Benchmark (when built)

```bash
# Future — automated benchmark runner
cd src && node --test tests/benchmark.mjs

# Manual — score a single page
node src/scrape.mjs <url> --tier=auto --format=markdown > /tmp/out.md
# Then inspect /tmp/out.md for precision, fidelity, noise
```

---

## 📋 Coverage Notes

Unit test coverage reports show lower line coverage for entry points (`scrape.mjs`, `serve.mjs`) compared to library modules (`src/lib/`). This is intentional:

- **`scrape.mjs`** and **`serve.mjs`** are thin dispatch layers — they parse CLI args or HTTP queries, call shared library functions, and format output. Coverage tests for dispatch logic were removed during a plan complexity cleanup to avoid testing glue code that adds no business logic.
- **`src/lib/`** modules have ≥85% line coverage. Business logic (SSRF validation, tier escalation, content extraction, format output) is thoroughly tested.
- **`fetch.mjs`** has lower line coverage because browser-tier functions (`launchBrowser`, `launchScrape`, `extractFromContext`) require a real Chromium instance — they are tested manually via the TF/PT test procedures above, not in unit tests.
- **`browser-pool.mjs`** pool lifecycle (borrow/return/close, TTL restart, crash recovery) is tested manually via the TF/PT test procedures above, not in unit tests.

The re-export barrel pattern (`fetch.mjs` re-exports from `browser.mjs` and `browser-pool.mjs`) means existing test imports continue to work without changes. Tests may import browser functions from either `fetch.mjs` (via re-exports) or `browser.mjs` directly — both paths resolve to the same implementation.

---

## 🔄 Backward Compatibility Tests

Separate from the main test suite. Runs contract tests that lock public API surfaces.

```bash
cd src && npm run test:compat         # 66 cases across 5 test files
```

| Test File | Cases | What It Locks |
|-----------|-------|---------------|
| `cli-flags.test.mjs` | 14 | Flag parsing, deprecated flags, subcommands, unknown flags |
| `config-schema.test.mjs` | 7 | 13 config keys, prototype pollution, invalid tier/concurrency fallback |
| `mcp-protocol.test.mjs` | 18 | Protocol version, tool schemas, error codes, content framing, truncation |
| `http-api.test.mjs` | 12 | Security headers (5), error codes (2), CORS origin behavior (4) |
| `output-format.test.mjs` | 15 | JSON 12-key contract, link caps, Markdown structure, HTML sanitization |

**When to update:** Tests that check schema stability (tool names, response envelope, output keys) are designed to **fail on intentional breaking changes** — forcing the team to update compat tests as part of the breaking change PR.

---

## 📊 Coverage Policy

| Scope | Target | Rationale |
|-------|--------|-----------|
| Library modules (`src/lib/`) | ≥80% line coverage | Business logic must be tested — SSRF, quality gates, tier selection, format output |
| Entry points (`scrape.mjs`, `serve.mjs`) | Best-effort | Thin dispatch layers — CLI arg parsing and HTTP routing, not business logic |
| Overall | ≥70% | Weighted average; library modules carry the weight |

**Why not enforce 80% overall?** Entry points are ~200-400 lines of dispatch glue that delegate to fully-tested library functions. Testing CLI flag parsing and HTTP query handling adds test maintenance cost with marginal bug-prevention value. The project targets ≥80% on library modules where it matters.

**Coverage reporting:** Uploads to Codecov on every push to `main` (CI). Badge in README reflects `main` branch coverage.