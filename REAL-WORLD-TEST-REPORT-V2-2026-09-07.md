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

---

## Appendix A — Phase 5: 7-specialist review + final adjudication (2026-09-08)

Seven anti-anchored specialists reviewed this report (each received only the report). Round 1: security researcher, reliability architect, OSS maintenance. Round 2: AI-agent consumer, DX, competitive researcher, product prioritization. Two ordering conflicts arose; both were adjudicated directly by the product-prioritization specialist (positions preserved verbatim in the session ledger).

### Specialist verdicts

| # | Specialist | Key verdict |
|---|---|---|
| SP-1 | Security researcher | DNS-rebinding TOCTOU = **ADVISORY-WORTHY + RELEASE-BLOCKER** — the only true vulnerability in the campaign (now **F13**). Attack chain: crawl link-harvest URL passes validation on public IP → fetcher re-resolves → 127.0.0.1/169.254.254 content returned as exit-0 "content" (F2 launders it) = SSRF exfil + prompt-injection in one hop. F2/F9/F10 = NORMAL-BUG disclosure-wise. §5's "SSRF proven" overstated: proven only on direct-scrape, never crawl link-harvest, never without bypass. |
| SP-2 | Reliability architect | "Browser stability PROVEN" = OVERSTATED (sequential on 3.8GB; on 2.7GB target the margin is 0.3-0.7GB and one concurrent Chromium erases it; canAdmitBrowser hysteresis never exercised — the concurrency test TIMED OUT). F11a = UNDERSTATED, should be CRITICAL (violates "No feature is worth OOM"). Day-one incident after outcome gate ships: concurrent WAF-site clients all escalate → admission checks race RSS reads → kernel OOM killer takes the $5 box. |
| SP-3 | OSS maintenance | Publish gates: **F2 BLOCK, F9 BLOCK, F10 BLOCK** (F4+F5 ship-with-caveats). Structural mandate: point live-harness at the **installed artifact** (npm pack → temp prefix → invoke every bin: CLI help/version + offline mock scrape asserting content + MCP initialize handshake + container smoke) as CI + pre-publish gate, plus a 15%-of-baseline fidelity floor. Versioning: unpublished = no breaking-minor ceremony; "no version in which the lie existed may ever reach the registry." Docs: delete the 4 false README claims same day; restore each only with its fix + regression test. |
| SP-4 | AI-agent consumer | **REJECT tomorrow.** Trustworthy success signal is the non-negotiable. Downstream, ranked: (1) silent corpus poisoning — no repair signal, QA oracle passes it too; (2) false-authoritative citations — `## References` wraps garbage in legitimacy ("a crash costs one retry; a false success costs the answer"); (3) unmodelable MCP no-op — zero error surface = unbounded agent debugging loop. Error-code contract untrustworthy (two independent FATAL→exit-0 paths = systemic). Token estimates matter less by an order of magnitude. |
| SP-5 | DX | F4 bites minute 0-2 (first command ever; "Permission denied" = chmod rabbit hole). F10 = worst first-session moment (bites after install purchased trust; no stderr to read, agent gets nothing; user blames own MCP config). F3 docs story not defensible (curl/wget convention = seconds; only defensible contract = parse-time reject <100ms naming the unit). Metric: **time-to-first-success-scrape** = install → exit 0 AND ≥15% site-baseline content. |
| SP-6 | Competitive | F2 = disqualifier **for the claimed market** (library-tier tools get away with it; agent-native tools can't — exit codes ARE the product). Firecrawl returns structured errors because silent garbage costs them refunds [knowledge]. Genuinely differentiating: published-and-held 2.7GB budget; auto HTTP→stealth escalation chain (self-hosted, free); SSRF gating in a library-class tool (Crawl4AI/Scrapling ship none [knowledge]). Wedge = privacy + flat cost + agent-native contracts — currently destroyed by F2+F10. Roadmap = survival minimum (Firecrawl ships weekly+); §4.6 regression process is the one differentiator. |
| SP-7 | Product prioritization | Final adjudicator — see below. |

### Final severity consolidation (SP-7)

| Finding | Severity | Rationale |
|---|---|---|
| F2 (+F1) | CRITICAL | 14/14 content failures silent, exit 0 — agent-facing contract lies at every entry point |
| F10 | CRITICAL | Flagship MCP persona 0/8, silent no-op for every installed user; ~3-line fix |
| **F13 DNS-rebind** | **CRITICAL** | Defeats the #1 hard rule (SSRF) via a first-class feature (crawl link-harvest); metadata exfil; F2's fix does not close it |
| F11a | HIGH | `--tier` ignored, 46× unwanted Chromium; bounded by the admission gate |
| F11b | HIGH | Seed-only crawl exits 0; folded into the outcome-gate diff |
| F3 | HIGH | timeout footgun; exit-0 half closed by outcome gate, unit half remains |
| F9 | HIGH | RFC 9309 violation — the tool's social license; publish-blocking |
| F5 / F4 / F8 | MEDIUM | install friction (no security impact) / misleading error / feature gap |

### Conflict adjudications (positions preserved verbatim in the session ledger)

- **Conflict A — IP pinning position (SP-1 vs council):** researcher wins inclusion, loses the slot. F13 joins the publish gate — "a published crawler with crawl-harvest rebinding is a credential-theft appliance" — but sequenced after the outcome gate: (a) unpublished + F2 already blocks publish → no ordering changes exposure; (b) 14/14 measured failures today vs zero exercised rebinding attacks; (c) outcome gate = converged, four-expert-validated design; pinning = novel connect-path work of unknown size. Known impact schedules ahead of unknown effort.
- **Conflict B — 2.7GB gate position (SP-2 vs council):** split verdict. The hysteresis gate is accepted **before** the outcome gate (slot 2), now with a concrete new fix item — **serialize the `canAdmitBrowser` check-then-act race** — plus the emulated-2.7GB concurrent WAF-site load test. F11a's promotion to slot 2 is rejected: its 46× launches are bounded by the same admission gate; it is efficiency/correctness, not publish-blocking.

### Definitive fix sequence (Phase 6 implements this)

1. **F10 realpathSync guard** (~3 lines, pattern at scrape.mjs:384-391) **+ npm-pack/installed-bin smoke test** — kills the F10/F5/F4 class and restores MCP.
2. **Admission hardening** — serialize `canAdmitBrowser` (check-then-act race) + emulated-2.7GB concurrent WAF-site load test.
3. **Outcome gate** (F2/F1/F11b) — score the **converted** output, WAF detector leads with length as confirmation, honest exits at all 3 entry points, partial-crawl envelope. Minor bump + changelog.
4. **F13 IP pinning** — thread the validated IP to the fetch connection; re-validate each redirect hop.
5. **F9 robots group scoping** (RFC 9309, ~10 lines) + delete the 4 false README claims the same day; `--check-robots` stays fail-closed until shipped.
6. **PUBLISH** — gate: F2 + F9 + F10 + F13.
7. **Flag truth** — F11a tier forwarding (crawl.mjs:566 → cap `effectiveMaxTierIdx`), F3 timeout units + CLI-chokepoint exit-code audit, serve-handler param nits (watch format whitelist, negative timeout).
8. **F8 sitemap discovery** — wire the already-parsed robots `Sitemap:` directive + `/sitemap.xml` probe.
9. **Regression guards** — content-fidelity floor (<15% of site baseline = flagged pass), hostile JSON-RPC re-run against the real installed bin (current PASS is vacuous), npx docs correction; pack/bin smoke stays in CI.

**Publish-readiness gate (SP-3 + SP-7): F2 + F9 + F10 + F13 must all land before `npm publish`.**
