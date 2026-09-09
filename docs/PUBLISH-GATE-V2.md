# PUBLISH GATE V2 — 2026-09-09 (revised after council verification)

HEAD: post-council-fix commits on `fix/mcp-bin-guard` | F-ids match CHANGELOG "Campaign v2 fixes"

## Gate Status: CONDITIONALLY MET

All campaign findings are fixed, committed, and verified. One item remains a
manual precondition and one residual risk is documented (not blocking):

- **PRECONDITION (manual):** the 2.7GB RSS soak run for the admission-race fix
  has NOT been executed. Run before publish:
  `stress-ng --vm 1 --vm-bytes 2.5G` concurrently with 10 parallel scrapes —
  verify no OOM/crash. Until run, treat the admission fix as code-reviewed,
  not soak-verified.
- **RESIDUAL (documented):** DNS-rebinding pinning covers the undici/light tier
  only. The unpinned surface is enumerated under F13 below and in SECURITY.md —
  publish does not require closing it, only that it stays documented.

---

## F1 — MCP bin symlink guard (`realpathSync` entry gate)

- **Commit:** `06bae89`
- **Smoke test:** `node scripts/pack-bin-smoke.mjs` → **PASS** (2/2 bins: `pagehaul`, `pagehaul-mcp`)
- **What it fixes:** `mcp.mjs` mirrors `scrape.mjs`'s `realpathSync(process.argv[1])` entry gate, resolving symlinks before checking the entry point name. The npm-installed `pagehaul-mcp` symlink (→ `lib/mcp.mjs`) was silently falling through to CLI mode because the symlink basename didn't match `mcp.mjs`.
- **Regression:** `tests/phase3-mcp-regression.mjs` runs 4 hostile-input tests against the installed bin (`$BIN-mcp`).

## F2 — Browser-tier memory admission (hysteresis + serialized check)

- **Commits:** `1202ac8` + council follow-up (live-binding accessors `_getPendingLaunches`/`_setPendingLaunches`)
- **Behavior:** drains the warm pool at 90% RSS, blocks new launches at ≥95% (`critical`), recovers at ≤85%.
- **Soak:** NOT RUN — see precondition above.
- **Tests:** `tests/browser-admission.test.mjs` — rewritten non-vacuous (the old suite mutated a dead local copy of the counter); mutation-verified: removing the reservation term from the RSS estimate fails the suite.

## F2b — Outcome gate: challenge-page detection

- **Commits:** `bb0a104` + council follow-up (format-aware payload gating)
- **What it fixes:** challenge content is gated at 4 chokepoints (`scrapeUrl`, `autoEscalate`, `extractStructured` pre-transform, CLI handler post-format). `CONTENT_BLOCKED` / `CONTENT_TOO_SHORT` fire before output reaches stdout — AI agents see the code, not garbage HTML.
- **Council follow-up:** the gate now scores the human-meaningful payload per format (JSON `content` field, HTML tag-stripped text) — previously `--format=json/html` masked identical failures via envelope/tag padding, so exit code depended on format. `tests/outcome-gate.test.mjs` now includes a real-CLI-spawn exit-code test (nonzero exit + gate code on stderr).

## F3 — Timeout floor at ALL entry points

- `normalizeTimeout` (100ms floor, 120s clamp) is now applied at the shared
  chokepoints: `scrapeUrl` (all single-scrape paths) and `crawl` (per-page fetches),
  plus HTTP `parseScrapeQuery`. HTTP previously bypassed via a raw `Math.min`
  (`?timeout=10` → 10ms abort); MCP had no timeout param at all. Both fixed.

## F11a — Tier forwarding at ALL entry points

- CLI forwarded `--tier` into crawl with a `Math.min` cap; HTTP `/crawl?tier=` and MCP
  `crawl` tool silently ignored it. Both now parse, validate (fail-closed
  `INVALID_TIER`), and forward. Invalid tier strings previously disabled the cap
  entirely (`indexOf === -1` skipped capping) — now they throw.

## F13 — DNS-rebinding TOCTOU: `resolveAndPin` + undici `Agent` IP pinning

- **Commit:** `e747db1` + council follow-up (non-vacuous regression test)
- **Regression test:** `tests/adversarial/dns-rebind-regression.test.mjs` → **PASS**.
  Rewritten: the old test mocked `resolveAndPin` and called it — re-testing the mock.
  The new test pins `rebind.test` (a reserved TLD that never resolves) to `127.0.0.1`
  via a local server; the request only connects if the Agent's custom lookup consumes
  the pin. Mutation-verified: disabling the pin block fails the test.
- **Pinning covers:** the undici/light tier only (all `_fetchLightImpl` requests).
- **Residual unpinned surface (documented, accepted — enumerated in SECURITY.md):**
  - `impit` tier-0 fetches — no custom-resolver API in impit v0.14.3; post-fetch `validateFinalUrl` is defense-in-depth only (fires after connect)
  - Browser-tier Chromium DNS — mitigated in-flight by `context.route()` re-validation; Chromium DNS is per-context
  - Robots.txt / sitemap.xml fetchers (`robots.mjs` fetchRobotsTxt / fetchSitemap / probe) — these use native `fetch()` with `redirect: 'manual'` and per-hop SSRF revalidation, but connections are NOT IP-pinned
  - Proxy path — ProxyAgent handles its own DNS at the proxy
  - XHR capture rides the browser path (covered by Chromium mitigation)

## F9 — robots.txt RFC 9309 group scoping

- **Commit:** `75fe706` (+ `5ada02d` lint fix)
- **Regression test:** `tests/regression/robots-groups.test.mjs` → **PASS**
- **Council follow-up:** rules appearing BEFORE the first `User-agent:` line are now
  ignored per RFC 9309 §2.2.2 instead of being promoted to an implicit `*` group —
  the promotion shadowed a later real `*` group (robots bypass). The `/sitemap.xml`
  probe gained `redirect: 'manual'` (was auto-following 302s past per-hop SSRF
  revalidation) and a truncate-not-throw snippet reader (the old 1KB hard cap threw
  on every real sitemap, making step-3 discovery dead code).

## Crawl integrity (council follow-up)

- WAF-challenged pages during crawl are now actually skipped (not counted-then-yielded):
  `pagesSkipped` increments and `continue`s before link extraction, so challenge links
  no longer pollute the frontier and consumers no longer receive challenge HTML.
- ProxyAgent connection pools are cached per proxy-URL (LRU, max 5) — previously one
  pool was created per request and never closed, leaking across long crawl/server runs.

---

## Test Suite Summary

```
cd src && npm test
(Last full gate run: tests 1398  pass 1347  fail 2  skipped 49 — 2 network-dependent
pre-existing failures: doh.test.mjs "resolves via Google DoH", ssrf.test.mjs
"allows public URLs" — require live DNS; do not gate publish.)
Re-run after council fixes before publish; counts will drift upward (new tests added).
```

---

## Conclusion

**CONDITIONALLY MET** — `npm publish` MAY proceed once the manual soak precondition
above is executed (or explicitly waived by the user). This document never runs
publish itself; explicit user approval is required.

The publish guard `node scripts/detect-private.mjs --staged` must also pass before
any commit (`.githooks/pre-commit` enforces this automatically).
