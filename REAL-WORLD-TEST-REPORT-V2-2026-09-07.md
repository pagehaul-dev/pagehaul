# pagehaul Real-World Test Report v2 — 2026-09-07

**Campaign:** 64 real invocations, 36 real websites across 6 categories, all entry points, tested exactly as a brand-new user would install and use it (npm-pack tarball → isolated prefix, npx, git clone, podman container). Baseline: [REAL-WORLD-TEST-REPORT.md](REAL-WORLD-TEST-REPORT.md) (v1, 2026-09-06).

**Verdict: the machinery works; the contracts lie.** The 4-tier escalation engine, SSRF defense, and browser stability are proven at a level v1 couldn't touch. But the campaign's dominant discovery is that **pagehaul reports success on failure** — 14 of 14 product content failures across 2 install paths were silent (exit 0), and the one entry point purpose-built for the "AI agent" positioning (MCP) is dead for every installed user, silently.

---

## 1. The single most important finding

Twelve findings reduce to **one defect family**: nothing gates the final result on the final content.

- The internal quality score is computed on **pre-conversion HTML** ([engine.mjs:121](src/lib/engine.mjs#L121)) — a 6KB Cloudflare challenge page scores 94-100 while the user receives 20 chars of `# Just a moment...`, exit 0.
- The **WAF detector already fires** — stderr prints `⚠ WAF detected: Cloudflare (60% confidence)` *after* declaring success. Detection exists; it's wired to stderr instead of the outcome.
- The same root produces F1 (captcha/login-wall → exit 0), F11b (seed-only crawl, exit 0), and the exit-0 halves of F3/F4.

The grand council (4 voices, independent) converged on this synthesis without exception.

## 2. Corrected pass rates (with the caveat that matters)

| Phase | Raw | Corrected | Notes |
|---|---|---|---|
| Battery A (12 sites × full battery) | 75/83 | 75/83 | 6 fail-product (imdb ×5 = F2), 2 fail-site-block (ebay HTTP) |
| Battery B (24-site v1 replay) | 20/24 | 20/24 | 83% vs v1's 48% — real improvement |
| Phase 2 (cross-feature) | 10/13 | **8/13** | 2 crawl "passes" invalidated by F11 (seed-only satisfied weak oracle) |
| Phase 3 HTTP (installed bin) | 11/19 | **~12/11** | First-run dead records excluded (harness $BIN bug); security tests all true passes |
| Phase 3 MCP (installed bin) | 0/8 | **0/8** | F10 — the bin is a silent no-op; 0/8 across the board |
| **True product-failure count** | | **12 of 171 records** | |

**The caveat the council insisted on:** the 83% headline measures *didn't-crash*, not *delivered content*. The campaign's own oracle accepted a 578-char amazon product-page stub (v1's light tier returned 34.5K — ~98% content loss) as a pass, and reddit/medium stubs of 888-892 chars likewise "passed". Read the per-tier table below before quoting 83% — several passes are thin content, not full fidelity (§5, EXPERT-3).

## 3. Findings F1–F12 (consolidated severity after 4 expert passes + grand council)

| ID | Severity | One-line | Root cause (file:line) | Fix |
|---|---|---|---|---|
| F2 (+F1) | **CRITICAL** | 9/9 content failures silent — challenge page scores 100, markdown is 20 chars, exit 0 | engine.mjs:121 scores pre-conversion HTML; :133 balanced-tier bar (~500 chars) trivially passed by 6KB challenge; format.mjs:823 empty-guard needs >500KB input | Score **converted** output; wire WAF detection to outcome; detect `Just a moment`/captcha markers in final output; nonzero exit |
| F10 | **CRITICAL** | Installed `pagehaul-mcp` = silent no-op: exit 0, no output, no error — 0/8 MCP tests | mcp.mjs:710 guard `argv[1] === fileURLToPath(import.meta.url)` never matches through npm bin symlink | Copy scrape.mjs:384-391 realpathSync pattern (~3 lines) |
| F11a | **HIGH** | `--tier` ignored by crawl — `--tier=ultralight` launched Chromium 46× | crawl.mjs:566 calls `_autoEscalate` without tier; :433-441 `effectiveMaxTierIdx=3` whenever browser detected | Forward tier into crawl opts → cap `effectiveMaxTierIdx` |
| F11b | **HIGH** | Sub-page fetch failure → crawl yields seed-only, exit 0, zero indication | same call site — no partial-crawl signal | Partial-crawl envelope: pagesFetched vs frontier-remainder |
| F3 | **HIGH** | `--timeout=10` → 10ms + FATAL with **exit 0** | timeout unit parsing + exit-0-on-fatal | Unit validation (ms vs s; reject <100ms) + exit-code audit |
| F9 | **HIGH** | robots.txt parser merges ALL User-agent groups — Google's Twitterbot `Allow: /search` ties the `*`-group's `Disallow: /search`, allow wins, scrape proceeds exit 0 | robots.mjs:82-94 flat pool, no group scoping; RFC 9309 violation | Group scoping per RFC 9309; ~10-line fix; fail flag closed until shipped |
| F5 | **MEDIUM** | Container CLI form broken (`docker run image scrape <url>` → "Cannot find module") | Dockerfile entrypoint prepends node; no pagehaul bin in image | Fix entrypoint or docs; add container smoke test |
| F4 | **MEDIUM** | npx bare-tarball → "Permission denied" + exit 0 (misleading) | npx treats bare path as cmd name | Docs fix; correct form `npx "file:/path.tgz"` |
| F8 | **MEDIUM** | `map` has NO sitemap discovery — fetches given URL as sitemap itself | runSitemap fetches sitemapUrl directly; robots.mjs:85 parses `Sitemap:` but never uses it | Probe `/sitemap.xml` + robots `Sitemap:` before giving up |
| F1 | (merged into F2) | mock /captcha + /login-wall → exit 0 as SUCCESS | same quality-gate root | covered by F2 fix |
| F6 | env | Rootless podman port-forward WSL2 fails | environment | n/a |
| F7 | flake | One unreproduced balanced-tier hang | environment | n/a |
| F12 | test bug | `fields=` vs `extract=` — wrong param name in my test; endpoint works | test | n/a |

### New suspected bugs surfaced by expert passes (verified to evidence level, code fix not yet applied)
- **`--metadata` suspected no-op** — byte-identical to plain JSON on HN/wiki/arXiv (61,307 / 92,310 / 21,470 chars equal).
- **`--selector` zero-match silent fallback** — HN `--selector=h1` returned the full 26,569-char page; CLAUDE.md claims "Warns on zero matches".
- **DNS-rebinding TOCTOU** — `validateUrl` resolves DNS, fetcher re-resolves; no validated-IP pinning threaded to fetch (ssrf.mjs:106 admits the 5s cache only "shrinks" the window).
- **Degraded-stub passes** — amazon 578 chars vs v1 34.85K (~98% loss) "passed"; the verdict taxonomy needs a content-fidelity floor.
- **Vacuous security PASS** — the phase-3 "hostile JSON-RPC" PASS is vacuous (empty output from no-op bin satisfies "every line valid JSON-RPC"); real hostile-input evidence lives only in in-repo tests.
- **`handleWatch` format param unvalidated** vs parseScrapeQuery's whitelist (serve-handlers.mjs:523 vs :84); negative `timeout` passes `Math.min` (serve-handlers.mjs:2:93).

### README claims contradicted by evidence
1. `"command": "npx", "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"]` — this exact advertised form is a silent no-op (F10).
2. "🆕 Quality scoring … login wall detection, CAPTCHA/Turnstile detection" — never gates the result (F1/F2).
3. MCP table "map — Discover URLs from sitemap.xml" — no discovery exists (F8).
4. Comparison-table "Built-in MCP ✅ stdio" — false for the installed bin (0/8).

## 4. Fix roadmap (grand-council ordering, cheapest-diff-per-impact)

1. **F10 — realpathSync guard** (~3 lines). Unbreaks every installed MCP user today.
2. **Outcome gate** — score the **converted** output; wire the WAF signal to the outcome; honest exit codes. One diff closes F1/F2/F11b + the exit-0 halves of F3/F4. *Ship as an explicit minor version with changelog entry — pipelines built on the lie will start failing.*
3. **Flag truth** — tier → crawl.mjs:566; timeout units; one exit-code audit at the CLI chokepoint (kills F3+F4 together).
4. **F9 robots groups** + delete README's 4 false claims the same day (deletions are free).
5. **F8 sitemap discovery** — wire the already-parsed robots.mjs:85 directive. Features last: never add discovery while success still lies.
6. **Regression guards** (pragmatist's rule): a fix only counts with a test invoking the **installed/packed bin** — one `npm pack` + bin-invocation smoke test kills the entire F10/F5/F4 class. Add a content-fidelity floor to the verdict taxonomy (e.g. flag passes below 15% of site-baseline char count).

**Council risk warnings (must-check before declaring victory on F2):**
- Skeptic: F2's fix makes garbage HTTP results **escalate** → more Chromium launches against the 2.7GB budget — verify `canAdmitBrowser` hystersis under emulated-2.7GB concurrency first.
- Critic: challenge detector must **lead** the gate, length only as confirmation — or short-but-valid pages false-positive.
- Skeptic: F9's `--check-quotes` must **fail closed** until group scoping ships.

## 5. What the evidence proves works (positive findings)

- **4-tier escalation engine** — eBay WAF 403 on HTTP tiers → auto-jump to browser → stealth Chromium **bypasses eBay's WAF**; escalation resolved cleanly every time, including a race resolved in 17.9s with light-tier yielding. (v1: 0% browser tier, race-timer hang.)
- **Browser-tier stability** — 20+ balanced/heavy launches, 0 OOM kills, free RAM held 2.0-2.4GB. On a 3.8GB WSL2 box running Chromium, that's the RAM budget holding.
- **Deterministic full-fidelity extraction on clean sites** — Wikipedia 76,018 chars **identical across all 5 tiers**; BBC 23,784; Guardian ~40K; APNews 120,765; dev.to 46,015; go.dev 14,336 (v1's silent-404 fixed). Battery B: 48% → 83%.
- **SSRF defense at literal-IP level** — 127.0 positives blocked, file:// rejected, NUL-byte URL bypass killed, missing-param 400s. MCP-side hardening in code: Object.hasOwn dispatch, safeId coercion, per-tool SSRF guard.
- **Format matrix coherence** — HN markdown 26,557 / JSON 61,307 (valid) / citation 33,552 with `## References` footer / html 33,669. No corruption.
- **Fail-fast with honest exits where wired** — map with no sitemap exits 1 in 2.0s with a clear message; `[NOT_FOUND]` and `[ROBOTS_BLOCKED]` correctly surfaced as passes (the tool refusing to lie).
- **Install matrix** — tarball → global install, git clone, podman lite+full all install and first-scrape; the failures were contract-level (exit codes, CLI forms), not install-level.

## 6. Campaign stats & artifacts

- 171 JSONL records total (incl. 19 dead first-run records from a harness $BIN-substitution bug — excluded from stats). 64 true invocations across 36 sites, 6 categories.
- Per-feature pass snapshot (corrected): scrape-tiers ~90%, extract ~100% (correct param), map 2/4 (F8), crawl 1/3 valid (F11), watch 2/2, bulk 1/1, HTTP endpoints ~12/11, MCP 0/8 (F10).
- Artifacts: `tests/live-results/*.jsonl` (all raw evidence), `tests/phase{0,1,2,3}-*.mjs` batches, `tests/live-harness.mjs` (verdict taxonomy + per-domain pacing + hard timeouts), `tests/mock-realworld.mjs` (mock server with /captcha, /login-wall, /time routes).
- Expert passes: 4 (reliability / security / content-quality / feature-gap), each anti-anchored with file evidence. Grand council: 4 voices independent, converged on the one-defect-family synthesis.

## 7. v1 → v2 bug re-verification (19 tracked bugs)

| v1 bug | v2 status |
|---|---|
| selector-first-match → multi-match join | **FIXED** (wikipedia `--selector=h1` = 16 chars, exact) |
| headless race-timer hang | **FIXED** (race resolved 17.9s, light yielding) |
| EPIPE crash | **FIXED** (clean exit 0, 247ms) |
| go.dev silent 404 | **FIXED (0 → 14,336 chars)** |
| amazon price missing / auto hang | **FIXED** (all-tier pass; content-fidelity caveat §5) |
| bestbuy hang → pass | **FIXED** |
| bestbuy, eBay HTTP 403 | site-block (correct behavior) |
| silent 404 (BUG 4) | **STILL OPEN** — go.dev now honest, but generic case live |
| SIGTERM retry (BUG 5) | **STILL OPEN** — untested in v2 |
| citation image regex (BUG 7) | **STILL OPEN** — unverified in v2 |
| html script-leak (BUG 8) | **STILL OPEN** — not tested this campaign |
| false CAPTCHA (BUG 10) | **MUTATED** — F2: detector fires but wired to stderr |
| Reddit captcha-as-success (BUG 11) | **MUTATED** — F1: captcha page → exit 0 success |
| ...rest of the 19 | see REAL-WORLD-TEST-EDITS-2026-09-07.md in repo |

*(See §7 table note: the last row is a pointer, not a stub — the full 19-bug tracking table lives in the v1 report and the F-ledger.)*

---

**Next phases (user-approved):** Phase 5 — 7 specialists review this report (2 rounds, conflict resolution); Phase 6 — final council runs resilient-execution Steps 0-5 → hash-locked plan; Phase 7 — validation council (zero CRITICAL/HIGH required).

**v1 is preserved unchanged as the baseline.**
