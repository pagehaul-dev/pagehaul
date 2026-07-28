# PLAN: pagehaul OSS Cross-Check Remediation (Revised)

> Goal: Fix all verified audit findings across documentation drift, security gaps, architecture issues, testing gaps, and OSS compliance to bring pagehaul to world-class OSS standards. | Architecture: 5 sequential phases, parallelizable tasks within phases | Tasks: 17 | Phases: Docs → Security → Architecture → Testing → OSS Polish
> Revised after council review: 2 CRITICAL + 5 HIGH findings resolved (Task 11 deleted as false positive, Task 10 downgraded to test, Task 8 expanded, Task 9 dependency fixed)

## Codebase Measurements

| File | Current Lines | Target After |
|------|---------------|--------------|
| README.md | 619 | ~619 (inline edits) |
| CHANGELOG.md | 316 | ~313 (3 line edits) |
| SECURITY.md | 202 | ~206 (+4 lines) |
| CONTRIBUTING.md | 297 | ~297 (1 line edit) |
| AGENTS.md | 251 | ~249 (2 line edits) |
| docs/TROUBLESHOOTING.md | 192 | ~177 (-15 lines) |
| docs/ARCHITECTURE.md | 205 | ~205 (inline edit) |
| src/serve.mjs | 707 | ~718 (+11 lines) |
| src/lib/format.mjs | 560 | ~560 (no change — existing defenses sufficient) |
| src/lib/mcp.mjs | 508 | ~520 (+12 lines) |
| src/package.json | 99 | ~103 (+4 lines) |

## Global Constraints

- **SSRF**: All URL validation through `src/lib/ssrf.mjs`. Never bypass.
- **XSS**: HTML output MUST use DOMPurify. `cleanHtml()` is defense-in-depth only.
- **No new npm dependencies** without justification (CLAUDE.md Hard Rule).
- **YAGNI threshold**: Do not split files under 400 lines. `format.mjs` (560) and `browser.mjs` (604) stay whole.
- **Every task = one atomic commit**. `git revert HEAD` for rollback.
- **Gate command** for every task: `cd src && npm test` → expected: all pass.
- **SPDX headers**: Every new source file must include `// SPDX-License-Identifier: MIT`.
- **Vault is source-of-truth**: After all tasks, run `node scripts/sync-docs.mjs` to sync vault → root shadows.
- **Existing code is ground truth**: Council-verified that `/map` already has auth (line 608), `_stripControlChars` + `_escapeYamlValue` already sanitize metadata, and `_isNonLoopback` exists for HSTS gating.

## Out of Scope

- `src/lib/browser.mjs` decomposition (604 lines, cohesive — below 800-line cap)
- `src/lib/format.mjs` decomposition (560 lines, cohesive — below 800-line cap)
- New test framework (project uses Node built-in `node:test`)
- New npm dependencies (Hard Rule in CLAUDE.md)
- Performance optimization (no findings)
- Competitive positioning README rewrite (P2, out of this plan's scope)

---

## Phase 1: Documentation Drift Fixes (7 tasks — all parallelizable)

### Task 1: Fix dependency count drift in README.md

**Files to create:** N/A

**Files to modify:**
- `README.md` (currently 619 lines → 619 lines)

**Files to delete:** N/A

**Context:** README.md lines 11, 69, and 75 all claim "8 runtime dependencies" or "8 npm packages". The actual count is 7 (verified via `cat src/package.json | grep -A 20 '"dependencies"'`). This was never updated when the 8→7 dep reduction happened.

**Interfaces:**
- Consumes: N/A (standalone doc fix)
- Produces: Correct README that matches actual package.json

**Interface:** N/A — string replacements only

**Steps:**
1. Edit `README.md` line 11: replace `"8 runtime dependencies"` with `"7 runtime dependencies"`
2. Edit `README.md` line 69: replace `"8 npm packages"` with `"7 npm packages"`
3. Edit `README.md` line 75: replace `"8 runtime dependencies"` with `"7 runtime dependencies"`
4. Verify → `grep -c "8 runtime\|8 npm" README.md` → expected: `0`
5. Verify → `grep -c "7 runtime\|7 npm" README.md` → expected: `3`
6. Gate → `cd src && npm test` → expected: all pass
7. Commit → `git commit -m "docs: fix dependency count drift (8→7) in README.md"`

**Scope boundary:** Do NOT touch src/package.json, CHANGELOG.md, or any other file.

---

### Task 2: Fix dependency count drift in CHANGELOG.md

**Files to create:** N/A

**Files to modify:**
- `CHANGELOG.md` (currently 316 lines → 316 lines)

**Files to delete:** N/A

**Context:** CHANGELOG.md line 99 says "Runtime deps reduced from 10 to 8". Line 105 says "Updated to match actual 8 runtime deps". Line 106 says "Fixed dep count — README now correctly says 8". All three should say 7.

**Interfaces:**
- Consumes: N/A
- Produces: Accurate changelog

**Interface:** N/A — string replacements only

**Steps:**
1. Edit `CHANGELOG.md` line 99: replace `"from 10 to 8"` with `"from 10 to 7"`
2. Edit `CHANGELOG.md` line 105: replace `"actual 8 runtime deps"` with `"actual 7 runtime deps"`
3. Edit `CHANGELOG.md` line 106: replace `"correctly says 8"` with `"correctly says 7"`
4. Verify → `grep -c 'from 10 to 8\|actual 8\|correctly says 8' CHANGELOG.md` → expected: `0`
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `git commit -m "docs: fix dependency count drift (8→7) in CHANGELOG.md"`

**Scope boundary:** Do NOT touch README.md or any other file.

---

### Task 3: Fix E2E count drift in AGENTS.md

**Files to create:** N/A

**Files to modify:**
- `AGENTS.md` (currently 251 lines → 251 lines)

**Files to delete:** N/A

**Context:** AGENTS.md lines 87 and 114 both say "+16 E2E". Actual E2E count in `tests/e2e/` is 6 tests across 3 files (docker.test.mjs: 3, user-scenarios.test.mjs: 2, full-lifecycle.test.mjs: 1). The vault CLAUDE.md correctly says "+6 E2E".

**Interfaces:**
- Consumes: N/A
- Produces: Accurate test count in community-facing docs

**Interface:** N/A — string replacements only

**Steps:**
1. Edit `AGENTS.md` line 87: replace `"+16 E2E"` with `"+6 E2E"`
2. Edit `AGENTS.md` line 114: replace `"+16 E2E"` with `"+6 E2E"`
3. Verify → `grep -c "+16 E2E" AGENTS.md` → expected: `0`
4. Verify → `grep -c "+6 E2E" AGENTS.md` → expected: `2`
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `git commit -m "docs: fix E2E count drift (+16→+6) in AGENTS.md"`

**Scope boundary:** Do NOT touch CLAUDE.md or vault files. Do NOT add or remove test cases.

---

### Task 4: Add pagehaul.mjs to lint command in CONTRIBUTING.md

**Files to create:** N/A

**Files to modify:**
- `CONTRIBUTING.md` (currently 297 lines → 297 lines)

**Files to delete:** N/A

**Context:** CONTRIBUTING.md line 96 shows `npx eslint src/lib/ src/serve.mjs src/scrape.mjs` — missing `src/pagehaul.mjs`. The vault CLAUDE.md correctly includes it.

**Interfaces:**
- Consumes: N/A
- Produces: Correct lint command in contributor docs

**Interface:** N/A — string replacement only

**Steps:**
1. Edit `CONTRIBUTING.md` line 96: replace `src/scrape.mjs` with `src/scrape.mjs src/pagehaul.mjs`
2. Verify → `grep "pagehaul.mjs" CONTRIBUTING.md | wc -l` → expected: ≥ 1
3. Gate → `cd src && npm test` → expected: all pass
4. Commit → `git commit -m "docs: add pagehaul.mjs to lint command in CONTRIBUTING.md"`

**Scope boundary:** Do NOT modify any `.mjs` source files.

---

### Task 5: Remove stale got-scraping section from TROUBLESHOOTING.md

**Files to create:** N/A

**Files to modify:**
- `docs/TROUBLESHOOTING.md` (currently 192 lines → ~177 lines)

**Files to delete:** N/A

**Context:** TROUBLESHOOTING.md lines 45–56 contain a "Cannot find module 'got-scraping'" troubleshooting section. `got-scraping` was removed as a dependency in v1.6.0.

**Interfaces:**
- Consumes: N/A
- Produces: Accurate troubleshooting docs without stale entries

**Interface:** N/A — deletion only

**Steps:**
1. Read `docs/TROUBLESHOOTING.md` lines 43–58 to verify exact block boundaries (line 56 has closing ```)
2. Remove lines 45–56 (the `### "Cannot find module 'got-scraping'"` section including closing code fence)
3. Verify → `grep -c "got-scraping" docs/TROUBLESHOOTING.md` → expected: `0`
4. Verify → `wc -l docs/TROUBLESHOOTING.md` → expected: ≤ 180
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `git commit -m "docs: remove stale got-scraping troubleshooting section (removed in v1.6.0)"`

**Scope boundary:** Do NOT touch any other section of TROUBLESHOOTING.md.

---

### Task 6: Update stale test file reference in ARCHITECTURE.md

**Files to create:** N/A

**Files to modify:**
- `docs/ARCHITECTURE.md` (currently 205 lines → ~208 lines)

**Files to delete:** N/A

**Context:** ARCHITECTURE.md line 81 references `scrape.test.mjs` as the test file. This was split into 6 per-module files in v1.6.0. Note: the broader test file listing in ARCHITECTURE.md (lines 80-89) is itself stale compared to the full ~25+ test files. This task ONLY replaces the stale `scrape.test.mjs` reference — a full test listing rewrite is a separate P2 item.

**Interfaces:**
- Consumes: N/A
- Produces: Accurate test file mapping in architecture docs

**Interface:** N/A — string replacement only

**Steps:**
1. Read `docs/ARCHITECTURE.md` lines 79–85 to see the full test file listing context
2. Replace the stale `scrape.test.mjs` line with the 6 current per-module test files: `ssrf.test.mjs`, `quality.test.mjs`, `format.test.mjs`, `ua-proxy.test.mjs`, `args-config.test.mjs`, `cache-robots.test.mjs`
3. Verify → `grep -c "scrape.test.mjs" docs/ARCHITECTURE.md` → expected: `0`
4. Verify → `grep -c "ssrf.test.mjs" docs/ARCHITECTURE.md` → expected: ≥ 1
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `git commit -m "docs: update stale test file reference in ARCHITECTURE.md"`

**Scope boundary:** Do NOT restructure the full test listing in ARCHITECTURE.md — only replace the stale `scrape.test.mjs` reference. Full test listing rewrite is P2.

---

### Task 7: Final vault sync after documentation drift fixes

**Files to create:** N/A

**Files to modify:**
- `.vault/CLAUDE.md` (via sync script — only if drift detected)
- `CLAUDE.md` (via sync script — only if drift detected)

**Files to delete:** N/A

**Context:** After Tasks 1–6, vault and root docs must be in sync. The sync script propagates vault → root shadows.

**Interfaces:**
- Consumes: Tasks 1–6 (all doc fixes complete)
- Produces: Vault ↔ root doc parity confirmed

**Interface:** N/A — verification only

**Steps:**
1. Run `node scripts/sync-docs.mjs` from project root
2. Run `git diff --stat` to check what changed
3. Verify → `git status --short .vault/ CLAUDE.md AGENTS.md` → expected: no unexpected changes
4. Gate → `cd src && npm test` → expected: all pass
5. Commit → `git commit -m "docs: sync vault shadows after documentation drift fixes"` (only if sync produced changes)

**Scope boundary:** Do NOT edit vault files directly — they are synced from root via script.

---

## Phase 2: Security Hardening (2 tasks — Task 8 first, Task 9 after Task 8)

### Task 8: Add HSTS header on non-loopback HTTP responses + update SECURITY.md

**Files to create:** N/A

**Files to modify:**
- `src/serve.mjs` (currently 707 lines → ~718 lines)
- `SECURITY.md` (currently 202 lines → ~206 lines)

**Files to delete:** N/A

**Context:** SECURITY.md and CHANGELOG.md both claim HSTS on non-localhost responses, but grep confirms NO `Strict-Transport-Security` header exists in serve.mjs. This is a doc-code drift AND a security gap. The fix uses the existing `_isNonLoopback` helper (line 38-40) — no new function needed. SECURITY.md also needs updating: (1) add HSTS under Server Hardening, (2) update item 8 to include `/map` alongside `/scrape`, `/crawl`, `/extract` (it already has auth but SECURITY.md doesn't list it).

**Interfaces:**
- Consumes: N/A
- Produces: HSTS header on non-loopback responses; accurate SECURITY.md

**Interface:**
```javascript
// In serve.mjs handleRequest(), AFTER the /health early return (line 605) and BEFORE endpoint dispatch:
// Use existing _isNonLoopback helper — do NOT create a new helper
if (_isNonLoopback(req.socket?.remoteAddress)) {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
```

**Steps:**
1. Read `src/serve.mjs` lines 600–620 to confirm exact insertion point (AFTER line 605 `/health` return, BEFORE line 612 `/metrics`)
2. Insert HSTS header using existing `_isNonLoopback(req.socket?.remoteAddress)` check
3. Add HSTS bullet to `SECURITY.md` under "Server Hardening" section: `**HSTS header**: Non-loopback responses include Strict-Transport-Security: max-age=31536000; includeSubDomains`
4. Update `SECURITY.md` item 8: add `/map` to the endpoint list (currently only names `/scrape`, `/crawl`, `/extract`)
5. Verify → `grep -c "Strict-Transport-Security" src/serve.mjs` → expected: ≥ 1
6. Verify → `grep -c "includeSubDomains" src/serve.mjs` → expected: 1
7. Verify → `grep "_isNonLoopback" src/serve.mjs | grep -c "HSTS\|Strict"` → expected: ≥ 1
8. Verify → `grep "HSTS\|Strict-Transport" SECURITY.md | wc -l` → expected: ≥ 1
9. Verify → `grep "/map" SECURITY.md | grep -c "Authorization\|auth\|Bearer"` → expected: ≥ 1
10. Gate → `cd src && npm test` → expected: all pass
11. Commit → `git commit -m "security: add HSTS header on non-loopback HTTP responses + update SECURITY.md"`

**Scope boundary:** Do NOT create new helper functions — use existing `_isNonLoopback`. Do NOT add HSTS to /health (the early return at line 605 prevents this).

---

### Task 9: Remove false HSTS claim from CHANGELOG.md

**Files to create:** N/A

**Files to modify:**
- `CHANGELOG.md` (currently 316 lines → 316 lines)

**Files to delete:** N/A

**Context:** CHANGELOG.md line 89 claims "HSTS header on non-loopback HTTP responses" as a "Changed" item in a past release. This was never implemented — Task 8 adds it now. The stale claim must be removed to avoid false changelog history.

**Interfaces:**
- Consumes: Task 8 (HSTS implementation complete)
- Produces: Accurate changelog

**Interface:** N/A — string edit

**Steps:**
1. Edit CHANGELOG.md line 89: remove the stale "HSTS header on non-loopback HTTP responses" line from the "Changed" section (it was never implemented in that release)
2. Verify → `grep -n "HSTS" CHANGELOG.md` → expected: no matches (or only in [Unreleased] if added there)
3. Gate → `cd src && npm test` → expected: all pass
4. Commit → `git commit -m "docs: remove false HSTS claim from CHANGELOG.md"`

**Scope boundary:** Do NOT modify serve.mjs (Task 8 handles that).

---

## Phase 3: Architecture Fixes (2 tasks — parallelizable)

### Task 10: Add config cascade to MCP server entry point

**Files to create:** N/A

**Files to modify:**
- `src/lib/mcp.mjs` (currently 508 lines → ~520 lines)

**Files to delete:** N/A

**Context:** `scrape.mjs` calls `loadConfig()` which reads `scrape.config.json` → `~/.scrape/config.json` → defaults. `mcp.mjs` never calls `loadConfig()` — all MCP tool invocations use hardcoded defaults. This breaks the config cascade contract documented in CLAUDE.md.

**Interfaces:**
- Consumes: `loadConfig` from `src/lib/config.mjs` (existing, not created by this plan)
- Produces: MCP server that respects user config files

**Interface:**
```javascript
// In mcp.mjs, at module level (NOT dynamically imported — config.mjs is lightweight):
import { loadConfig } from './config.mjs';

// At module level, after imports:
const config = loadConfig();

// In tool handlers, use config values as defaults:
// e.g., tier: args.tier || config.tier || 'auto'
```

**Steps:**
1. Read `src/lib/mcp.mjs` lines 1–30 to locate import block
2. Add `import { loadConfig } from './config.mjs';` after existing imports (module-level, static — consistent with `doctor.mjs` pattern)
3. Call `const config = loadConfig();` at module level
4. Wire `config.tier`, `config.format`, `config.maxDepth` as defaults in tool parameter resolution
5. Verify → `grep -c "loadConfig" src/lib/mcp.mjs` → expected: ≥ 2 (import + call)
6. Gate → `cd src && npm test` → expected: all pass
7. Commit → `git commit -m "feat(mcp): add config cascade support to MCP server"`

**Scope boundary:** Do NOT modify config.mjs. Do NOT add new CLI flags. Module-level static import only (not dynamic import).

---

### Task 11: Export normalizeCrawlParams from programmatic API index

**Files to create:** N/A

**Files to modify:**
- `src/lib/index.mjs` (currently 24 lines → 25 lines)

**Files to delete:** N/A

**Context:** CLAUDE.md Gotchas says "normalizeCrawlParams in crawl.mjs" is a shared helper, but it's not exported from `src/lib/index.mjs` (the programmatic API surface). Library consumers can't access this helper.

**Interfaces:**
- Consumes: `normalizeCrawlParams` from `src/lib/crawl.mjs` (existing)
- Produces: Public API export for library consumers

**Interface:**
```javascript
// Add to src/lib/index.mjs exports:
export { normalizeCrawlParams } from './crawl.mjs';
```

**Steps:**
1. Read `src/lib/index.mjs` (24 lines) to see existing exports
2. Add `export { normalizeCrawlParams } from './crawl.mjs';` in appropriate location
3. Verify → `cd /home/light/projects/pagehaul && node -e "import('./src/lib/index.mjs').then(m => console.log(typeof m.normalizeCrawlParams))"` → expected: `function`
4. Gate → `cd src && npm test` → expected: all pass
5. Commit → `git commit -m "feat(api): export normalizeCrawlParams from programmatic API"`

**Scope boundary:** Do NOT reorganize index.mjs exports. Do NOT add other missing exports (P2 item). Run from project root (CWD-sensitive).

---

## Phase 4: Testing & CI Fixes (3 tasks — all parallelizable)

### Task 12: Verify test:ci coverage against npm test

**Files to create:** N/A

**Files to modify:**
- `src/package.json` (potentially — only if a gap is found)

**Files to delete:** N/A

**Context:** The original audit claimed test:ci "silently excludes 12 adversarial/regression tests". However, `test:ci` uses `find` (recursive by default) which traverses all subdirectories. The "12 excluded" claim needs verification — the actual discrepancy may be the expected E2E exclusion, not a bug. Steps 1-3 count and compare before deciding whether a fix is needed.

**Interfaces:**
- Consumes: N/A
- Produces: Verified test:ci coverage or corrected script

**Interface:** N/A — verification-first approach

**Steps:**
1. Run `cd src && find tests -name '*.test.mjs' | wc -l` — total test files
2. Run `cd src && find tests -name '*.test.mjs' -not -path '*/e2e/*' -not -name 'e2e-smoke.test.mjs' | wc -l` — test:ci scope
3. Run `cd src && find tests/adversarial -name '*.test.mjs' 2>/dev/null | wc -l` — adversarial file count
4. Run `cd src && find tests/regression -name '*.test.mjs' 2>/dev/null | wc -l` — regression file count
5. Compare: if test:ci scope == (total - E2E files), the script is correct → document and skip fix
6. If gap exists beyond E2E exclusion: fix the `test:ci` glob
7. Gate → `cd src && npm test` → expected: all pass
8. Commit (only if fix applied) → `git commit -m "fix(test): correct test:ci glob to include all non-E2E tests"`

**Scope boundary:** Do NOT modify test files themselves. Do NOT change `npm test` script. Verify before fixing.

---

### Task 13: Document engines constraint rationale

**Files to create:** N/A

**Files to modify:**
- `CONTRIBUTING.md` (currently 297 lines → ~300 lines)

**Files to delete:** N/A

**Context:** `src/package.json` says `"node": ">=24.17.0"` which is aggressive (non-LTS). The requirement is correct — pagehaul uses `mock.module()` (Node 22+) and security patches specific to Node 24. Contributors need to understand why.

**Interfaces:**
- Consumes: N/A
- Produces: Documented rationale for engines constraint

**Interface:** N/A — documentation only

**Steps:**
1. Add a brief note in CONTRIBUTING.md Prerequisites section explaining Node >= 24.17.0 is required for `mock.module()` test support and security patches
2. Verify → `grep "24.17" CONTRIBUTING.md` → expected: ≥ 1 match with rationale
3. Gate → `cd src && npm test` → expected: all pass
4. Commit → `git commit -m "docs: document engines constraint rationale"`

**Scope boundary:** Do NOT change the engines.node version.

---

### Task 14: Add sideEffects: false to package.json

**Files to create:** N/A

**Files to modify:**
- `src/package.json` (currently 99 lines → ~100 lines)

**Files to delete:** N/A

**Context:** `src/package.json` lacks `"sideEffects": false`. This enables tree-shaking in bundlers. Pagehaul's library exports in `src/lib/index.mjs` are all pure.

**Interfaces:**
- Consumes: N/A
- Produces: Bundler-friendly package.json

**Interface:** `"sideEffects": false` field in package.json

**Steps:**
1. Add `"sideEffects": false` to `src/package.json` after `"type": "module"`
2. Verify → `grep "sideEffects" src/package.json` → expected: 1 match
3. Gate → `cd src && npm test` → expected: all pass
4. Commit → `git commit -m "chore: add sideEffects: false to package.json for tree-shaking"`

**Scope boundary:** Do NOT modify any source files.

---

## Phase 5: OSS Polish & Final Verification (3 tasks — sequential)

### Task 15: Add keywords to package.json for npm discoverability

**Files to create:** N/A

**Files to modify:**
- `src/package.json` (currently ~100 lines → ~101 lines)

**Files to delete:** N/A

**Context:** Current keywords missing high-value terms: `"mcp"`, `"scrape"`, `"ai-agent"`, `"node"`.

**Interfaces:**
- Consumes: N/A
- Produces: Better npm discoverability

**Interface:**
```json
"keywords": [
  "web-scraper", "crawler", "scrape", "llm", "mcp",
  "ai-agent", "markdown", "cli", "termux", "android",
  "lightweight", "playwright", "puppeteer", "node"
]
```

**Steps:**
1. Add `"mcp"`, `"scrape"`, `"ai-agent"`, `"node"` to keywords array
2. Verify → `grep -c '"mcp"\|"scrape"\|"ai-agent"\|"node"' src/package.json` → expected: 4
3. Gate → `cd src && npm test` → expected: all pass
4. Commit → `git commit -m "chore: add mcp, scrape, ai-agent, node to package.json keywords"`

**Scope boundary:** Do NOT add more than 4 keywords. Do NOT remove existing keywords.

---

### Task 16: Verify JSON-LD metadata defense-in-depth (test existing sanitization)

**Files to create:** N/A

**Files to modify:**
- `src/tests/format.test.mjs` (add verification test case)

**Files to delete:** N/A

**Context:** The original audit flagged JSON-LD metadata as unsanitized. Council review confirmed that `_stripControlChars` (line 357-362) is applied to ALL format outputs at line 549, and `_escapeYamlValue` (line 344-350) strips the same control char range. No new code is needed — but a test proving the existing defenses cover JSON-LD paths adds confidence and documents the security property.

**Interfaces:**
- Consumes: N/A
- Produces: Test proving JSON-LD metadata is sanitized through existing pipeline

**Interface:** Test case in format.test.mjs:
```javascript
it('sanitizes control characters in JSON-LD metadata', () => {
  // Arrange: HTML with JSON-LD containing control chars
  // Act: formatOutput(..., 'json')
  // Assert: control chars stripped from metadata values
});
```

**Steps:**
1. Read `src/tests/format.test.mjs` to find appropriate location for metadata tests
2. Add test case that exercises JSON-LD extraction with control characters in name/description
3. Verify → `grep -c "JSON-LD\|json-ld\|jsonLd" src/tests/format.test.mjs` → expected: ≥ 1
4. Gate → `cd src && npm test` → expected: all pass
5. Commit → `git commit -m "test: verify JSON-LD metadata sanitization through existing defense layers"`

**Scope boundary:** Do NOT add `_sanitizeMetadataValue` to format.mjs — existing defenses are sufficient. Test only.

---

### Task 17: Final vault sync, full verification, and CHANGELOG link check

**Files to create:** N/A

**Files to modify:**
- `.vault/CLAUDE.md` (via sync script — only if drift detected)
- `CLAUDE.md` (via sync script — only if drift detected)

**Files to delete:** N/A

**Context:** After all 16 tasks, run the full verification battery: vault sync, test suite, lint, format, and CHANGELOG link validation.

**Interfaces:**
- Consumes: Tasks 1–16 (all fixes complete)
- Produces: Confirmed vault ↔ root parity, full test suite green, all audit findings resolved

**Interface:** N/A — verification + sync

**Steps:**
1. Run `node scripts/sync-docs.mjs` from project root
2. Run `git diff --stat` to check what changed
3. Run `cd src && npm test` — full suite must pass
4. Run `cd src && npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs` — lint clean
5. Run `cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore` — format clean
6. Verify CHANGELOG links: `grep -oP '\[.*?\]\((.*?)\)' CHANGELOG.md | head -20` — confirm targets exist
7. Verify all grep-based checks from Tasks 1–16 still pass
8. If sync produced changes → `git commit -m "docs: final vault sync after OSS cross-check remediation"`
9. Final summary: list all commits, total files changed, test count

**Scope boundary:** Do NOT manually edit vault files — sync script only.

---

## Dependency Chain Validation

1. **Acyclic:** ✅ No task Consumes what a later task Produces
2. **Complete:** ✅ Every Consumes has a matching Produces (loadConfig in config.mjs, normalizeCrawlParams in crawl.mjs)
3. **Parallelizable:**
   - Phase 1: Tasks 1–6 fully parallelizable
   - Phase 2: Task 8 first, Task 9 after Task 8 (sequential)
   - Phase 3: Tasks 10+11 fully parallelizable
   - Phase 4: Tasks 12+13+14 fully parallelizable
   - Phase 5: Tasks 15, 16 sequential; Task 17 after all
4. **Critical path:** Task 8 → Task 9 → Task 17 (longest chain: 3 tasks)

## Summary

| Phase | Tasks | Parallelizable | Estimated Time |
|-------|-------|---------------|----------------|
| Phase 1: Docs | 7 | Yes (all 7) | 15 min |
| Phase 2: Security | 2 | No (sequential) | 20 min |
| Phase 3: Architecture | 2 | Yes (both) | 20 min |
| Phase 4: Testing | 3 | Yes (all 3) | 15 min |
| Phase 5: Polish | 3 | Sequential | 15 min |
| **Total** | **17** | — | **~85 min** |

## Council Review Log

| Voice | CRITICAL | HIGH | MEDIUM | LOW | Resolution |
|-------|----------|------|--------|-----|------------|
| Security | 1 (Task 11 false premise) | 0 | 1 (Task 10 redundant) | 2 (Task 8 helper + line ref) | Task 11 deleted, Task 10 downgraded, Task 8 uses _isNonLoopback |
| Architecture | 0 | 0 | 0 | 2 (Task 13 lines, Task 12 ambiguity) | Fixed metadata and import location |
| Quality | 1 (Task 11 false premise) | 2 (Task 8 health, Task 9 parallelism) | 5 (grep, scope, claim, fragility) | 3 (line range, metadata scope, CWD) | All fixed in revision |
| Completeness | 1 (SECURITY.md gap) | 1 (Task 11 false positive) | 2 (Task 14 unverified claim) | 2 (CHANGELOG links, /map in SECURITY.md) | Task 8 expanded, Task 12 verify-first, Task 17 adds link check |
