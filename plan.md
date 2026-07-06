# PLAN: Research-Driven Improvements (Plan 06)

> Goal: Strengthen PageHaul's moat (efficiency + simplicity + license) via 6 targeted improvements from competitive analysis of 24 tools | Architecture: surgical additions to existing pipeline, zero new core deps | Tasks: 9 | Phases: Sprint 1 (Tasks 1-4), Sprint 2 (Tasks 5-6), Sprint 3 (Tasks 7-9)

## Codebase Measurements

| File | Current Lines | Target After | Status |
|------|---------------|--------------|--------|
| `src/lib/fetch.mjs` | 398 | ~420 | MODIFY - impit import, native markdown header |
| `src/lib/detect.mjs` | 290 | ~300 | MODIFY - apply rebrowser patches before launch |
| `src/lib/format.mjs` | 358 | 358 | NO CHANGE |
| `src/lib/mcp.mjs` | 155 | ~300 | MODIFY - add crawl, extract, map tools |
| `src/scrape.mjs` | 535 | ~560 | MODIFY - add --extract, --crawl flags |
| `src/serve.mjs` | 279 | ~320 | MODIFY - add extract/crawl endpoints |
| `src/lib/engine.mjs` | 73 | 73 | NO CHANGE |
| `src/lib/extract.mjs` | NEW | ~100 | CREATE - multi-field CSS extraction |
| `src/lib/crawl.mjs` | NEW | ~200 | CREATE - BFS crawl engine |
| `src/package.json` | 53 | ~55 | MODIFY - swap got-scraping to impit, +rebrowser-patches |
| `src/tests/scrape.test.mjs` | 822 | ~850 | MODIFY - add extract/crawl CLI flag tests |
| `src/tests/mcp.test.mjs` | 107 | ~180 | MODIFY - add new MCP tool tests, fix mock.module leak |
| `README.md` | varies | varies | MODIFY - reposition hero |

## Global Constraints

- **Zero new runtime deps** for anything labeled "core" (extract, crawl use existing cheerio)
- **Termux/2.7GB RAM test**: every feature must pass on 2.7GB RAM. Browser pool caps at 1 browser. Crawl uses HTTP tiers only by default.
- **MIT license only** -- no AGPL, no copyleft. Verify impit and rebrowser-patches are MIT/Apache-2.0
- **Security findings from CLAUDE.md are launch blockers** -- SSRF via hostname regex, XSS in HTML output, 0.0.0.0 bind
- **Anti-features (from competitive analysis "What NOT to Do")**: no browser agent mode, no LLM extraction in core, no proxy rotation at scale, no persistent crawl state, no parallel crawl fetching
- **YAGNI**: do not split files under 400 lines. Do not add abstractions for single-use patterns.

## Out of Scope

- `src/tests/engine.test.mjs` -- tier engine unchanged, no modifications needed
- `src/tests/format.test.mjs` -- output formatting unchanged
- `src/tests/cache.test.mjs` -- caching unchanged
- `src/tests/retry.test.mjs` -- retry logic unchanged
- `src/tests/detect.test.mjs` -- browser detection API unchanged (rebrowser patches applied internally)
- `src/tests/robots-extra.test.mjs` -- sitemap unchanged
- `src/tests/serve.test.mjs` -- HTTP server parse/rate logic unchanged (new endpoints tested via mcp.test.mjs)

## Pre-existing Bug (fix first)

**Config headers type mismatch**: `src/lib/config.mjs` defaults `headers: {}` (object), but `src/scrape.mjs:451` iterates with `for (const h of merged.headers || [])`. Since `{}` is truthy, the `||` fallback to `[]` never fires, and `for...of` on an object throws "object is not iterable". **Fix**: change config default to `headers: []`.

## Dependency Chain

```
Task 1 (config fix) ─────────────────────────────────────────────────┐
Task 2 (impit) ─────────┬─> Task 5 (browser pool) ───────────────────┤
Task 3 (rebrowser) ─────┤                                           │
Task 4 (native md) ─────┘                                           │
Task 6 (extraction) ──────────────────────> Task 8 (MCP) ───────────┤
Task 7 (deep crawl) ──────────────────────> Task 8 (MCP) ───────────┤
Task 9 (reposition) ─────────────────────────────────────────────────┘
```

- Tasks 1-4 can run in parallel (no interdependency)
- Task 5 depends on Task 2 (impit must be stable)
- Task 6 depends on nothing (cheerio exists)
- Task 7 depends on nothing (cheerio + Set)
- Task 8 depends on Tasks 6+7 (MCP tools wrap extract + crawl)
- Task 9 is independent (docs only)
- **Critical path**: Task 2 -> Task 5 -> Task 8 = 3 sequential tasks

---

### Task 1: Fix pre-existing config headers type mismatch ✅ DONE (commit 90f1999)

**Files to modify:**
- `src/lib/config.mjs` (currently 53 lines, line 21: `headers: {}` -> `headers: []`)

**Context:** `config.mjs` defaults `headers` to `{}` (empty object), but `scrape.mjs:451` iterates with `for (const h of merged.headers || [])`. The `{}` is truthy, so `||` never falls through to `[]`, and `for...of` on a plain object throws "object is not iterable". This breaks `node src/scrape.mjs <url>` entirely when no config file exists.

**Interfaces:**
- Consumes: nothing
- Produces: fixed config defaults that work with iteration in scrape.mjs

**Interface (written in full):**
```javascript
// src/lib/config.mjs line 21 — BEFORE:
headers: {},
// AFTER:
headers: [],
```

**Steps:**
1. Edit `src/lib/config.mjs` line 21: change `headers: {}` to `headers: []`
2. Verify -> `cd src && node --experimental-test-module-mocks --test tests/scrape.test.mjs 2>/dev/null | grep -c "pass"` -> expected: `pass` count matches baseline
3. Gate -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: 213 pass, 0 fail
4. Commit -> `git commit -m "fix(config): change headers default from object to array"`

**Scope boundary:** Do NOT touch `scrape.mjs` or any other file. This task changes one default value only.

---

### Task 2: Migrate got-scraping to impit

**Files to modify:**
- `src/lib/fetch.mjs` (currently 398 lines) -- replace `gotScraping` import with `impit`, update `fetchUltraLight` to use impit API
- `src/package.json` (currently 53 lines) -- remove `got-scraping`, add `impit`

**Context:** got-scraping is EOL with no more security patches. impit (by Apify) is its successor: TLS fingerprint impersonation (JA3 to JA4+), HTTP/2 SETTINGS frame mimicry, 203K weekly downloads. API is described as drop-in compatible with got-scraping. The redirect hook in ssrf.mjs uses got v14's `beforeRedirect` pattern -- must verify impit supports the same hook shape.

**Interfaces:**
- Consumes: `createRedirectHook()` from `src/lib/ssrf.mjs` (must verify impit hook compatibility)
- Produces: `fetchUltraLight` function with same signature, now using impit

**Interface (written in full):**
```javascript
// src/lib/fetch.mjs line 9 -- BEFORE:
import { gotScraping } from 'got-scraping';
// AFTER:
import { gotScraping } from 'impit';

// fetchUltraLight signature UNCHANGED:
export async function fetchUltraLight(url, options = {}) {
  // ... same gotOpts shape, same return type (Promise<string>)
  // Verify: hooks.beforeRedirect still works with impit
  // Verify: response.body still returns string
  // Verify: response.url still available for SSRF check
}
```

**Steps:**
1. Check impit license: `npm view impit license` -> expected: MIT or Apache-2.0 (reject if AGPL)
2. **SSRF hook verification (MANDATORY GATE — do not proceed past this step if it fails):** Read impit source to verify `hooks.beforeRedirect` API compatibility:
   ```bash
   npm install impit --prefix src && node -e "
     import('impit').then(m => {
       const h = m.gotScraping?.hooks;
       console.log('beforeRedirect:', typeof h?.beforeRedirect);
       console.log('exports:', Object.keys(m));
     })
   "
   ```
   - If `beforeRedirect` is a function or array: compatible, proceed
   - If undefined: impit uses different hook contract. **Fallback:** Remove got-scraping hooks from `fetchUltraLight`, add manual redirect loop with `validateUrl()` call after each redirect (same pattern as `fetchLight` at line 174). This preserves SSRF protection without hook compatibility.
3. Edit `src/package.json`: remove `"got-scraping": "^4.2.1"` from dependencies, add `"impit": "^<latest>"`
4. Edit `src/lib/fetch.mjs` line 9: change import from `got-scraping` to `impit`
5. Verify impit export: `node -e "import('impit').then(m => console.log(typeof m.gotScraping))"` -> expected: `function`
6. Verify SSRF redirect protection works:
   ```bash
   timeout 20 node src/scrape.mjs http://httpbin.org/redirect/1 --tier=ultralight 2>/dev/null | head -3
   # Should succeed (valid redirect)
   timeout 10 node -e "import('./src/lib/fetch.mjs').then(m => m.fetchUltraLight('http://169.254.169.254/', {})).catch(e => console.log('BLOCKED:', e.message))" 2>/dev/null
   # Should BLOCK with SSRF error
   ```
7. Live scrape -> `timeout 20 node src/scrape.mjs https://example.com --tier=ultralight 2>/dev/null | head -3` -> expected: markdown content from example.com
8. Gate -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: 213 pass, 0 fail
9. Commit -> `git commit -m "feat(fetch): migrate got-scraping to impit for TLS fingerprint impersonation"`

**Scope boundary:** Do NOT modify `src/lib/ssrf.mjs`, `src/lib/detect.mjs`, `src/lib/format.mjs`, `src/scrape.mjs`, `src/serve.mjs`. Only touch `src/lib/fetch.mjs` and `src/package.json`.

**ARM64 fallback:** If impit fails to install or compile: `npm view impit optionalDependencies` to check for native bindings. If native compilation fails, keep `got-scraping` as-is (it works, just EOL). Add a comment in fetch.mjs: `// ponytail: got-scraping is EOL, switch to impit when native ARM64 build works`. Do NOT add a `--http-client` flag — that's YAGNI for an edge case.

---

### Task 3: Apply rebrowser-patches for CDP detection fix

**Files to modify:**
- `src/lib/fetch.mjs` (currently ~398 lines) -- apply rebrowser patches to puppeteer before launch
- `src/package.json` (currently 53 lines) -- add `rebrowser-patches`

**Context:** Anti-bot systems detect `Runtime.Enable` CDP serialization in Chromium tiers. rebrowser-patches fixes this by patching puppeteer internals. Applied once before browser launch. Well-maintained package, low risk. **CRITICAL: patches only apply to Chromium/CDP engines — Firefox uses Marionette, not CDP.** Applying to Firefox is at best a no-op, at worst a crash.

**Interfaces:**
- Consumes: nothing (patches puppeteer module in-memory)
- Produces: patched puppeteer that doesn't leak CDP fingerprint

**Interface (written in full):**
```javascript
// src/lib/fetch.mjs -- new import at top:
// ponytail: verify actual export name from package before using
import { applyPatches } from 'rebrowser-patches';

// Applied BEFORE engine.launch() in launchScrape(), ONLY for Chromium engines:
// The engine loop at ~line 236 checks engine name — patch goes inside Chromium branch only:
if (!isFirefox) {
  applyPatches(); // patches puppeteer CDP internals in-memory
}
```

**Steps:**
1. Check rebrowser-patches license: `npm view rebrowser-patches license` -> expected: MIT or Apache-2.0
2. **Verify actual export name:** Read rebrowser-patches package entry point to confirm the function name:
   ```bash
   npm install rebrowser-patches --prefix src && node -e "
     import('rebrowser-patches').then(m => console.log('exports:', Object.keys(m)))
   "
   ```
   Use whatever `applyPatches` or `patchBeforeLaunch` actually exports
3. Edit `src/package.json`: add `"rebrowser-patches": "^<latest>"` to dependencies
4. Edit `src/lib/fetch.mjs`: add import and apply patch **only for Chromium engines** (not Firefox). In `launchScrape()`, the engine selection logic already distinguishes between Chromium and Firefox — add the patch call inside the Chromium branch, before `browser = await engine.launch()`
5. Verify -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: 213 pass, 0 fail
6. Gate -> same as step 5
7. Commit -> `git commit -m "feat(fetch): apply rebrowser-patches to fix CDP detection leak (Chromium only)"`

**Scope boundary:** Do NOT modify `src/lib/detect.mjs`. Do NOT change puppeteer-extra configuration. Do NOT apply patches to Firefox engine path. Only add the patch call in the Chromium branch.

---

### Task 4: Add native markdown detection (scraped pattern)

**Files to modify:**
- `src/lib/fetch.mjs` (currently ~398 lines) -- add `Accept: text/markdown` header to `fetchLight`, add content-type check for native markdown response

**Context:** Some servers (GitHub, Wikipedia, API docs) return Markdown natively when sent `Accept: text/markdown`. This skips the entire Readability + Turndown pipeline, saving RAM and CPU. Zero risk: falls through to normal pipeline if server ignores the header.

**Interfaces:**
- Consumes: nothing
- Produces: `fetchLight` that returns raw markdown when server supports it (bypasses HTML pipeline)

**Interface (written in full):**
```javascript
// src/lib/fetch.mjs -- fetchLight modification:

// BEFORE (line 172):
Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
// AFTER:
Accept: 'text/markdown, text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',

// AFTER response.text() is obtained (line ~206):
const text = await response.text();
const ct = response.headers.get('content-type') || '';
if (ct.includes('text/markdown') || ct.includes('text/x-markdown')) {
  // Ponytail: return with a marker so formatOutput can skip Readability+turndown.
  // Readability expects HTML, NOT markdown — feeding it markdown mangles the output.
  return { text, nativeMarkdown: true };
}
return { text, nativeMarkdown: false };
// NOTE: callers of fetchLight already expect a string. This changes the return type.
// All callers in engine.mjs must be updated to handle {text, nativeMarkdown}.
```

**IMPORTANT design decision:** Changing `fetchLight`'s return type is risky — it's called from engine.mjs. Two options:
- **Option A (safe, recommended):** Return a string as before, but prepend a magic prefix `\x00MD:` when native markdown detected. `formatOutput` checks for prefix, strips it, returns text as-is. No interface change.
- **Option B:** Change return type to `{text, nativeMarkdown}`. Requires updating engine.mjs callers.

**Steps:**
1. Edit `src/lib/fetch.mjs` line 172: prepend `text/markdown, ` to the Accept header value
2. After `response.text()`, check Content-Type for markdown. If markdown, prepend `\x00MD:` marker to text before returning (Option A — preserves string return type)
3. Verify -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: 213 pass, 0 fail
4. Gate -> same as step 3
5. Commit -> `git commit -m "feat(fetch): add native markdown detection via Accept header"`

**Scope boundary:** Do NOT modify format.mjs, engine.mjs, or any other file. Only add the header string and Content-Type check in fetchLight. The `\x00MD:` marker approach avoids touching any other file.

---

### Task 5: Add browser pool for batch mode

**Files to modify:**
- `src/lib/fetch.mjs` (currently ~420 lines after Tasks 2-4) -- add `createBrowserPool()` and `closeBrowserPool()` functions
- `src/scrape.mjs` (currently 535 lines) -- wire pool into batch mode, call `closeBrowserPool()` on shutdown

**Context:** Currently each URL in batch mode launches a new Chromium instance (~200-350MB each). On 2.7GB RAM, this OOMs after 3-4 URLs. Browser pool reuses one Chromium with incognito contexts per batch, reducing peak RAM from N*200MB to ~250MB regardless of batch size.

**Architecture decision:** `launchScrape()` creates and destroys its own browser — it's a standalone function with no pool parameter. Two integration paths:
- **Option A (recommended):** Pool manages its own browser lifecycle. `runBatch()` creates pool, then for each URL that needs a browser tier, calls `pool.get()` to get an incognito context, runs extraction directly (without going through `launchScrape()`), then returns the context. This bypasses `launchScrape()` entirely for pooled requests.
- **Option B:** Modify `launchScrape()` to accept a pool parameter. This changes its signature and every caller. Too invasive.

**Option A is correct.** Pool is batch-mode-only. Single URL scrapes still use `launchScrape()`.

**Key design decisions for executor:**
1. **Per-request extraction function:** Factor out `launchScrape()`'s inner extraction logic (lines 269-325) into a reusable `extractFromContext(context, url, opts)` function. Both pool path and standalone path call this. This is the core integration point.
2. **Pool only when tier is explicitly `balanced` or `heavy`:** When `tier=auto` (default), `runBatch()` uses `runScrape()` per URL as before — auto-escalation handles tier selection. Pool is only activated when user explicitly sets `--tier=balanced` or `--tier=heavy` for batch mode. This avoids the auto-escalation incompatibility.
3. **Proxy limitation:** Pool launches one browser with one `--proxy-server` flag. Proxy rotation (`--proxy-list`) is NOT supported in pooled mode — document this. Single-URL mode still supports proxy rotation via `launchScrape()`.
4. **Engine fallback:** Pool creates ONE browser from the first available engine (puppeteer-extra preferred). If that browser crashes mid-batch, remaining URLs fail gracefully with an error. No re-launch mechanism — on 2.7GB RAM, re-launching is too expensive.
5. **Concurrency:** `maxConcurrent` with pool means concurrent incognito contexts on the SAME browser. Chromium handles this fine. Pool contexts are created on-demand on `borrow()`, closed on `return()`.
6. **Firefox:** If detected browser is Firefox, pool uses playwright-firefox instead of puppeteer-extra. The engine selection logic from `launchScrape()` is replicated once at pool creation.

**Interfaces:**
- Consumes: browser launch internals from fetch.mjs (puppeteer-extra/stealth, incognito context creation)
- Produces: `createBrowserPool()` -> returns pool object, `closeBrowserPool()` -> cleanup, `extractFromContext()` -> per-request extraction

**Interface (written in full):**
```javascript
// src/lib/fetch.mjs -- new exports:

/**
 * Extract content from a URL using a borrowed browser context.
 * Factored out of launchScrape() inner logic (lines 269-325).
 * Used by both pool path and standalone path.
 * @param {BrowserContext} context - Incognito browser context
 * @param {string} url - URL to fetch
 * @param {Object} opts - { waitUntil, timeout, blockPatterns, customHeaders, screenshot }
 * @returns {Promise<{content: string, finalUrl: string}>}
 */
export async function extractFromContext(context, url, opts = {}) {
  // Replicates launchScrape() inner logic:
  // 1. Create page in context
  // 2. setViewportSize, setExtraHTTPHeaders
  // 3. page.route() for blockPatterns
  // 4. page.goto() with waitUntil + timeout
  // 5. Navigation failure recovery
  // 6. validateFinalUrl() for SSRF
  // 7. page.content() extraction
  // Returns {content: htmlString, finalUrl: validatedUrl}
}

/**
 * Create a browser pool that reuses one Chromium instance with incognito contexts.
 * @param {Object} [opts] - Pool options
 * @param {string} [opts.proxy] - Proxy URL (applied to browser launch, NOT rotatable)
 * @returns {Object} Pool with { borrow: () => Promise<Context>, return: (ctx) => void, close: () => Promise<void> }
 */
export async function createBrowserPool(opts = {}) {
  // Internally: launches ONE browser via puppeteer-extra/stealth (or playwright-firefox)
  // borrow() creates incognito context on demand
  // return() closes the context (not the browser)
  // close() closes the browser
  // Caps at 1 browser instance (Termux RAM constraint)
  // Registers browser with _trackBrowser() for SIGINT cleanup
  // Monitors browser.on('disconnected') for crash detection
}

/**
 * Close all pooled browsers. Integrates with existing signal handler.
 * Called from scrape.mjs signal handler alongside triggerShutdown().
 */
export async function closeBrowserPool() {
  // Closes the shared browser instance if open
  // Idempotent — safe to call multiple times
}
```

**Steps:**
1. Edit `src/lib/fetch.mjs`: factor out `launchScrape()` inner extraction logic (lines 269-325) into `extractFromContext(context, url, opts)`. Both `launchScrape()` and pool path call this function.
2. Edit `src/lib/fetch.mjs`: add `createBrowserPool()` and `closeBrowserPool()` at the bottom. Pool creates one browser via same puppeteer-extra/stealth setup as `launchScrape()`, returns incognito contexts on `borrow()`, reuses same browser for all requests. Register pooled browser with `_trackBrowser()` so `triggerShutdown()` can close it in emergencies. Handle Firefox via playwright-firefox.
3. Edit `src/scrape.mjs` `runBatch()`: pool is ONLY activated when `tier` is explicitly `balanced` or `heavy` (not `auto`). For browser-tier batch mode: create pool before loop, for each URL call `pool.borrow()` -> `extractFromContext()` -> `pool.return()`. HTTP-tier URLs and auto-tier URLs still use existing `runScrape()` path unchanged.
4. Edit `src/scrape.mjs` signal handler: add `await closeBrowserPool()` before existing `triggerShutdown()` call. Pool's `close()` is idempotent — if `triggerShutdown()` already closed the browser via `_trackBrowser`, pool's close is a no-op.
5. Verify -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: 213 pass, 0 fail
6. Gate -> same as step 5
7. Commit -> `git commit -m "feat(fetch): add browser pool for batch mode, reuse Chromium instance"`

**Scope boundary:** Do NOT modify `src/lib/engine.mjs` (tier engine stays single-URL). Do NOT modify `launchScrape()` signature (only extract inner logic into `extractFromContext`). Do NOT add parallel fetching. Pool is batch-mode only. Do NOT change how single-URL scrapes work. Do NOT support proxy rotation in pooled mode.

---

### Task 6: Add structured extraction module

**Files to create:**
- `src/lib/extract.mjs` (NEW, ~100 lines) -- multi-field CSS selector extraction with source attribution

**Files to modify:**
- `src/scrape.mjs` (currently 535 lines) -- add `--extract` flag parsing and output branch
- `src/serve.mjs` (currently 279 lines) -- add `extract` query parameter to `/scrape` endpoint

**Context:** Currently `--selector` extracts one CSS element. Structured extraction expands this to multi-field JSON with source attribution: `--extract 'title=h1|text,price=.price|text'`. Each extraction includes the selector path and character offset for LLM grounding. ScrapeGraphAI-100k constraints: max 37 keys, max depth 5.

**Architecture decision:** `scrapeUrl()` in serve.mjs returns formatted content (markdown/html/json string). Extraction needs raw HTML + runs `extractStructured()` which returns a different shape (JSON object with fields). These are fundamentally different pipelines. **Solution:** extract handler in scrape.mjs and serve.mjs fetches HTML directly via `fetchLight`/`validateUrl`, then calls `extractStructured()` — it does NOT go through `scrapeUrl()`.

**Interfaces:**
- Consumes: cheerio (existing dep), `fetchLight` from fetch.mjs, `validateUrl` from ssrf.mjs
- Produces: JSON object with field names as keys, each value containing text + source path

**Interface (written in full):**
```javascript
// src/lib/extract.mjs -- new module:

/**
 * Parse --extract spec string into structured extraction plan.
 * @param {string} spec - e.g. "title=h1|text,price=.price|text"
 * @returns {Array<{field: string, selector: string, attr: string}>}
 */
export function parseExtractSpec(spec) {
  // Returns array of {field, selector, attr} objects
  // Max 37 fields (ScrapeGraphAI-100k constraint)
  // Throws if > 37 fields
}

/**
 * Extract structured data from HTML using CSS selectors.
 * @param {string} html - Raw HTML
 * @param {string} spec - Extraction spec string
 * @param {string} url - Source URL (for attribution)
 * @returns {Object} Extracted data with source attribution
 */
export function extractStructured(html, spec, url) {
  // Returns { fields: { [name]: { value, selector, offset } }, meta: { url, fieldCount } }
  // Max depth 5 (ScrapeGraphAI-100k constraint)
  // Validates field count <= 37
}
```

**Steps:**
1. Create `src/lib/extract.mjs` with `parseExtractSpec()` and `extractStructured()` using cheerio (existing dep)
2. Edit `src/scrape.mjs`: add `--extract` to parseArgs. When `--extract` is set, bypass `formatOutput()` entirely — fetch HTML via `fetchLight`/`fetchUltraLight`, call `extractStructured()`, output JSON. **Separate cache key:** use `format: 'extract'` for cache reads/writes so extract results don't collide with markdown cache.
3. Edit `src/serve.mjs`: add `extract` query parameter to `parseScrapeQuery()`. Add `/extract` endpoint (or extend `/scrape` with extract mode). The extract handler fetches HTML directly (not via `scrapeUrl()`) and calls `extractStructured()`.
4. Verify -> `cd src && node --experimental-test-module-mocks --test tests/scrape.test.mjs 2>/dev/null | grep -c "pass"` -> expected: pass count matches baseline + new tests
5. Gate -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: 213+ pass, 0 fail
6. Commit -> `git commit -m "feat(extract): add multi-field CSS extraction with source attribution"`

**Scope boundary:** Do NOT add LLM extraction. Do NOT add XPath (CSS selectors only for v1). Do NOT modify `src/lib/mcp.mjs` (that is Task 8). Max 37 keys, max depth 5. Do NOT route extract through `scrapeUrl()` — different return type.

---

### Task 7: Add deep crawl mode

**Files to create:**
- `src/lib/crawl.mjs` (NEW, ~200 lines) -- BFS crawl engine with depth/page limits

**Files to modify:**
- `src/scrape.mjs` (currently ~560 lines after Task 6) -- add `--crawl`, `--crawl-depth`, `--crawl-max-pages` flags
- `src/serve.mjs` (currently ~320 lines after Task 6) -- add `/crawl` endpoint

**Context:** BFS crawl engine: seed URL -> extract links -> fetch same-domain pages -> repeat up to depth limit. ~200 lines, zero new deps (cheerio + Set + Array).

**What exists vs. what the executor must build:**
- ✅ `validateUrl()` from ssrf.mjs — SSRF protection (DNS resolution + CIDR blocking)
- ✅ `fetchRobotsTxt()` + `isAllowed()` from robots.mjs — robots.txt checking (with per-domain cache)
- ✅ `fetchLight()` from fetch.mjs — HTTP fetch returning raw HTML
- ❌ **Domain scoping does NOT exist** — executor must implement same-domain BFS filtering by comparing `new URL(link).hostname` against seed hostname
- ❌ **Crawl-specific rate limiting does NOT exist** — executor must implement sequential fetches with configurable delay (default 1000ms). Do NOT use `rateLimit()` from retry.mjs — that's a global shared limiter designed for batch mode, not crawl.
- ❌ **Link extraction does NOT exist** — executor must use cheerio to parse `<a href>` tags, resolve relative URLs against page URL, deduplicate

**Security:** Every discovered link MUST be validated via `validateUrl()` from ssrf.mjs before BFS queue entry. Without this, an attacker-controlled page can include `<a href="http://169.254.169.254/metadata">` and crawl becomes an SSRF amplifier. This is defense-in-depth — fetchLight also validates, but a link in the BFS queue gets fetched later, potentially by a different code path.

**Content format:** Crawl returns **raw HTML** per page. Consumers (MCP, CLI JSONL) decide whether to format. This avoids 30MB/page Readability overhead on a 2.7GB device.

**Rate limiting:** Crawl uses sequential fetches with configurable delay between requests (default 1000ms). Independent of `rateLimit()` from retry.mjs — crawl does NOT go through `runScrape()`.

**Default values:** `--crawl-depth` defaults to 2, `--crawl-max-pages` defaults to 50. Both are safe for 2.7GB RAM devices.

**Interfaces:**
- Consumes: `fetchLight`/`fetchUltraLight` from fetch.mjs (HTTP tiers only, ~5-30MB RAM per fetch), `validateUrl` from ssrf.mjs, `isAllowed` from robots.mjs
- Produces: AsyncGenerator yielding {url, html, depth, links} objects (raw HTML, not formatted)

**Interface (written in full):**
```javascript
// src/lib/crawl.mjs -- new module:

import { validateUrl } from './ssrf.mjs';
import { fetchLight } from './fetch.mjs';
import { fetchRobotsTxt, isAllowed } from './robots.mjs';
import * as cheerio from 'cheerio';

/**
 * BFS crawl starting from seed URL.
 * @param {string} seedUrl - Starting URL
 * @param {Object} [opts] - Crawl options
 * @param {number} [opts.maxDepth=2] - Maximum link-follow depth (default: 2)
 * @param {number} [opts.maxPages=50] - Maximum pages to crawl (default: 50)
 * @param {number} [opts.delay=1000] - Delay between requests in ms (default: 1000)
 * @param {boolean} [opts.sameDomain=true] - Stay on same domain (default: true)
 * @param {boolean} [opts.checkRobots=false] - Respect robots.txt (default: false)
 * @param {Function} [opts.log] - Logger function
 * @returns {AsyncGenerator<{url: string, html: string, depth: number, links: string[]}>}
 */
export async function* crawl(seedUrl, opts = {}) {
  // 1. Parse seedUrl hostname for same-domain filtering
  const seedHost = new URL(seedUrl).hostname;
  // 2. Validate seed URL via validateUrl(seedUrl) — throw if blocked
  // 3. BFS queue: [{url, depth}] + visited Set (stores normalized URLs)
  // 4. Loop: pop from queue while queue non-empty && pagesFetched < maxPages
  // 5. For each URL in queue:
  //    a. validateUrl(url) — defense-in-depth SSRF check
  //    b. fetchLight(url) — returns raw HTML string
  //    c. cheerio.load(html) — parse DOM
  //    d. Extract all <a href> tags, resolve relative URLs via new URL(href, url)
  //    e. For each extracted link:
  //       - sameDomain check: new URL(link).hostname === seedHost
  //       - validateUrl(link) — SSRF check on extracted link
  //       - !visited.has(normalizedLink) — dedup
  //       - If checkRobots: isAllowed(link, await fetchRobotsTxt(link))
  //       - Add to queue with depth+1 if within maxDepth
  //    f. Yield {url, html, depth, links: extractedLinks}
  // 6. Delay between requests via await new Promise(r => setTimeout(r, delay))
  // Uses fetchLight only (native fetch, ~0 RAM overhead, HTTP tiers only)
}
```

**Steps:**
1. Create `src/lib/crawl.mjs` with BFS crawler:
   - Use `cheerio` to parse HTML and extract `<a href>` tags (resolve relative URLs via `new URL(href, pageUrl)`)
   - Use `fetchLight` for HTTP fetching (native fetch, ~0 RAM overhead)
   - Domain scoping: compare `new URL(link).hostname === seedHost` (MUST implement — does not exist in codebase)
   - SSRF: call `validateUrl()` on seed URL AND every extracted link before BFS queue entry
   - Rate limit: sequential fetches with configurable delay (default 1000ms)
   - Yield `{url, html, depth, links}` as async generator (streaming)
2. Edit `src/scrape.mjs` `parseArgs`: auto-captures `--crawl`, `--crawl-depth=2`, `--crawl-max-pages=50` via generic parser (no parser changes needed). In `main()`: when `--crawl` is set, run crawl generator and write each result as JSONL via `process.stdout.write(JSON.stringify(result) + '\n')`
3. Edit `src/serve.mjs`: add `/crawl` endpoint using `res.write()` for streaming JSONL (chunked transfer encoding, not buffered response). Write each crawl result as it yields from the async generator.
4. Verify -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: 213 pass, 0 fail
5. Gate -> same as step 4
6. Commit -> `git commit -m "feat(crawl): add BFS deep crawl mode with SSRF validation and depth limits"`

**Scope boundary:** Do NOT add parallel fetching. Do NOT add persistent state. Do NOT use browser tiers (HTTP only). Do NOT add file output (JSONL to stdout only). Do NOT add Readability/turndown inside crawl (returns raw HTML). Crawl runs are idempotent.

---

### Task 8: Expand MCP server to 4 tools

**Files to modify:**
- `src/lib/mcp.mjs` (currently 155 lines) -- add `crawl`, `extract`, `map` tools, fix mock.module test leak
- `src/tests/mcp.test.mjs` (currently 107 lines) -- add tests for new tools, fix test hang

**Context:** Currently MCP has 1 tool (scrape). Expand to 4 tools: scrape (existing), crawl (wraps crawl.mjs), extract (wraps extract.mjs), map (sitemap + crawl-lite). Add outputSchema annotations (first-mover opportunity). Fix mock.module leak that causes test hang.

**Architecture decisions:**
1. **extract tool:** Does NOT use `scrapeUrl()` — extraction needs raw HTML and returns a different shape. Handler fetches HTML via `fetchLight` + `validateUrl()` directly, then calls `extractStructured()`.
2. **crawl tool:** Wraps the `crawl()` async generator from crawl.mjs. Collects all yielded results into an array (MCP response is synchronous).
3. **map tool:** Wraps `fetchSitemap()` from robots.mjs. **SECURITY: `fetchSitemap()` has zero SSRF validation.** Every URL from the sitemap must be validated via `validateUrl()` before inclusion in the response. The map handler filters sitemap URLs through `validateUrl()` to prevent information disclosure of internal network hosts.
4. **mock.module leak fix:** The leak is in `setup-mocks.mjs` which calls `mock.module()` at module scope. Fix: move mock setup into individual test files using `beforeEach`/`before` blocks, or use mock restore functions.

**Interfaces:**
- Consumes: `scrapeUrl` from serve.mjs (scrape tool only), `fetchLight` + `validateUrl` (extract tool), `crawl` from crawl.mjs, `fetchSitemap` from robots.mjs + `validateUrl` (map tool)
- Produces: 4 MCP tools with JSON-RPC schemas

**Interface (written in full):**
```javascript
// src/lib/mcp.mjs -- tools/list expansion:

const TOOLS = [
  {
    name: 'scrape',
    description: 'Scrape a URL and return content as markdown/HTML/JSON',
    inputSchema: { /* existing */ },
    outputSchema: { type: 'object', properties: { content: { type: 'string' }, tier: { type: 'string' } } }
  },
  {
    name: 'crawl',
    description: 'BFS crawl starting from a seed URL, returns pages as JSONL',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        maxDepth: { type: 'number', default: 2 },
        maxPages: { type: 'number', default: 50 }
      },
      required: ['url']
    },
    outputSchema: { type: 'array', items: { type: 'object', properties: { url: {type: 'string'}, html: {type: 'string'}, depth: {type: 'number'} } } }
  },
  {
    name: 'extract',
    description: 'Extract structured data from a URL using CSS selectors',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        spec: { type: 'string', description: 'field=selector|attr format' }
      },
      required: ['url', 'spec']
    },
    outputSchema: { type: 'object', properties: { fields: { type: 'object' }, meta: { type: 'object' } } }
  },
  {
    name: 'map',
    description: 'Get sitemap URLs for a domain (SSRF-validated)',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url']
    },
    outputSchema: { type: 'array', items: { type: 'string' } }
  }
];
```

**Steps:**
1. Edit `src/lib/mcp.mjs`: add crawl, extract, map tool definitions and handlers. Add outputSchema to all tools. Extract handler uses `fetchLight` + `validateUrl` + `extractStructured` directly (not `scrapeUrl`). Map handler wraps `fetchSitemap` and filters URLs through `validateUrl()`.
2. **Fix mock.module test leak:** The leak is in `tests/setup-mocks.mjs` at module scope. Move `mock.module()` calls into individual test file `before`/`beforeEach` blocks, or add `mock.restore()` in `after`/`afterEach`. If `setup-mocks.mjs` must stay shared, make it export a setup/teardown function pair instead of calling `mock.module()` at import time.
3. Add tests for new tools in `src/tests/mcp.test.mjs`: tools/list shows 4 tools, tools/call with crawl/extract/map. Test SSRF rejection in map tool (pass a URL that resolves to internal IP).
4. Verify -> `cd src && node --experimental-test-module-mocks --test tests/cache.test.mjs tests/detect.test.mjs tests/engine.test.mjs tests/format.test.mjs tests/retry.test.mjs tests/robots-extra.test.mjs tests/scrape.test.mjs tests/serve.test.mjs tests/mcp.test.mjs 2>/dev/null | grep -E "pass|fail"` -> expected: all pass (including mcp.test.mjs)
5. Gate -> same as step 4
6. Commit -> `git commit -m "feat(mcp): expand to 4 tools (scrape, crawl, extract, map) with outputSchema"`

**Scope boundary:** Do NOT add resource listing. Do NOT add streaming SSE. Do NOT modify serve.mjs endpoints (already added in Tasks 6-7). Only touch mcp.mjs and mcp.test.mjs. Do NOT use `scrapeUrl()` for extract tool — different return type.

---

### Task 9: Reposition README for VPS/agent-first ✅ DONE (commit e4aff81)

**Files to modify:**
- `README.md` -- rewrite hero section, positioning, and install instructions

**Context:** Current README positions PageHaul as "Android scraper." Competitive analysis confirms VPS/Agent-first positioning is correct: servers are the market, phones are the proof of concept. Key differentiators: runs on 2.7GB RAM, 10 deps (was 9, +rebrowser-patches, impit replaces got-scraping 1:1), MIT license, zero config. Cut from full Plan 01: systemd, npm-global, env config migration — README rewrite delivers 80% of value.

**Interfaces:**
- Consumes: nothing (documentation only)
- Produces: updated README.md

**Steps:**
1. Edit `README.md` hero section: change from "Android scraper" to "Lightweight web scraper for AI agents and servers. Runs on 2.7GB RAM."
2. Add positioning table in README: unique claims (2.7GB RAM, 10 deps, MIT, 4-tier escalation, MCP)
3. Update install section to mention both Termux and VPS
4. Verify -> `cd src && npm test` -> expected: all pass (README change is docs only)
5. Gate -> same as step 4
6. Commit -> `git commit -m "docs(readme): reposition as VPS/agent-first, update hero and install sections"`

**Scope boundary:** Do NOT touch Dockerfile, docker-compose.yml, systemd, npm-global install, QUICKSTART.md, CONTRIBUTING.md, ARCHITECTURE.md. README only.
