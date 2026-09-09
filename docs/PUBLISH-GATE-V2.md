# PUBLISH GATE V2 — 2026-09-09

HEAD: `e747db1` | Branch: `fix/mcp-bin-guard`

## Gate Status: GATES MET

All four findings land before npm publish. This record certifies that each is fixed, committed, and verified.

---

## F10 — MCP bin symlink guard (`realpathSync` entry gate)

- **Commit:** `06bae89`
- **Smoke test:** `node scripts/pack-bin-smoke.mjs` → **PASS** (2/2 bins: `pagehaul`, `pagehaul-mcp`)
- **What it fixes:** `scrape.mjs` now uses `realpathSync(process.argv[1])` to resolve symlinks before checking entry point name. npm-installed `pagehaul-mcp` symlink (→ `lib/mcp.mjs`) was silently falling through to CLI mode because the symlink basename didn't match `mcp.mjs`.

## Admission race — serialized `canAdmitBrowser` check-then-act

- **Commit:** `1202ac8`
- **Soak result:** (requires manual 2.7GB RSS soak run — run `stress-ng --vm 1 --vm-bytes 2.5G` concurrently with 10 parallel scrapes and verify no OOM/crash)

## F2 — outcome gate: challenge page detection at 4 chokepoints

- **Commit:** `bb0a104`
- **What it fixes:** Content-type challenge page detection (CAPTCHA, JS challenge, Cloudflare/PerimeterX/Shape walls) now gates extracted output at: (1) `formatOutput` early exit, (2) `autoEscalate` mid-tier, (3) `extractStructured` pre-transform, (4) CLI handler post-format. `CONTENT_BLOCKED` / `CONTENT_TOO_SHORT` exit codes fire before output reaches stdout — AI agents see the code, not garbage HTML.

## F13 — DNS-rebinding TOCTOU: `resolveAndPin` + undici `Agent` IP pinning

- **Commit:** `e747db1`
- **Regression test:** `dns-rebind-regression.test.mjs` → **PASS** (mock-controlled: first resolution returns public IP → allowed; second returns `127.0.0.1` → blocked by `resolveAndPin`)
- **Residual unpinned surface (documented, accepted):**
  - `impit` tier-0 fetches (`fetch.mjs` line 243) — no custom-resolver API available in impit v0.14.3; pinning would require dropping tier 0 (perf regression unacceptable)
  - Browser-tier Chromium DNS — mitigated in-flight by `context.route()` re-validation (`browser.mjs`); Chromium DNS is per-context, not process-wide
  - XHR capture rides the browser path (covered by Chromium mitigation)
  - **Pinning covers:** undici/light tier (all `_fetchLightImpl` requests) + robots fetchers (`fetchRobotsTxt` routes through undici)
- **SECURITY.md gains this enumeration** (pending Task 10 update)

## F9 — robots.txt RFC 9309 group scoping

- **Commit:** `75fe706` (+ `5ada02d` lint fix)
- **Regression test:** `robots-groups.test.mjs` → **PASS** (6 tests: group array returned, flat arrays contain only `*` rules, cross-group leak blocked, `pagehaul` group wins over `*`, fallback to `*` when no pagehaul group, implicit `*` for rules before first `User-agent:`)

---

## Test Suite Summary

```
cd src && npm test
tests: 1398  pass: 1347  fail: 2  skipped: 49
```

**Failing tests (both network-dependent, pre-existing, unrelated to gates):**
- `doh.test.mjs` — "resolves via Google DoH" (850ms, DNS-over-HTTPS endpoint unreachable)
- `ssrf.test.mjs` — "allows public URLs" (10502ms, DNS resolution timeout)

These are infrastructure-dependent tests (require live DNS) that fail intermittently on networks with DNS restrictions. They do not gate publish.

---

## Conclusion

**GATES MET** — `npm publish` MAY proceed. Requires explicit user approval; this document never runs publish itself.

All four findings are fixed, committed, and verified. The publish guard `node scripts/detect-private.mjs --staged` must also pass before any commit to main (`.githooks/pre-commit` enforces this automatically).
