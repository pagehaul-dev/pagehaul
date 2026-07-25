# PLAN: Ponytail Audit — Remove Over-Engineering & Dead Code
> Goal: Trim ~250-350 source lines and ~900 test lines of dead code, unnecessary abstractions, and duplicated constants. | Architecture: surgical in-place edits, no new modules (except 1 constants file) | Tasks: 10 | Phases: 3

## Codebase Measurements

| File | Current Lines | Target After |
|------|---------------|--------------|
| src/lib/errors.mjs | 67 | ~15 |
| src/lib/constants.mjs | — | ~8 (new) |
| src/lib/fetch.mjs | 215 | ~180 |
| src/lib/browser.mjs | 610 | ~580 |
| src/lib/robots.mjs | 50 | ~48 |
| src/lib/cache.mjs | 160 | ~155 |
| src/lib/mcp.mjs | 240 | ~225 |
| src/lib/config.mjs | 75 | ~73 |
| src/lib/proxy.mjs | 70 | ~65 |
| src/lib/args.mjs | 350 | ~330 |
| src/lib/patches.mjs | 35 | ~33 |
| src/lib/index.mjs | 15 | ~14 |
| src/serve.mjs | 720 | ~705 |
| src/scrape.mjs | 920 | ~890 |
| src/package.json | 100 | ~99 |
| src/tests/errors.test.mjs | 152 | 0 (delete) |
| src/tests/patches.test.mjs | 35 | 0 (delete) |
| src/tests/integration-browser-pool.test.mjs | 44 | 0 (delete) |
| src/tests/performance/leak-detection.test.mjs | 51 | 0 (delete) |
| src/tests/performance/latency-slos.test.mjs | 58 | 0 (delete) |
| src/tests/reliability/circuit-breaker.test.mjs | 127 | 0 (delete) |

## Global Constraints

- **SSRF validation per-hop is inviolable** — any redirect dedup must preserve `validateRedirectUrl()` / `validateFinalUrl()` at every hop in every code path.
- **PagehaulError class MUST survive** — `instanceof` checks in serve.mjs:99, mcp.mjs:228, scrape.mjs:79.
- **Engine.mjs TIER_FETCH must not break** — balanced/heavy function references must remain callable.
- **2.7GB RAM budget** — no change increases memory; circuit breaker stays.
- **All 8 runtime deps are used** — no dependency removals.
- **SPDX headers** — every new file starts with `// SPDX-License-Identifier: MIT`.
- **redactUrl** lives in ssrf.mjs — no ad-hoc URL redaction elsewhere.
- **Test command:** `cd src && npm test` (936 tests, node:test + node:assert/strict)
- **Lint:** `cd src && npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs`
- **Format:** `cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore`

## Out of Scope

- Circuit breaker (BLOCKED — prevents OOM on 50-page crawls)
- pkill safety net (BLOCKED — critical for 2.7GB RAM target)
- Checkpoint machinery (BLOCKED — active user-facing feature)
- createDomainRateLimiter (BLOCKED — different purpose from delay)
- _active counter in serve.mjs (BLOCKED — read by /metrics)
- SUBCOMMAND_FLAGS (BLOCKED — used by completions.mjs)
- KNOWN_FLAGS (BLOCKED — used by parseArgs for flag validation)
- JSON reviver in config.mjs (BLOCKED — prototype pollution defense)
- Security regression tests (BLOCKED — SSRF, URL redaction, XSS coverage)
- memory-budget.test.mjs, concurrent-load.test.mjs (BLOCKED — architectural SLOs)

---

## Phase 1: Foundational Cuts

### Task 1: Trim errors.mjs and delete errors.test.mjs

**Files to modify:**
- `src/lib/errors.mjs` (67 lines → ~15 lines)

**Files to delete:**
- `src/tests/errors.test.mjs` (152 lines — tests dead infrastructure)

**Context:** Only SSRF_BLOCKED is imported by production code (lib/scrape.mjs:17). isOperational, toJSON, CODE_TO_STATUS, statusCode — never read in production. createError factory has 1 caller that can be inlined. PagehaulError class must survive (instanceof checks in 3 files).

**Interfaces:**
- Consumes: Nothing
- Produces: Trimmed errors.mjs exporting `PagehaulError` class + `SSRF_BLOCKED` constant

**Interface (written in full):**
```javascript
// SPDX-License-Identifier: MIT
export const SSRF_BLOCKED = 'SSRF_BLOCKED';

export class PagehaulError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, { cause }); // cause chain preserved — used by mcp-happy.test.mjs
    this.name = 'PagehaulError';
    this.code = code;
  }
}
```

**Note:** `{ cause }` MUST survive in the constructor — mcp-happy.test.mjs passes `{ cause: new Error(...) }`. Silently dropping it loses the error cause chain (correctness regression invisible until debugging).

**Steps:**
1. Read `src/lib/errors.mjs` to understand current structure
2. Read `src/lib/scrape.mjs:11,17` to see createError caller — inline to `throw new PagehaulError(SSRF_BLOCKED, ...)`
3. Rewrite `src/lib/errors.mjs` to only export SSRF_BLOCKED and PagehaulError (~15 lines)
4. Delete `src/tests/errors.test.mjs`
5. Verify → `rg "isOperational|toJSON|CODE_TO_STATUS|createError|statusCode" src/lib/errors.mjs` → expected: 0
6. Verify → `rg "PagehaulError" src/serve.mjs src/lib/mcp.mjs src/scrape.mjs` → expected: 3 matches
7. Gate → `cd src && npm test` → expected: all pass
8. Commit → `git commit -m "refactor(errors): trim errors.mjs to essentials, delete dead test coverage"`

**Scope boundary:** Do NOT touch serve.mjs, mcp.mjs, or scrape.mjs import statements beyond the createError inline.

---

### Task 2: Delete dead test files

**Files to delete:**
- `src/tests/patches.test.mjs` (35 lines — tautological)
- `src/tests/integration-browser-pool.test.mjs` (44 lines — minimal wrapper)
- `src/tests/performance/leak-detection.test.mjs` (51 lines — environment-dependent)
- `src/tests/performance/latency-slos.test.mjs` (58 lines — p99 of 5 is max)
- `src/tests/reliability/circuit-breaker.test.mjs` (127 lines — 4-deep mock stack)

**Context:** patches.test.mjs asserts SHA-256 hex length == 64 (always true) and typeof function (tautology). Performance tests encode environment-dependent SLOs. Circuit breaker test uses heavy mocking to test internal state transitions already exercised by integration tests.

**Interfaces:**
- Consumes: Task 1 (errors.test.mjs already deleted)
- Produces: ~315 test lines removed

**Steps:**
1. Delete all 5 files
2. Verify → `cd src && npm test 2>&1 | tail -5` → expected: all pass
3. Verify → `find src/tests -name '*.mjs' | wc -l` → expected: decreased by 5
4. Gate → `cd src && npm test` → expected: all pass
5. Commit → `git commit -m "test: remove tautological and environment-dependent test files"`

**Scope boundary:** Do NOT delete regression/, adversarial/, security/ tests. Do NOT delete memory-budget.test.mjs or concurrent-load.test.mjs.

---

### Task 3: Remove dead exports from 4 modules

**Files to modify:**
- `src/lib/ssrf.mjs` — remove `clearDnsCache` export (zero production callers)
- `src/lib/cache.mjs` — remove `getCacheKey` export (only used internally)
- `src/lib/retry.mjs` — remove `createRateLimiter` export (only used internally)
- `src/lib/format.mjs` — remove `extractReadable` export (only called internally)
- `src/lib/index.mjs` — remove `clearDnsCache` re-export

**Context:** 4 functions exported but never imported by any production code outside their module. clearDnsCache has zero callers (only a browser.mjs comment says "skip"). getCacheKey only used by cacheRead/cacheWrite. createRateLimiter only used to create singleton. extractReadable only called by formatOutput.

**Interfaces:**
- Consumes: Nothing
- Produces: 4 modules with reduced export surface

**Steps:**
1. In ssrf.mjs: remove export from clearDnsCache (or delete if zero callers)
2. In cache.mjs: remove `export` from getCacheKey
3. In retry.mjs: remove `export` from createRateLimiter
4. In format.mjs: remove `export` from extractReadable
5. In index.mjs: remove clearDnsCache re-export line
6. Verify → `rg "clearDnsCache|getCacheKey|createRateLimiter|extractReadable" src/ --include='*.mjs' | grep "export"` → expected: 0
7. Gate → `cd src && npm test` → expected: all pass
8. Commit → `git commit -m "refactor: remove dead exports from ssrf, cache, retry, format"`

**Scope boundary:** Do NOT rename functions — just remove export keyword. Do NOT modify internal callers.

---

## Phase 2: Shared Constants & Structural Dedup

### Task 4: Extract shared MAX_HOPS and MAX_BODY_SIZE constants

**Files to create:**
- `src/lib/constants.mjs` (~8 lines)

**Files to modify:**
- `src/lib/fetch.mjs` — remove 2 local MAX_HOPS declarations, import from constants
- `src/lib/robots.mjs` — remove local MAX_HOPS, import from constants
- `src/lib/browser.mjs` — remove local MAX_BODY_SIZE, import from constants

**Context:** MAX_HOPS = 10 defined 3 times (fetch.mjs ×2, robots.mjs ×1). MAX_BODY_SIZE = 50MB defined 2 times (fetch.mjs, browser.mjs). Same values, same purpose. Single source of truth prevents drift.

**Interfaces:**
- Consumes: Nothing
- Produces: `src/lib/constants.mjs` exporting MAX_HOPS and MAX_BODY_SIZE

**Interface (written in full):**
```javascript
// SPDX-License-Identifier: MIT
// why: shared numeric constants — single source of truth to prevent drift
export const MAX_HOPS = 10;
export const MAX_BODY_SIZE = 50 * 1024 * 1024; // 50 MB — OOM prevention
```

**Steps:**
1. Create `src/lib/constants.mjs` with exports
2. In fetch.mjs: remove both `const MAX_HOPS = 10;` declarations, add `import { MAX_HOPS, MAX_BODY_SIZE } from './constants.mjs';`
3. In robots.mjs: remove `const MAX_HOPS = 10;`, add `import { MAX_HOPS } from './constants.mjs';`
4. In browser.mjs: remove `const MAX_BODY_SIZE = 50 * 1024 * 1024;`, add `import { MAX_BODY_SIZE } from './constants.mjs';`
5. Verify → `rg "const MAX_HOPS" src/lib/ --include='*.mjs'` → expected: only constants.mjs
6. Verify → `rg "const MAX_BODY_SIZE" src/lib/ --include='*.mjs'` → expected: only constants.mjs
7. Gate → `cd src && npm test` → expected: all pass
8. Commit → `git commit -m "refactor: extract MAX_HOPS and MAX_BODY_SIZE to shared constants"`

**Scope boundary:** Do NOT extract values that appear only once. Leave fetch redirect loop dedup to Task 5.

---

### Task 5: Deduplicate fetchUltraLight/fetchLight redirect loops

**Files to modify:**
- `src/lib/fetch.mjs` — extract shared redirect loop helper

**Context:** fetchUltraLightImpl (lines 76-124) and fetchLightImpl (lines 134-195) share ~45 lines of redirect loop logic. Differences are per-call options (impit vs native fetch, referer handling, content-type prefix), not structural.

**Interfaces:**
- Consumes: Task 4 (MAX_HOPS from constants.mjs)
- Produces: `_followRedirects` helper function in fetch.mjs

**Interface (written in full):**
```javascript
/**
 * Follow redirect chain with per-hop SSRF validation, then read body.
 * Covers: redirect loop + Content-Length check + binary detection + body size check.
 * Returns { text, response } so caller can post-process (e.g. markdown prefix).
 *
 * @param {string} startUrl
 * @param {Function} fetchFn - async (url) => Response — performs one HTTP fetch
 * @returns {{ text: string, response: Response }} final body + raw response
 */
async function _followRedirects(startUrl, fetchFn) {
  let currentUrl = startUrl;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const response = await fetchFn(currentUrl);
    if (response.status < 300 || response.status >= 400) {
      // Non-redirect: validate final URL, check body, return
      await validateFinalUrl(response.url);
      const cl = Number(response.headers.get('content-length'));
      if (cl > MAX_BODY_SIZE) throw new Error(`Response too large (${cl} bytes)`);
      assertNotBinary(response);
      const text = await response.text();
      if (text.length > MAX_BODY_SIZE) throw new Error(`Response body too large`);
      return { text, response };
    }
    const location = response.headers.get('location');
    if (!location) return { text: await response.text(), response };
    const nextUrl = new URL(location, currentUrl).href;
    await validateRedirectUrl(nextUrl); // SSRF validation per hop — inviolable
    currentUrl = nextUrl;
  }
  throw new Error(`Too many redirects (>${MAX_HOPS})`);
}
```

**Scope:** Only unifies the TWO loops inside `fetch.mjs` (fetchUltraLightImpl and fetchLightImpl). Does NOT touch `robots.mjs` `_safeFetchWithRedirects` — that uses `validateFinalUrl` (different SSRF contract) and returns raw Response (no body reading).

**Steps:**
1. Read fetch.mjs to map both redirect loops completely
2. Identify shared structure vs per-function differences
3. Extract `_followRedirects` helper
4. Refactor fetchUltraLightImpl to use helper with impit-specific fetchFn
5. Refactor fetchLightImpl to use helper with native fetch fetchFn
6. Verify → `rg "_followRedirects" src/lib/fetch.mjs` → expected: 3 (definition + 2 calls)
7. Verify → `cd src && node src/scrape.mjs scrape https://httpbin.org/html --tier=ultralight` → expected: success
8. Gate → `cd src && npm test` → expected: all pass
9. Commit → `git commit -m "refactor(fetch): extract shared redirect loop from fetchUltraLight/fetchLight"`

**Scope boundary:** Do NOT modify robots.mjs _safeFetchWithRedirects (different SSRF contract). Do NOT change SSRF validation behavior at any hop.

---

### Task 6: Merge scrapeBalanced/scrapeHeavy into launchBrowser

**Files to modify:**
- `src/lib/browser.mjs` — merge two ~30-line functions into one parameterized function
- `src/lib/engine.mjs` — TIER_FETCH map stays unchanged (backward-compat wrappers)

**Context:** scrapeBalanced and scrapeHeavy differ in 4 config values: waitUntil, timeout, blockPatterns, extra flags. Both must remain callable from engine.mjs TIER_FETCH.

**Interfaces:**
- Consumes: Task 4 (constants)
- Produces: `launchBrowser(tier, url, options)` + backward-compat wrappers

**Interface (written in full):**
```javascript
const BROWSER_TIER_CONFIG = {
  balanced: {
    waitUntil: 'domcontentloaded',
    timeout: 25000,
    blockPatterns: BALANCED_BLOCK_PATTERNS,
    extraFlags: CHROMIUM_BALANCED_EXTRA,
  },
  heavy: {
    waitUntil: 'networkidle',
    timeout: 45000,
    blockPatterns: HEAVY_BLOCK_PATTERNS,
    extraFlags: [],
  },
};

async function launchBrowser(url, { tier, blockWebrtc = true, ...options } = {}) {
  const config = BROWSER_TIER_CONFIG[tier];
  return launchScrape(url, { ...config, blockWebrtc, ...options });
}

// Backward-compat wrappers (engine.mjs TIER_FETCH references these by name)
const scrapeBalanced = (url, opts) => launchBrowser(url, { tier: 'balanced', ...opts });
const scrapeHeavy = (url, opts) => launchBrowser(url, { tier: 'heavy', ...opts });
```

**Note:** `blockWebrtc = true` default is required — both existing wrappers default it to `true`. The merged function must preserve this.

**Steps:**
1. Read browser.mjs scrapeBalanced/scrapeHeavy fully
2. Read engine.mjs TIER_FETCH to confirm references
3. Create BROWSER_TIER_CONFIG and launchBrowser
4. Convert scrapeBalanced/scrapeHeavy to thin wrappers
5. Verify → `rg "scrapeBalanced|scrapeHeavy" src/lib/engine.mjs` → expected: 2 matches (unchanged)
6. Gate → `cd src && npm test` → expected: all pass
7. Commit → `git commit -m "refactor(browser): merge scrapeBalanced/scrapeHeavy into unified launchBrowser"`

**Scope boundary:** Do NOT modify engine.mjs TIER_FETCH entries. Do NOT change circuit breaker integration.

---

## Phase 3: Small Refactors, Packaging, Documentation

### Task 7: Small shrink refactors (mcp, args, patches, config, proxy)

**Files to modify:**
- `src/lib/mcp.mjs` — extract error handler HOF wrapper (~15 lines saved)
- `src/lib/args.mjs` — parameterize printSubcommandHelp (~20 lines saved)
- `src/lib/patches.mjs` — SAFE_VERSIONS array → string constant
- `src/lib/config.mjs` — import TIER_ORDER from engine.mjs, silent deletion → warn
- `src/lib/proxy.mjs` — existsSync+readFileSync → try/catch, delete comma fallback

**Context:** Independent small improvements. None depend on each other.

**Interfaces:**
- Consumes: Nothing
- Produces: 5 cleaner modules

**Steps:**
1. mcp.mjs: Extract `_mcpToolHandler(name, handler)` HOF
2. args.mjs: Replace 3 help-text objects with 1 parameterized template
3. patches.mjs: `SAFE_VERSIONS = ['1.0.19']` → `SAFE_VERSION = '1.0.19'`, `.includes()` → `===`
4. config.mjs: Import TIER_ORDER, replace hardcoded list, silent deletion → console.warn
5. proxy.mjs: Replace existsSync+readFileSync with try/catch, remove comma fallback
6. Gate → `cd src && npm test` → expected: all pass
7. Commit → `git commit -m "refactor: small shrink refactors across mcp, args, patches, config, proxy"`

**Scope boundary:** Do NOT change _mcpError function itself. Do NOT change config validation logic beyond TIER_ORDER import + warn.

---

### Task 8: Fix packaging and SSRF_BLOCKED consistency

**Files to modify:**
- `src/package.json` — remove `"sideEffects": false`
- `src/serve.mjs` — import SSRF_BLOCKED constant, replace 4 string literals

**Context:** sideEffects: false is incorrect (pagehaul.mjs has side effects). serve.mjs uses raw 'SSRF_BLOCKED' strings in 4 places instead of the constant.

**Interfaces:**
- Consumes: Task 1 (errors.mjs now exports SSRF_BLOCKED cleanly)
- Produces: Correct package.json, consistent error code usage

**Steps:**
1. Remove `"sideEffects": false` from package.json
2. Add `import { SSRF_BLOCKED } from './lib/errors.mjs';` to serve.mjs
3. Replace 4x `code: 'SSRF_BLOCKED'` → `code: SSRF_BLOCKED`
4. Verify → `rg "'SSRF_BLOCKED'" src/serve.mjs` → expected: 0
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `git commit -m "fix: remove incorrect sideEffects flag, use SSRF_BLOCKED constant in serve.mjs"`

**Scope boundary:** Do NOT add sideEffects array. Do NOT change other error handling.

---

### Task 9: Update CLAUDE.md with audit results

**Files to modify:**
- `.vault/CLAUDE.md` — update test count, line counts, add constants.mjs

**Context:** After deletions, metrics need updating. New constants.mjs needs documentation.

**Interfaces:**
- Consumes: All previous tasks (need final counts)
- Produces: Updated documentation

**Steps:**
1. Run `cd src && npm test 2>&1 | grep "# pass"` for new test count
2. Run `wc -l src/lib/*.mjs src/*.mjs` for line counts
3. Update .vault/CLAUDE.md: test count, source lines, constants.mjs in architecture
4. Run `node scripts/sync-docs.mjs` to sync root CLAUDE.md
5. Gate → `node scripts/sync-docs.mjs --check` → expected: passes
6. Commit → `git commit -m "docs: update CLAUDE.md with ponytail audit results"`

**Scope boundary:** Do NOT change hard rules or gotchas. Only update metrics and architecture.

---

### Task 10: Final verification

**Files to modify:** None (read-only)

**Steps:**
1. `cd src && npm test` → all pass
2. `cd src && npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs` → no errors
3. `cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore` → formatted
4. `rg "const MAX_HOPS" src/lib/ --include='*.mjs'` → only constants.mjs
5. `rg "clearDnsCache|getCacheKey|createRateLimiter|extractReadable" src/lib/ --include='*.mjs' | grep "export"` → 0
6. `rg "isOperational|toJSON|CODE_TO_STATUS" src/lib/errors.mjs` → 0
7. `rg "sideEffects" src/package.json` → 0
8. `git log --oneline -12` → clean history
9. Commit → `git commit -m "chore: final verification after ponytail audit"` (only if cleanup needed)

---

## Dependency Chain

```
Task 1 ──→ Task 8 (SSRF_BLOCKED in serve.mjs)
Task 4 ──→ Task 5 (redirect loop dedup)
Task 4 ──→ Task 6 (browser tier merge)
All ──→ Task 9 (docs)
All ──→ Task 10 (verification)
```

**Parallelizable:** Tasks 1, 2, 3 | Tasks 4, 7 | Tasks 5, 6 (after 4)
**Critical path:** Task 1 → Task 8 → Task 9 → Task 10
**Estimated:** ~2-3 hours (10 tasks, mostly surgical edits)
