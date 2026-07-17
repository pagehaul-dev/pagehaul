# PLAN: pagehaul OSS Publication Readiness Audit & Remediation (v2 — Post-Council)

> Goal: Bring pagehaul to world-class OSS publication standards by fixing all identified issues | Architecture: Atomic tasks, each one commit-safe | Tasks: 16 | Phases: 5
> Quality Gate: `cd src && npm test` → expected: all 418+ tests pass

## Council Revision Summary

v1 plan had 18 tasks. 4 council voices (Security, Architecture, Quality, Completeness) found:
- **3 tasks removed** (Task 2: entry points already have SPDX; Task 8: redactUrl already strips fragments; Task 14: DRY exceeds indirection value)
- **1 task added** (clearSession path traversal — CRITICAL)
- **5 tasks corrected** (Task 1 count, Task 11 imports, Task 13 scope, Task 15 exports, Task 16 approach)
- **4 doc tasks consolidated** into Tasks 14-15

## Codebase Measurements

| File | Current Lines | Target After |
|------|---------------|--------------|
| src/scrape.mjs | 660 | 660 (no split) |
| src/lib/browser.mjs | 542 | 542 (no split) |
| src/serve.mjs | 524 | 525 (randomUUID import) |
| src/lib/format.mjs | 451 | 451 (unchanged — Task 14 removed) |
| src/lib/mcp.mjs | 374 | 375 (SPDX line 2) |
| src/lib/robots.mjs | 164 | ~175 (cache TTL) |
| src/lib/retry.mjs | 142 | ~152 (map eviction) |
| src/lib/session.mjs | 66 | ~72 (input validation) |
| src/lib/version.mjs | 2 | 2 (unchanged) |
| src/package.json | 71 | ~82 (sideEffects, funding, SECURITY.md in files) |
| 22 test files | 4,649 total | ~4,659 (SPDX on 10 files) |

## Global Constraints

- **No new npm dependencies.** All fixes use existing deps or zero-dep patterns.
- **No file splits.** Files under 800 lines stay whole per ponytail YAGNI.
- **Every task is one atomic commit.** Each verify + gate before commit.
- **SSRF validation is never weakened.** Any security change must not reduce SSRF coverage.
- **Tests must pass before and after every task.** No exceptions.
- **Ponytail:** simplest fix that works. No speculative abstractions.

## Out of Scope

- `.vault/`, `.kilo/`, `.superpowers/`, `.execution/` directories (internal tooling)
- `plan.md`, `CLAUDE-SESSION.md` (internal session artifacts)
- TypeScript migration (not needed for CLI-first tool)
- Windows CI matrix (not a target platform per CLAUDE.md)
- Node version downgrade — `engines: ">=24.17.0"` is intentional for `--experimental-test-coverage` and rebrowser-patches. **Accepted trade-off:** blocks Node 18/20 LTS users but the project targets cutting-edge Node for its test infrastructure. This was already weighed during initial design.

---

## Phase 1: Compliance & Security (CRITICAL)

### Task 1: Add SPDX headers to test files missing them

**Files to modify (10 files only — council verified 12/22 already have headers):**
- `src/tests/cache.test.mjs`
- `src/tests/detect.test.mjs`
- `src/tests/engine.test.mjs`
- `src/tests/format.test.mjs`
- `src/tests/mcp.test.mjs`
- `src/tests/proxy-fallback.test.mjs`
- `src/tests/retry.test.mjs`
- `src/tests/robots-extra.test.mjs`
- `src/tests/scrape.test.mjs`
- `src/tests/serve.test.mjs`

**Context:** CLAUDE.md requires SPDX headers on all source files. Council verified 12/22 test files already have them; only these 10 are missing.

**Interfaces:**
- Consumes: None (additive change only)
- Produces: 10 test files have SPDX header on line 1

**Steps:**
1. For each of the 10 files, add `// SPDX-License-Identifier: MIT` as line 1
2. Verify → `cd src && grep -L "SPDX-License-Identifier" tests/*.mjs` → expected: empty
3. Gate → `cd src && npm test` → expected: all tests pass
4. Commit → `git commit -m "chore(tests): add SPDX headers to 10 test files"`

**Scope boundary:** Do NOT touch the 12 test files that already have SPDX headers.

### Task 2: Fix clearSession path traversal (CRITICAL)

**Files to modify:**
- `src/lib/session.mjs` (currently 66 lines → target ~72 lines)

**Context:** `clearSession(name)` (line 31) does `path.join(SESSIONS_DIR, name)` + `rmSync(dir, { recursive: true, force: true })` WITHOUT validating `name`. `getSessionDir(name)` validates with `/^[a-zA-Z0-9_-]+$/` but `clearSession` skips this check. Passing `name = '../../'` resolves outside SESSIONS_DIR. The function is a public export — any library consumer can trigger it. The only production caller (`scrape.mjs:511`) passes CLI args, but the library API is the concern.

**Interfaces:**
- Consumes: None (internal change)
- Produces: `clearSession` validates input before filesystem operations

**Steps:**
1. Add validation to `clearSession`: `if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error(...)` — same pattern as `getSessionDir`
2. Verify → `cd src && node -e "import('./lib/session.mjs').then(m => { try { m.clearSession('../../'); console.log('FAIL: no throw') } catch(e) { console.log(e.message.includes('Invalid') ? 'OK' : 'FAIL: ' + e.message) } })"` → expected: OK
3. Gate → `cd src && npm test` → expected: all tests pass
4. Commit → `git commit -m "fix(session): add input validation to clearSession"`

**Scope boundary:** Do NOT change `getSessionDir`, `listSessions`, or `hasSession`.

### Task 3: Add `sideEffects: false`, `funding`, and `SECURITY.md` to files array

**Files to modify:**
- `src/package.json` (currently 71 lines → target ~82 lines)

**Context:** `sideEffects: false` enables tree-shaking for bundler consumers. `funding` connects to existing `.github/FUNDING.yml`. `SECURITY.md` is not in `files` array — npm consumers won't find the vulnerability reporting policy.

**Interfaces:**
- Consumes: None
- Produces: Updated package.json with 3 new fields

**Interface (JSON additions):**
```json
{
  "sideEffects": false,
  "funding": {
    "type": "github",
    "url": "https://github.com/sponsors/light-0x01"
  },
  "files": ["lib/", "pagehaul.mjs", "LICENSE", "README.md", "CHANGELOG.md", "SECURITY.md"]
}
```

**Steps:**
1. Add `"sideEffects": false` after `"type": "module"`
2. Add `"funding"` object after `"author"` field
3. Add `"SECURITY.md"` to existing `files` array
4. Verify → `cd src && node -e "const p=require('./package.json'); console.log(p.sideEffects===false?'OK':'FAIL'); console.log(p.funding?'OK':'FAIL'); console.log(p.files.includes('SECURITY.md')?'OK':'FAIL')"` → expected: OK×3
5. Gate → `cd src && npm test` → expected: all tests pass
6. Commit → `git commit -m "fix(pkg): add sideEffects, funding, and SECURITY.md to files"`

**Scope boundary:** Do NOT change dependencies, engines, or any other fields.

---

## Phase 2: Security & Robustness

### Task 4: Add `.npmrc` safe defaults

**Files to create:**
- `src/.npmrc` (new file, 3 lines)

**Context:** npm supply chain hardening. Council verified zero current dependencies have postinstall scripts — `ignore-scripts=true` is safe today. Future deps with postinstall would need `.npmrc` override.

**Interfaces:**
- Consumes: None
- Produces: `.npmrc` with 3 security defaults

**Interface (ini):**
```ini
ignore-scripts=true
save-exact=true
provenance=true
```

**Steps:**
1. Create `src/.npmrc` with the 3 lines above
2. Verify → `cd src && wc -l .npmrc` → expected: 3
3. Gate → `cd src && npm test` → expected: all tests pass
4. Commit → `git commit -m "chore(security): add .npmrc safe defaults"`

**Scope boundary:** Do NOT modify existing config files.

### Task 5: Add TTL to robots.txt cache

**Files to modify:**
- `src/lib/robots.mjs` (currently 164 lines → target ~175 lines)

**Context:** `_robotsCache` stores 200 entries but never expires. If a site changes robots.txt, old "allowed" result persists indefinitely. 1-hour TTL matches `ssrf.mjs` DNS cache pattern.

**Interfaces:**
- Consumes: None (internal change)
- Produces: Cache entries with TTL, expired entries evicted on access

**Steps:**
1. Change `_robotsCache` to store `{ rules, expiresAt }` instead of bare `rules`
2. Set TTL to `3600_000` (1 hour)
3. On cache hit: check `Date.now() > expiresAt` → delete and treat as miss
4. On cache write: store `expiresAt = Date.now() + ROBOTS_CACHE_TTL`
5. Verify → `cd src && node -e "import('./lib/robots.mjs').then(m => console.log(typeof m.fetchRobotsTxt === 'function' ? 'OK' : 'FAIL'))"` → expected: OK
6. Gate → `cd src && npm test` → expected: all tests pass
7. Commit → `git commit -m "fix(robots): add 1-hour TTL to robots.txt cache"`

**Scope boundary:** Do NOT change `isAllowed` or `fetchSitemap` logic.

### Task 6: Add max-size eviction to domain rate limiter map

**Files to modify:**
- `src/lib/retry.mjs` (currently 142 lines → target ~152 lines)

**Context:** `createDomainRateLimiter` stores `Map<domain, timestamps>` that grows unbounded for crawls across thousands of domains. The 2.7GB RAM budget requires a cap. Pattern exists in `serve.mjs` `_ipHits` with `RATE_MAP_MAX`.

**Interfaces:**
- Consumes: None (internal change)
- Produces: Capped domainTimestamps map

**Steps:**
1. Add `const DOMAIN_MAP_MAX = 1000` constant
2. In `createDomainRateLimiter`, after each set: if `domainTimestamps.size > DOMAIN_MAP_MAX` → delete the entry with oldest min-timestamp
3. Verify → `cd src && node -e "import('./lib/retry.mjs').then(m => console.log(typeof m.createDomainRateLimiter === 'function' ? 'OK' : 'FAIL'))"` → expected: OK
4. Gate → `cd src && npm test` → expected: all tests pass
5. Commit → `git commit -m "fix(retry): cap domain rate limiter map at 1000 entries"`

**Scope boundary:** Do NOT change `withRetry` or `rateLimit` logic.

### Task 7: Pin single-maintainer dependencies

**Files to modify:**
- `src/package.json` (currently ~82 lines after Task 3 → spec change only)

**Context:** `impit` and `rebrowser-patches` are maintained by single developers. Pinning exact versions prevents surprise breaks. Council verified both have `^` prefix.

**Interfaces:**
- Consumes: None
- Produces: Exact version pins for 2 deps

**Steps:**
1. Change `"impit": "^0.14.2"` → `"impit": "0.14.2"`
2. Change `"rebrowser-patches": "^1.0.19"` → `"rebrowser-patches": "1.0.19"`
3. Run `cd src && npm install` to update lockfile
4. Verify → `cd src && node -e "const p=require('./package.json'); console.log(!p.dependencies.impit.startsWith('^')?'OK':'FAIL')"` → expected: OK
5. Gate → `cd src && npm test` → expected: all tests pass
6. Commit → `git commit -m "fix(deps): pin impit and rebrowser-patches to exact versions"`

**Scope boundary:** Do NOT pin other dependencies.

### Task 8: Fix serve.mjs temp file naming race

**Files to modify:**
- `src/serve.mjs` (currently 524 lines → target ~525 lines)

**Context:** `handleCrawl` writes tierHint JSON to `/tmp/pagehaul-tierhint-${Date.now()}.json`. Two concurrent requests at the same millisecond would collide. `crypto.randomUUID()` eliminates both the race AND the TOCTOU symlink vector (filenames become unpredictable).

**Interfaces:**
- Consumes: None (internal change)
- Produces: Unique temp file names via randomUUID

**Steps:**
1. Add `import { randomUUID } from 'node:crypto'` at top of serve.mjs
2. Change `${Date.now()}` → `${randomUUID()}` in temp file path
3. Verify → `cd src && node -e "import('./serve.mjs').then(m => console.log(typeof m.startServer === 'function' ? 'OK' : 'FAIL'))"` → expected: OK
4. Gate → `cd src && npm test` → expected: all tests pass
5. Commit → `git commit -m "fix(server): use randomUUID for temp file naming"`

**Scope boundary:** Do NOT change any other server behavior.

---

## Phase 3: Code Quality & Testing

### Task 9: Fix regression tests to call actual functions

**Files to modify:**
- `src/tests/scrape.test.mjs` (currently ~1,166 lines → target ~1,170 lines)

**Context:** Regression tests at lines 1138-1165 test `new URL()` manipulation patterns instead of calling `redactUrl()` directly. The tests would pass even if the function's implementation broke.

**Interfaces:**
- Consumes: `redactUrl` from `../lib/ssrf.mjs`
- Produces: Regression tests that call actual functions

**Steps:**
1. Add `redactUrl` to the dynamic import from `../lib/ssrf.mjs` if not already imported
2. Refactor URL redaction tests (~lines 1138-1153) to call `redactUrl()` directly
3. Refactor path traversal test (~lines 1155-1165) to call the actual guard function
4. Verify → `cd src && node --test tests/scrape.test.mjs` → expected: all tests pass
5. Gate → `cd src && npm test` → expected: all tests pass
6. Commit → `git commit -m "test(scrape): refactor regression tests to call actual functions"`

**Scope boundary:** Do NOT change test assertions, only function call targets.

### Task 10: Add basic HTTP server endpoint tests

**Files to modify:**
- `src/tests/serve.test.mjs` (currently ~389 lines → target ~470 lines)

**Context:** HTTP endpoints (`/scrape`, `/crawl`, `/health`) have zero tests as HTTP endpoints. Council noted `handleRequest` is exported from serve.mjs but NOT currently imported in serve.test.mjs — the plan must include adding this import.

**Interfaces:**
- Consumes: `handleRequest`, `parseQuery` from `../serve.mjs`
- Produces: 5-8 new tests for HTTP endpoint behavior

**Steps:**
1. Add `handleRequest` to the dynamic import destructuring in serve.test.mjs
2. Create `fakeReq(method, url, ip)` helper returning `{ method, url, headers: {}, socket: { remoteAddress: ip } }`
3. Create `fakeRes()` helper with `writeHead(status, headers)`, `setHeader(k, v)`, `write(chunk)`, `end(data)` — plus getters `statusCode`, `headers`, `body`, `jsonBody`. **Note:** `handleRequest` calls `addCors(req, res)` first, which calls `res.setHeader(...)`, so the mock MUST include `setHeader`.
4. Add test for `/health` → 200 with `{ ok: true }` (endpoint returns `{ ok: true }`, NOT version)
5. Add test for `/scrape` with SSRF-blocked URL → 400
6. Add test for `/scrape` with missing URL parameter → 400
7. Add test for invalid tier → 400, and invalid format → 400 (separate tests — different error messages)
8. **Use unique IPs per test** — `_ipHits` is module-level, so rate limiting carries across tests
9. Verify → `cd src && node --test tests/serve.test.mjs` → expected: all tests pass including new ones
10. Gate → `cd src && npm test` → expected: all tests pass
11. Commit → `git commit -m "test(server): add HTTP endpoint tests for /health, /scrape"`

**Scope boundary:** Do NOT test `/crawl` or `/extract` endpoints (require complex mocking).

### Task 11: Extract shared `DEFAULT_USER_AGENT` constant

**Files to modify:**
- `src/lib/ua.mjs` (currently 57 lines → target ~60 lines, add constant)
- `src/lib/browser.mjs` (currently 542 lines → target ~539 lines, remove duplicate)
- `src/lib/fetch.mjs` (currently 207 lines → target ~204 lines, import from ua.mjs)
- `src/tests/browser.test.mjs` (mock update — see step 4)

**Context:** `DEFAULT_USER_AGENT` is identically defined in `browser.mjs:61-62` and `fetch.mjs:15-16`. Both already import from `ua.mjs`. Moving the constant there changes no import graph. Council verified no circular deps possible: `ua.mjs` is a leaf module. **Executor test found:** `browser.test.mjs` mocks `ua.mjs` with only `{ randomUA }` — adding `DEFAULT_USER_AGENT` export breaks this mock and fails 2 browser tests.

**Interfaces:**
- Consumes: `randomUA` already exported from `ua.mjs`
- Produces: `DEFAULT_USER_AGENT` exported from `ua.mjs`, imported by `browser.mjs`, `fetch.mjs`, and test mock updated

**Steps:**
1. Add `export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14; Redmi 4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'` to `ua.mjs`
2. In `browser.mjs`: remove local definition (lines 61-62), add `DEFAULT_USER_AGENT` to existing `import { randomUA } from './ua.mjs'`
3. In `fetch.mjs`: remove local definition (lines 15-16), add `import { randomUA, DEFAULT_USER_AGENT } from './ua.mjs'` (replace existing `randomUA`-only import)
4. In `browser.test.mjs` (~line 14): update the `ua.mjs` mock to include `DEFAULT_USER_AGENT`: change `vi.mock('../lib/ua.mjs', () => ({ randomUA: () => '...' }))` → add `DEFAULT_USER_AGENT: '...'` to the mock return
5. Verify → `cd src && node -e "import('./lib/ua.mjs').then(m => console.log(typeof m.DEFAULT_USER_AGENT === 'string' ? 'OK' : 'FAIL'))"` → expected: OK
6. Gate → `cd src && npm test` → expected: all tests pass
7. Commit → `git commit -m "refactor(ua): extract shared DEFAULT_USER_AGENT to ua.mjs"`

**Scope boundary:** Do NOT change the UA string value. Only move the constant.

### Task 12: Normalize bare Node.js built-in imports to `node:` prefix

**Files to modify (council-verified complete list):**
- `src/lib/cache.mjs` — `'fs'`→`'node:fs'`, `'path'`→`'node:path'`, `'url'`→`'node:url'` (3 imports)
- `src/lib/proxy.mjs` — `'fs'`→`'node:fs'` (1 import)
- `src/lib/crawl.mjs` — `'fs'`→`'node:fs'` (1 import)
- `src/lib/browser.mjs` — `'child_process'`→`'node:child_process'` (1 import)
- `src/lib/browser-pool.mjs` — `'child_process'`→`'node:child_process'` (1 import)
- `src/scrape.mjs` — `'fs'`→`'node:fs'`, `'url'`→`'node:url'` (2 imports)

**Context:** Most files use `node:` prefix. Council found 6 files with bare imports, including 2 `child_process` imports the v1 plan missed.

**Interfaces:**
- Consumes: None (import path change only)
- Produces: Consistent import style across all files

**Steps:**
1. Change all bare Node built-in imports to `node:` prefix in the 6 files listed above
2. Verify → `cd src && grep -rn "from 'fs'\|from 'path'\|from 'url'\|from 'child_process'\|from 'module'" lib/ *.mjs` → expected: 0 matches
3. Gate → `cd src && npm test` → expected: all tests pass
4. Commit → `git commit -m "style: normalize bare imports to use node: prefix"`

**Scope boundary:** Do NOT change imports of external packages. Only Node.js built-in modules.

---

## Phase 4: Documentation Fixes

### Task 13: Fix stale test count in CONTRIBUTING.md and stale docs

**Files to modify:**
- `CONTRIBUTING.md` (line 90: "350 tests" → "418 tests")

**Context:** Docs audit found CONTRIBUTING.md claims 350 tests but actual count is 418 (417 pass, 1 skip).

**Interfaces:**
- Consumes: None (documentation only)
- Produces: Accurate test count in CONTRIBUTING.md

**Steps:**
1. Change "350 tests" → "418 tests" on line 90
2. Verify → `grep -c "418 tests" CONTRIBUTING.md` → expected: 1
3. Gate → `cd src && npm test` → expected: all tests pass
4. Commit → `git commit -m "docs: update stale test count in CONTRIBUTING.md"`

**Scope boundary:** Do NOT change other CONTRIBUTING.md content.

### Task 14: Fix stale ARCHITECTURE.md and FAQ.md

**Files to modify:**
- `ARCHITECTURE.md` — update scrape.mjs line count from "~421 lines" to "~660 lines"; add missing modules (checkpoint.mjs, session.mjs, turnstile.mjs, extract.mjs)
- `FAQ.md` (line 148) — clarify "10 npm dependencies" as "8 runtime + 2 optional"
- `SECURITY.md` — update heap cap claim to note it requires installer or manual NODE_OPTIONS

**Context:** Docs audit found stale line counts, missing module listings, ambiguous dep count, and overconfident heap cap claim.

**Interfaces:**
- Consumes: None (documentation only)
- Produces: Accurate documentation

**Steps:**
1. In ARCHITECTURE.md: update scrape.mjs line count, add checkpoint.mjs/session.mjs/turnstile.mjs/extract.mjs to module table
2. In FAQ.md: change "10 npm dependencies" → "8 runtime + 2 optional dependencies"
3. In SECURITY.md: clarify heap cap is set by installer, not enforced in code
4. Verify → `grep -c "660" ARCHITECTURE.md` → expected: ≥1; `grep -c "optional" FAQ.md` → expected: ≥1
5. Gate → `cd src && npm test` → expected: all tests pass
6. Commit → `git commit -m "docs: fix stale line counts, missing modules, and ambiguous dep count"`

**Scope boundary:** Do NOT change documentation structure or add new sections.

---

## Phase 5: Final Verification

### Task 15: Add API reference section to README

**Files to modify:**
- `README.md` (currently 454 lines → target ~510 lines)

**Context:** The programmatic API has no documentation. Council verified the actual exports from `lib/index.mjs`: `validateUrl`, `redactUrl`, `clearDnsCache`, `autoEscalate`, `getRetryCount`, `fetchAndExtract`, `extractStructured`, `parseExtractSpec`, `crawl`, `fetchSitemap`, `formatOutput`, `scrapeUrl` (12 total, not 9 as v1 plan claimed).

**Interfaces:**
- Consumes: `lib/index.mjs` exports (all 12)
- Produces: API reference section in README

**Steps:**
1. Add `## API Reference` section after `## How It Works`
2. Document all 12 exported functions with: signature, parameters, return value, brief example
3. Focus detail on the 5 most commonly used: `scrapeUrl`, `fetchAndExtract`, `crawl`, `formatOutput`, `extractStructured`
4. Verify → `grep -c "### " README.md` → expected: ≥5 new subsections
5. Gate → `cd src && npm test` → expected: all tests pass
6. Commit → `git commit -m "docs: add API reference section to README"`

**Scope boundary:** Do NOT change existing README sections.

### Task 16: Full test suite + npm audit final verification

**Files to modify:** None (verification only)

**Context:** Final gate before publication. No code changes.

**Steps:**
1. `cd src && npm audit --omit=dev` → expected: 0 vulnerabilities
2. `cd src && npx eslint lib/ serve.mjs scrape.mjs pagehaul.mjs` → expected: no errors
3. `cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore` → expected: all files formatted
4. `cd src && npm test` → expected: all tests pass
5. `cd src && npm pack --dry-run` → expected: correct file list (includes SECURITY.md)
6. `cd src && grep -L "SPDX" tests/*.mjs lib/*.mjs scrape.mjs serve.mjs pagehaul.mjs` → expected: empty (all files have SPDX)
7. Commit → `git commit -m "chore: final pre-publication verification"`

**Scope boundary:** Do NOT modify any code. Verification only.

---

## Dependency Graph

```
Phase 1 (Tasks 1-3): All independent, can run in parallel
  ├── Task 1: SPDX headers in 10 test files
  ├── Task 2: Fix clearSession path traversal (CRITICAL)
  └── Task 3: package.json sideEffects + funding + files

Phase 2 (Tasks 4-8): All independent, depend on Phase 1
  ├── Task 4: .npmrc safe defaults
  ├── Task 5: robots.txt cache TTL
  ├── Task 6: domain rate limiter cap
  ├── Task 7: pin single-maintainer deps
  └── Task 8: serve.mjs temp file UUID

Phase 3 (Tasks 9-12): All independent, depend on Phase 1
  ├── Task 9: Fix regression test targets
  ├── Task 10: Add HTTP endpoint tests
  ├── Task 11: Extract DEFAULT_USER_AGENT
  └── Task 12: Normalize node: imports

Phase 4 (Tasks 13-14): Independent, depend on Phase 1
  ├── Task 13: Fix CONTRIBUTING.md test count
  └── Task 14: Fix ARCHITECTURE.md + FAQ.md + SECURITY.md

Phase 5 (Tasks 15-16): Depend on all prior phases
  ├── Task 15: API reference docs
  └── Task 16: Final verification
```

**Parallelizable:** Tasks 1-3, 4-8, 9-12, 13-14 can each run concurrently within their phase.
**Critical path:** Phase 1 (Task 2) → Phase 2 → Phase 5 (Task 16)
**Estimated time:** ~1.5-2.5 hours total execution

## Verification Command

```bash
cd src && npm test && npm audit --omit=dev && npx eslint lib/ serve.mjs scrape.mjs pagehaul.mjs && npx prettier --check '**/*.mjs' --ignore-path .gitignore
```

Expected: All tests pass, 0 audit vulnerabilities, 0 lint errors, all files formatted.
