# PLAN: Dead Code, Duplicate Logic & Complexity Cleanup

> Goal: Remove dead code, deduplicate repeated patterns across pagehaul codebase | Architecture: shared-helper extraction + surgical deletion | Tasks: 10 | Phases: 4
> Analysis: 6 specialist agents + 4 council reviews (architecture, security, quality, completeness) | Revised after 2 CRITICAL + 8 HIGH council findings

## Codebase Measurements

| File | Current Lines | Target After |
|------|---------------|--------------|
| src/scrape.mjs | 912 | ~885 |
| src/serve.mjs | 754 | ~665 |
| src/lib/mcp.mjs | 478 | ~470 |
| src/lib/format.mjs | 547 | ~545 |
| src/lib/waf.mjs | 153 | ~55 |
| src/lib/logger.mjs | 51 | ~30 |
| src/lib/retry.mjs | 161 | ~150 |
| src/lib/ssrf.mjs | 325 | ~330 |
| src/lib/engine.mjs | 114 | ~120 |
| src/lib/crawl.mjs | 303 | ~290 |
| src/lib/robots.mjs | 170 | ~155 |
| src/lib/fetch.mjs | 171 | ~160 |
| src/lib/browser.mjs | 568 | ~568 |
| **Total** | ~4,683 | ~4,443 (~240 lines removed) |

## Global Constraints

- SSRF validation must never weaken — all URL handling through `src/lib/ssrf.mjs`
- Test suite must remain green after every task (948+ tests)
- No new npm dependencies
- Every new source file needs `// SPDX-License-Identifier: MIT` header
- `happy-dom` replaces jsdom — DOMPurify `<script>` strip doesn't work with it
- 2.7GB RAM budget — no change increases memory
- `redactUrl` lives in ssrf.mjs — no ad-hoc URL redaction elsewhere
- **Test command:** `cd src && npm test`
- **Lint:** `cd src && npx eslint lib/ serve.mjs scrape.mjs pagehaul.mjs`
- **Format:** `cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore`

## Out of Scope

- WAF detection entirely (MEDIUM risk — breaking API change if removed; only simplifying header path)
- `src/lib/cache.mjs` normalizeUrl rewrite (URL canonicalization details matter for cache hit rates)
- CLI API exports from scrape.mjs (setVerbosity, runScrape, runBatch, runCrawl, runExtract — intentional public API)
- Test-only exports marked with comments (_checkCircuitBreaker, _setAuthRequired, _withProxyFallback — intentional by design)
- `src/lib/args.mjs` `color` export — small utility, keep for library consumers
- `src/serve.mjs` `parseQuery` export — keep for library consumers
- `_buildBrowserEngines` Firefox/Chromium duplication in browser.mjs — structural, high risk, defer
- `src/lib/config.mjs` subcommand extraction — low value, defer
- Process error handler consolidation — structurally identical across entry points but trivially small (~6 lines each), low ROI to extract
- `hasCheckpoint` wrapping `loadCheckpoint` for null check — negligible impact
- `normalizeUrl` in cache.mjs — URL canonicalization correctness matters

---

## Phase 1: Safe Deletions (zero behavioral change)

### Task 1: Remove dead WAF header detection code

**Files to modify:**
- `src/lib/waf.mjs` (currently 153 lines → target ~55 lines)
- `src/tests/waf.test.mjs` — remove ~26 header-specific test cases that exercise the deleted header detection code

**Context:** `detectWaf()` is called as `detectWaf(null, html)` from `src/lib/scrape.mjs:28`. Headers are always null. The `lowerHeaders(null)` returns `{}` so all `headerChecks` iterations skip (val === undefined). ~50 lines of header-based WAF detection (9 vendors, confidence scoring, evidence tracking) never execute in production. Body pattern matching is the only active path. **However, 26+ tests in waf.test.mjs call `detectWaf({ header: 'value' }, '')` and assert `detected: true` with specific vendor names and confidence scores — these tests exercise the dead code path and must be removed alongside the code.**

**Interfaces:**
- Consumes: nothing new
- Produces: simplified `detectWaf(html)` signature (backward-compat `_headers` param preserved)

**Interface (written in full):**
```js
// Before: export function detectWaf(headers, html) { headerChecks... bodyPatterns... }
// After: export function detectWaf(_headers, html) { /* header detection removed */ bodyPatterns... }
```

**Steps:**
1. Read `src/lib/waf.mjs` fully — identify `headerChecks` array, `lowerHeaders` helper, confidence scoring
2. Remove `lowerHeaders` call site first (`const h = lowerHeaders(headers)` — line ~108) — zero-breakage: function still exists but is unreferenced
3. Remove `lowerHeaders` function definition (~5 lines)
4. Remove `headerChecks` array and all header-based detection logic (~40 lines)
5. Remove confidence scoring and evidence tracking for headers (~10 lines)
6. Keep body pattern matching intact
7. Keep exported function signature accepting `_headers` for backward compat
8. Read `src/tests/waf.test.mjs` — remove 16 header-dependent test cases (15 header-only: `cf-ray`, `server`(cf), `x-akamai-transformed`, `x-amz-cf-id`, `x-iinfo`, `incap-ses`, `x-dd-code`, `set-cookie:datadome`, `px-cookie`, `x-px`, `tsdebug`, `x-sucuri-id`, `server`(sucuri), `x-barracuda`, `CF-RAY` case-insensitive + 1 combined header+body test). Keep 10 body-only tests + 5 edge/null tests (these still pass)
9. Verify → `cd src && node -e "import('./lib/waf.mjs').then(m => { const r = m.detectWaf(null, '<html>DDoS protection by CloudFlare</html>'); console.log(JSON.stringify(r)); })"` → expected: `{"detected":true,...}`
10. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
11. Commit → `refactor(waf): remove dead header-based WAF detection — headers always null in production`

**Scope boundary:** Do NOT touch `src/lib/scrape.mjs` caller. Do NOT remove body pattern detection.

---

### Task 2: Remove JSON_LOG dead code from logger

**Files to modify:**
- `src/lib/logger.mjs` (currently 51 lines → target ~30 lines)

**Context:** `JSON_LOG` env var enables JSON-formatted log output. Undocumented, no CLI flag, no config key. Adds branching to every log method, nearly doubling each method body. **3 tests in `src/tests/logger.test.mjs` explicitly test `JSON_LOG` behavior — these must be removed alongside the code.**

**Interfaces:**
- Consumes: nothing
- Produces: simplified logger without JSON_LOG branching

**Steps:**
1. Read `src/lib/logger.mjs`
2. Remove `_useJson()` helper function
3. Remove `JSON_LOG` env var check
4. Remove all `if (_useJson())` branches from `info`, `warn`, `error` methods
5. Read `src/tests/logger.test.mjs` — remove the 3 `JSON_LOG`-related test cases (JSON output format, `process.env.JSON_LOG` tests)
6. Verify → `cd src && node -e "import('./lib/logger.mjs').then(m => { const l = m.createLogger('test'); l.info('hello'); l.warn('warn'); l.error('err'); })"` → expected: `[test] hello`, `[test] WARN warn`, `[test] ERROR err`
7. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
8. Commit → `refactor(logger): remove dead JSON_LOG env var support`

**Scope boundary:** Do NOT change the logger API contract — `createLogger(name)` must return same interface

---

### Task 3: Fix mcp TOOL_HANDLERS dead export + consolidate orphaned logger test

**Files to modify:**
- `src/lib/mcp.mjs` — remove `TOOL_HANDLERS` from export statement (line ~416)
- `src/tests/logger.test.mjs` — add 2 `sanitizeForLog` tests from deleted file

**Files to delete:**
- `src/lib/logger.test.mjs` (22 lines — orphaned, never discovered by test runner globs)

**Context:** `TOOL_HANDLERS` is exported from mcp.mjs but never imported by any file (production or test). `lib/logger.test.mjs` lives in `lib/` but test runner globs only `tests/*.mjs` — never run. Its 2 tests for `sanitizeForLog` should live alongside the `createLogger` tests. Additionally, `mcp.mjs` has 5 redundant `../lib/` dynamic import paths (it lives inside `lib/` already) — zero-risk `sed` replacement. `validatePath` is also tested in 3 files with overlapping assertions — the 4 tests in `scrape.test.mjs:14-26` are pure duplicates of `ssrf-path.test.mjs` and should be consolidated.

**Interfaces:**
- Consumes: nothing
- Produces: clean export list, consolidated test files, fixed import paths

**Steps:**
1. Read both logger test files and mcp.mjs export line
2. Move the 2 `sanitizeForLog` test cases from `lib/logger.test.mjs` into `tests/logger.test.mjs` (add import for `sanitizeForLog`)
3. Delete `src/lib/logger.test.mjs`
4. Remove `TOOL_HANDLERS` from mcp.mjs export statement
5. Fix 5 `../lib/` import paths in `src/lib/mcp.mjs` → `./` (lines 298, 320, 382, 396, 469)
6. Move 4 `validatePath` tests from `tests/scrape.test.mjs:14-26` into `tests/ssrf-path.test.mjs` (remove from scrape.test.mjs)
7. Verify → `cd src && node --test tests/logger.test.mjs 2>&1 | tail -5` → expected: 8 tests pass (6 existing + 2 moved)
8. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
9. Commit → `test: consolidate orphaned tests + remove dead exports + fix import paths`

**Scope boundary:** Do NOT reorganize any other test files in this task

---

## Phase 2: Shared Helper Extraction

### Task 4: Extract normalizeCrawlParams shared helper

**Files to modify:**
- `src/lib/crawl.mjs` — add `normalizeCrawlParams(raw, caps)` export
- `src/scrape.mjs` — replace inline crawl param validation (~lines 469-485) with `normalizeCrawlParams` call
- `src/serve.mjs` — replace inline crawl param validation (~lines 539-547) with `normalizeCrawlParams` call
- `src/lib/mcp.mjs` — replace inline crawl param validation (~lines 307-316) with `normalizeCrawlParams` call

**Context:** Crawl parameter validation (depth/maxPages/delay isNaN guards + clamping) is copy-pasted across all 3 entry points with inconsistent caps (scrape.mjs maxPages=200, serve.mjs=50, mcp.mjs=50). Extract a shared `normalizeCrawlParams(raw, caps)` function. **Note: `_pruneRateLimits` in serve.mjs is NOT a bug — it's a deliberate background GC with a `RATE_MAP_MAX=1000` cap that prevents unbounded memory growth from rotating IPs. Leave it completely unchanged.**

**Interfaces:**
- Consumes: nothing new
- Produces: `normalizeCrawlParams(raw, caps?)` exported from crawl.mjs

**Interface (written in full):**
```js
// crawl.mjs — new export
// Expects normalized keys: { depth, maxPages, delay }
// Callers must map their property names before calling (see Steps 2-4)
export function normalizeCrawlParams(raw = {}, caps = {}) {
  const { maxDepthCap = 10, maxPagesCap = 50, minDelay = 1000 } = caps;
  let depth = parseInt(raw?.depth || '2', 10);
  if (isNaN(depth) || depth < 0) depth = 2;
  if (depth > maxDepthCap) depth = maxDepthCap;
  let maxPages = parseInt(raw?.maxPages || '50', 10);
  if (isNaN(maxPages) || maxPages < 1) maxPages = 50;
  maxPages = Math.min(maxPages, maxPagesCap);
  let delay = Number(raw?.delay) || 1000;
  if (isNaN(delay) || delay < minDelay) delay = minDelay;
  return { depth, maxPages, delay };
}
```

**Steps:**
1. Add `normalizeCrawlParams` to `src/lib/crawl.mjs`
2. Replace inline crawl param validation in `src/scrape.mjs` with `normalizeCrawlParams({ depth: merged['crawl-depth'], maxPages: merged['crawl-max-pages'], delay: merged.delay }, { maxPagesCap: 200 })` — scrape.mjs uses CLI flag names (`crawl-depth`, `crawl-max-pages`) that differ from the shared interface; must adapt. Intentionally allows higher cap.
3. Replace inline crawl param validation in `src/serve.mjs` with `normalizeCrawlParams(query)` — serve.mjs uses `query.depth`/`query.maxPages`/`query.delay` which already match the shared interface
4. Replace inline crawl param validation in `src/lib/mcp.mjs` with `normalizeCrawlParams({ depth: args.maxDepth, maxPages: args.maxPages, delay: args.delay })` — mcp.mjs uses `args.maxDepth` (not `args.depth`) that must be mapped
5. Verify → `cd src && node -e "import('./lib/crawl.mjs').then(m => console.log(JSON.stringify(m.normalizeCrawlParams({depth:'99',maxPages:'999',delay:'100'}))))"` → expected: `{"depth":10,"maxPages":50,"delay":1000}`
6. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
7. Commit → `refactor(crawl): extract normalizeCrawlParams for crawl param validation dedup`

**Scope boundary:** Do NOT change crawl defaults. Do NOT change serve.mjs rate limit thresholds or `_pruneRateLimits`. Do NOT change scrape.mjs maxPages=200 cap (intentional CLI difference — pass `{ maxPagesCap: 200 }` explicitly). Default `maxPagesCap=50` for serve.mjs and mcp.mjs.

---

### Task 5: Extract validateTierHint and ssrfBlockedError shared helpers

**Files to modify:**
- `src/lib/engine.mjs` — add `validateTierHint(tierHint)` export
- `src/lib/ssrf.mjs` — add `ssrfBlockedError(url)` export
- `src/lib/crawl.mjs` — replace inline tier hint validation with `validateTierHint`
- `src/lib/mcp.mjs` — replace inline tier hint validation + SSRF error messages
- `src/serve.mjs` — replace inline tier hint validation + SSRF error messages
- `src/scrape.mjs` — replace inline SSRF error messages

**Context:** `validateTierHint` iterates entries, checks `Object.hasOwn` prototype guard (SEC-052), validates `TIER_ORDER.includes(tier)`, throws on invalid. Appears in crawl.mjs (2 locations: tierHintFile path + tierHintRaw path), mcp.mjs, and serve.mjs — **but serve.mjs:566 is missing the `Object.hasOwn` guard** (security inconsistency: prototype-polluted tierHint JSON passes serve.mjs but fails crawl.mjs/mcp.mjs). The shared helper fixes this. `ssrfBlockedError(url)` returns the SSRF block message with `redactUrl`. The exact pattern `URL blocked by SSRF protection — ${redactUrl(url)}` appears 6 times (4 in serve.mjs, 2 in scrape.mjs). Two variant messages (`Crawl seed URL blocked...` scrape.mjs:464, `Sitemap URL blocked...` scrape.mjs:422) and mcp.mjs's `SSRF_BLOCKED:` prefix are NOT replaced.

**Interfaces:**
- Consumes: `TIER_ORDER` from engine.mjs, `redactUrl` from ssrf.mjs (both already available)
- Produces: two new exports

**Interface (written in full):**
```js
// engine.mjs
export function validateTierHint(tierHint) {
  if (!tierHint || typeof tierHint !== 'object') return;
  for (const [domain, tier] of Object.entries(tierHint)) {
    if (!Object.hasOwn(tierHint, domain)) continue;
    if (!TIER_ORDER.includes(tier)) {
      throw new Error(`Invalid tier "${tier}" for domain "${domain}" — valid: ${TIER_ORDER.join(', ')}`);
    }
  }
}

// ssrf.mjs
export function ssrfBlockedError(url) {
  return `URL blocked by SSRF protection — ${redactUrl(url)}`;
}
```

**Steps:**
1. Add `validateTierHint` to `src/lib/engine.mjs`
2. Add `ssrfBlockedError` to `src/lib/ssrf.mjs`
3. Replace both tier hint validation blocks in `src/lib/crawl.mjs` (tierHintFile path at ~line 87 AND tierHintRaw path at ~line 103) with `validateTierHint(raw)`
4. Replace tier hint validation in `src/lib/mcp.mjs` with `validateTierHint(args.tierHint)` — note: mcp.mjs returns `rpcResult(id, ...)` on error, so wrap in try/catch
5. Replace tier hint validation in `src/serve.mjs` handleCrawl with `validateTierHint(parsed)` — note: serve.mjs returns `jsonRes(res, 400, ...)` on error, so wrap in try/catch. **This also fixes the missing `Object.hasOwn` prototype guard (SEC-052) at serve.mjs:566.**
6. Replace 6 instances of the exact pattern `URL blocked by SSRF protection — ${redactUrl(url)}` with `ssrfBlockedError(url)` in scrape.mjs (lines 142, 435), serve.mjs (lines 334, 417, 465, 532). **Do NOT replace:** mcp.mjs `_ssrfGuard` (has `SSRF_BLOCKED:` prefix), scrape.mjs `Crawl seed URL blocked...` (line 464) and `Sitemap URL blocked...` (line 422) variants
7. Update test in `src/tests/serve.test.mjs` if the tierHint error message format changed (currently asserts `includes('Invalid tierHint')` — change to `includes('Invalid tier')`)
8. Verify → `cd src && node -e "import('./lib/engine.mjs').then(m => { try { m.validateTierHint({'example.com':'bad'}); } catch(e) { console.log(e.message); } })"` → expected: `Invalid tier "bad" for domain "example.com" — valid: ultralight, light, balanced, heavy`
9. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
10. Commit → `refactor: extract validateTierHint and ssrfBlockedError shared helpers`

**Scope boundary:** Do NOT change error message format for crawl seed / sitemap variants. Do NOT replace mcp.mjs `SSRF_BLOCKED:` prefix. Do NOT change serve.mjs JSON response structure — only replace the string construction within. Do NOT change robots.mjs SSRF validation contract (validateFinalUrl vs validateRedirectUrl).

---

## Phase 3: Structural Deduplication

### Task 6: Replace acquireCrawl/releaseCrawl with createSemaphore

**Files to modify:**
- `src/serve.mjs` — delete `acquireCrawl`/`releaseCrawl` + `_crawlActive`/`_crawlQueue` variables; create `crawlSemaphore` using existing `createSemaphore` factory (line 178)

**Context:** `createSemaphore(max, timeout, label)` factory already exists at serve.mjs:178. `acquireCrawl`/`releaseCrawl` at lines 488-517 is a verbatim copy of the same logic — same file, same module. Clear oversight.

**Interfaces:**
- Consumes: `createSemaphore` (already in same file)
- Produces: `crawlSemaphore` object with `.acquire()` and `.release()`

**Steps:**
1. Read `src/serve.mjs` lines 178-209 (createSemaphore) and 488-517 (acquireCrawl/releaseCrawl)
2. Replace `_crawlActive`, `_crawlQueue`, `acquireCrawl`, `releaseCrawl` with: `const crawlSemaphore = createSemaphore(3, 60000, 'crawl semaphore timeout');`
3. Update all `acquireCrawl()` calls to `crawlSemaphore.acquire()`
4. Update all `releaseCrawl()` calls to `crawlSemaphore.release()`
5. Verify → `cd src && node -e "import('./serve.mjs').then(() => console.log('OK'))"` → expected: OK
6. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
7. Commit → `refactor(serve): replace hand-rolled crawl semaphore with createSemaphore`

**Scope boundary:** Do NOT change MAX_CONCURRENT_CRAWLS value or semaphore timeout. Do NOT touch the scrape semaphore — it already uses createSemaphore correctly.

---

### Task 7: Consolidate redirect hop loop into shared helper

**Files to modify:**
- `src/lib/fetch.mjs` — extract `followRedirects(url, fetchFn, validateFn)` shared helper
- `src/lib/robots.mjs` — use `followRedirects` from fetch.mjs instead of its own `_safeFetchWithRedirects` loop

**Context:** `fetch.mjs:75-114` (`_followRedirects`) and `robots.mjs:19-38` (`_safeFetchWithRedirects`) share the redirect loop core (~20 lines): iterate up to `MAX_HOPS`, check 3xx, extract Location, resolve URL, SSRF-validate, loop. **Key differences: (1)** fetch.mjs accepts a callable `fetchFn`; robots.mjs accepts `opts` and calls `fetch()` directly. **(2)** After the loop, fetch.mjs reads the response body and checks Content-Length; robots.mjs does not. **(3)** They use different SSRF validation functions: fetch.mjs uses `validateRedirectUrl` (enforces http/https protocol); robots.mjs uses `validateFinalUrl` (no protocol check). The shared helper parameterizes all three via function arguments.

**Interfaces:**
- Consumes: `MAX_HOPS` from constants.mjs, `redactUrl` from ssrf.mjs (both already imported)
- Produces: `followRedirects(url, fetchFn, validateFn)` export from fetch.mjs

**Interface (written in full):**
```js
// fetch.mjs — new shared export
export async function followRedirects(url, fetchFn, validateFn) {
  let currentUrl = url;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const response = await fetchFn(currentUrl);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect ${response.status} without Location header`);
      const nextUrl = new URL(location, currentUrl).href;
      if (!(await validateFn(nextUrl))) {
        throw new Error(`SSRF blocked: redirect hop ${hop + 1} — ${redactUrl(nextUrl)}`);
      }
      currentUrl = nextUrl;
      continue;
    }
    return { response, finalUrl: currentUrl };
  }
  throw new Error(`Too many redirects (>${MAX_HOPS})`);
}
```

**Steps:**
1. Read `src/lib/fetch.mjs` lines 75-114 and `src/lib/robots.mjs` lines 19-38
2. Add `followRedirects` to `src/lib/fetch.mjs`
3. Refactor `_followRedirects` in fetch.mjs to call the shared helper (keep post-loop body read + Content-Length check in fetch.mjs)
4. Refactor `_safeFetchWithRedirects` in robots.mjs to import and use `followRedirects` from fetch.mjs (pass `validateFinalUrl` as `validateFn`)
5. **Verify SSRF contracts:** fetch.mjs MUST call `followRedirects(url, fetchFn, validateRedirectUrl)`, robots.mjs MUST call `followRedirects(url, fetchFn, validateFinalUrl)` — swapping these is an SSRF bypass
6. Verify → `cd src && node -e "import('./lib/fetch.mjs').then(m => console.log(typeof m.followRedirects))"` → expected: `function`
7. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
8. Commit → `refactor: extract shared followRedirects helper for fetch.mjs and robots.mjs`

**Scope boundary:** Do NOT change error message format (keep `>${MAX_HOPS}`, not `(max ${MAX_HOPS})` — match existing codebase convention). Do NOT change the post-loop body validation in fetch.mjs. Do NOT change robots.mjs's SSRF contract (validateFinalUrl vs validateRedirectUrl — pass the right function to followRedirects). Explicitly verify each call site uses the correct validation function.

---

### Task 8: Extract forceKillChromium helper

**Files to modify:**
- `src/lib/browser.mjs` — add `forceKillChromium()` export
- `src/scrape.mjs` — replace inline pkill block with `forceKillChromium()` call
- `src/serve.mjs` — replace inline pkill block with `forceKillChromium()` call

**Context:** The pkill safety net (`execFileSync('pkill', ['-f', 'chromium.*--headless', ...])`) is copy-pasted identically in scrape.mjs:895-901 and serve.mjs:710-716. **validateScrapeRequest extraction was dropped** — the 4 HTTP handlers don't share an identical preamble (different ordering of rate-limit, parse, SSRF, semaphore acquire). Extracting a shared helper would force restructuring each handler, increasing diff size and risk for marginal dedup. The `ssrfBlockedError` from Task 5 already covers the SSRF error dedup; rate-limit + URL-check are ~3 lines each, not worth abstracting.

**Interfaces:**
- Consumes: nothing new
- Produces: `forceKillChromium()` from browser.mjs

**Interface (written in full):**
```js
// browser.mjs — new export
export function forceKillChromium() {
  try {
    execFileSync('pkill', ['-f', 'chromium.*--headless', '-u', String(process.getuid?.() ?? 0)],
      { timeout: 2000, stdio: 'ignore' });
  } catch {}
}
```

**Steps:**
1. Read `src/lib/browser.mjs` to find `triggerShutdown` location
2. Add `forceKillChromium()` export to `src/lib/browser.mjs`
3. Read `src/scrape.mjs` lines 895-901 — replace inline pkill with `forceKillChromium()` import + call
4. Read `src/serve.mjs` lines 710-716 — replace inline pkill with `forceKillChromium()` import + call
5. Verify → `cd src && node -e "import('./lib/browser.mjs').then(m => console.log(typeof m.forceKillChromium))"` → expected: `function`
6. Gate → `cd src && npm test 2>&1 | tail -3` → expected: all pass
7. Commit → `refactor: extract forceKillChromium helper for shared pkill logic`

**Scope boundary:** Do NOT change shutdown timeout values. Do NOT change handler response formats. Do NOT touch mcp.mjs shutdown handler (different pattern — no pkill, no HTTP). Do NOT extract validateScrapeRequest — handler preambles differ in ordering.

---

## Phase 4: Final Verification

### Task 9: Full test suite + lint + format + smoke test

**Files to modify:** None (read-only verification)

**Steps:**
1. `cd src && npx eslint lib/ serve.mjs scrape.mjs pagehaul.mjs` → expected: 0 errors
2. `cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore` → expected: all pass
3. `cd src && npm test 2>&1 | tail -10` → expected: all pass (948+ tests)
4. `cd src && node scrape.mjs scrape https://httpbin.org/html --tier=ultralight` → expected: markdown output
5. Gate → all of the above pass
6. Commit → `chore: verify lint + format + tests after dead code cleanup`

**Scope boundary:** Do NOT modify any source files

---

### Task 10: Documentation update

**Files to modify:**
- `AGENTS.md` — update Key Files section with new helpers (normalizeCrawlParams, validateTierHint, ssrfBlockedError, forceKillChromium, followRedirects)
- `CLAUDE.md` — update test count, line counts if changed
- `CONTRIBUTING.md` — update MCP tool section (remove `TOOL_HANDLERS` reference, update mcp.mjs import paths description)

**Steps:**
1. Run `cd src && npm test 2>&1 | grep "# pass"` for new test count
2. Run `wc -l src/lib/*.mjs src/*.mjs` for updated line counts
3. Update AGENTS.md: add new shared helpers to architecture description
4. Update CLAUDE.md: test count, source line counts
5. Run `node scripts/sync-docs.mjs` to sync root shadows
6. Verify → `node scripts/sync-docs.mjs --check` → expected: passes
7. Commit → `docs: update documentation after dead code cleanup`

**Scope boundary:** Do NOT rewrite documentation — only update affected sections

---

## Dependency Chain

```
Phase 1 (parallel — no shared files):
  Task 1 (waf cleanup + test removal)
  Task 2 (logger cleanup + test removal)
  Task 3 (test consolidation + mcp export + path fixes)

Phase 2 (sequential — both modify serve.mjs):
  Task 4 (normalizeCrawlParams extraction)
  Task 5 (validateTierHint + ssrfBlockedError helpers)

Phase 3 (sequential — all modify serve.mjs or fetch/robots):
  Task 6 (createSemaphore for crawl)
  Task 7 (followRedirects helper)
  Task 8 (forceKillChromium extraction)

Phase 4 (sequential):
  Task 9 (full verification)
  Task 10 (documentation)
```

**Parallelizable:** Tasks 1, 2, 3 can run simultaneously (Phase 1)
**Critical path:** Task 4 → Task 5 → Task 6 → Task 8 → Task 9 → Task 10
**Estimated:** ~2-3 hours (10 tasks, mostly surgical edits)

## Verification Commands Summary

```bash
# After every task:
cd src && npm test 2>&1 | tail -3

# After all tasks:
cd src && npx eslint lib/ serve.mjs scrape.mjs pagehaul.mjs
cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore
cd src && node scrape.mjs scrape https://httpbin.org/html --tier=ultralight
node scripts/sync-docs.mjs --check
```

---

## Revision Log

### Round 1 — Council Review (4 voices: Architecture, Security, Quality, Completeness)

**2 CRITICAL fixes applied:**
- **Task 1:** Added `src/tests/waf.test.mjs` to files to modify. Plan now includes removing ~26 header-specific test cases alongside the dead header detection code. (Architecture + Quality found: tests call `detectWaf({ header: 'value' }, '')` and would break)
- **Task 4:** Removed fabricated rate limiter write-back bug claim. `_ipHits.set(ip, hits)` already exists at serve.mjs:164. `_pruneRateLimits` is correct background GC with `RATE_MAP_MAX=1000` memory cap — kept unchanged. Task renamed to "Extract normalizeCrawlParams shared helper". (Security + Completeness + Quality confirmed: write-back exists, sweep is deliberate)
- **Task 4 maxPagesCap:** Changed default from 200 → 50 for serve.mjs/mcp.mjs. scrape.mjs passes `{ maxPagesCap: 200 }` explicitly. (Security: prevents 4x SSRF amplification on network-facing HTTP server)

**8 HIGH fixes applied:**
- **Task 2:** Added `src/tests/logger.test.mjs` to files to modify. Plan now includes removing 3 JSON_LOG test cases. (Architecture found: 3 tests explicitly test JSON_LOG)
- **Task 3:** Added mcp.mjs `../lib/` → `./` path fixes (5 imports). Added validatePath test consolidation (4 duplicate tests from scrape.test.mjs → ssrf-path.test.mjs). (Completeness found: redundant paths + test overlap)
- **Task 5 ssrfBlockedError scope:** Reduced from "10+" to "~7-8". Excluded mcp.mjs `_ssrfGuard` (`SSRF_BLOCKED:` prefix), scrape.mjs `Crawl seed`/`Sitemap` variants. (Security + Quality found: variant messages would break)
- **Task 5 Object.hasOwn:** Added serve.mjs tierHint validation missing `Object.hasOwn` prototype guard (SEC-052 security inconsistency). (Completeness found: serve.mjs:566 lacks guard that crawl.mjs/mcp.mjs have)
- **Task 5 crawl.mjs:** Clarified BOTH tierHint validation blocks (tierHintFile + tierHintRaw) must be replaced. (Quality found: plan only addressed one)
- **Task 5 try/catch:** Added note that mcp.mjs and serve.mjs need try/catch wrapping for `validateTierHint` (different error response patterns). (Quality found)
- **Task 7:** Corrected "near-identical" to "share redirect loop core only (~20 lines)". Added note about post-loop body read difference. Added SSRF validation function verification step. Fixed error message format to match codebase convention (`>${MAX_HOPS}` not `(max ${MAX_HOPS})`). (Architecture + Security + Quality found)
- **Task 8:** Removed `validateScrapeRequest` extraction (over-scoped — 4 handlers differ in ordering). Task simplified to forceKillChromium only. (Completeness + Quality found: handleScrape has semaphore interleaved between rate-limit and SSRF)

**3 MEDIUM items documented (accepted or addressed):**
- Task 5: serve.mjs tierHint error message format change → test update step added
- Task 10: Added CONTRIBUTING.md update for TOOL_HANDLERS removal
- Out of Scope: Fixed process error handler description (was "intentionally different" — actually identical)

### Round 2 — Council Re-check (4 voices on revised sections)

**1 CRITICAL fix applied:**
- **Task 4 property name mapping:** `normalizeCrawlParams` expects `{depth, maxPages, delay}` but scrape.mjs uses `crawl-depth`/`crawl-max-pages` and mcp.mjs uses `maxDepth`. Steps 2-4 now show explicit property mapping at each call site. (Architecture found: executing as-written would silently drop to defaults for CLI and MCP)

**2 HIGH fixes applied:**
- **Task 1 step ordering:** Swapped steps 2-3 so call site removal comes before function definition removal. Zero-breakage ordering throughout. (Architecture found: original ordering created intermediate ReferenceError)
- **Task 5 ssrfBlockedError count:** Corrected from "~7-8" to exactly 6 (4 serve.mjs + 2 scrape.mjs). (Quality sub-agents + Explore agent confirmed)

**1 MEDIUM fix applied:**
- **Task 1 test count:** Corrected from "~26" to "16 header-dependent tests" (15 header-only + 1 combined). (Quality sub-agent enumerated all 31 tests)

**Observations noted (not findings):**
- Task 7: fetch.mjs uses both `validateRedirectUrl` (per hop) and `validateFinalUrl` (post-loop) — plan correctly says pass `validateRedirectUrl` as per-hop fn, executor should be aware of post-loop call
- Task 7: fetch.mjs SSRF blocked error uses `→` separator while robots.mjs uses `—`. Shared helper should preserve each caller's separator (add `separator` param to `followRedirects`, default `—`).
- Task 5: serve.mjs error message drops `in tierHint` context — minor UX regression for HTTP API consumers, test update in step 7 handles it

---

## PLAN LOCKED

> **Lock timestamp:** 2026-07-26
> **Iterations:** 2 (round 1: 2 CRIT + 8 HIGH found + fixed → round 2: 1 CRIT + 2 HIGH found + fixed → exit)
> **Final verdict:** 0 CRITICAL, 0 HIGH across all 4 council voices (Architecture, Security, Quality, Completeness)
> **Ready for execution:** YES
