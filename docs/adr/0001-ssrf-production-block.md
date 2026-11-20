# ADR 0001 — SSRF production block via src/lib/ssrf.mjs

**Status:** Accepted (implemented)
**Date:** 2026-11-20
**Scope:** All URL fetch paths (CLI scrape/map/crawl, HTTP scrape/crawl/extract/map/watch, MCP scrape/map/crawl/watch/bulk_scrape, discovered sitemap from robots.txt)

## Context

pagehaul fetches attacker-supplied URLs at scale through undici (`fetch`) and Playwright (browser tiers). Every entry point accepts a URL from an untrusted consumer: `--url` on the CLI, `url` on `GET /scrape`, and the `scrape`/`crawl`/`map`/`watch`/`bulk_scrape` MCP tools. A discovered sitemap URL from an attacker-controlled `robots.txt` can point at an internal host. Without validation, pagehaul becomes an SSRF oracle against `localhost`, link-local (`169.254.0.0/16`), and RFC1918 (`10/8`, `172.16/12`, `192.168/16`) ranges, exposing instance metadata, intranet services, and loopback-only APIs.

## Decision

**All URL validation flows through a single module: `src/lib/ssrf.mjs`.** `validateUrl(url)` throws `PagehaulError(SSRF_BLOCKED, ...)` for blocked hosts/IPs and for DNS failures (`DNS_LOOKUP_FAILED`), so callers cannot treat a DNS error as "absent" — DNS failure is treated as blocked (fail-closed). Entry points import `validateUrl`, `redactUrl`, `redactUrlsInText`, `assertUrlSafe`, `stripBidiChars`, and `validatePath` from `ssrf.mjs` and never define ad-hoc validation or redaction.

Key properties of the implementation:

- **Fail-closed by default.** `PAGEHAUL_SSRF_BYPASS=1` is allowed only when `NODE_ENV` is unset or `development`/`test`; it is blocked when `NODE_ENV` is `production` or any custom value. The bypass check sits **outside** `validateUrl`'s try/catch so the throw for blocked environments is never swallowed by the fail-closed catch.
- **No raw URLs in logs or errors.** Transport errors (`page.goto`, undici `fetch`) embed the full request URL — query string and userinfo included — inside `err.message`. Redacting the caller's `url` argument does nothing for that appended part. Error sinks use `redactUrlsInText()` (not `redactUrl`); the universal sinks are `formatCliError` in `cli-utils.mjs` and the per-module `[retry]`/`[auto]`/`[self-heal]` log lines.
- **Covered paths:** crawl seed URL, every per-page crawl URL (validated before BFS queue entry AND filtered from yielded links), discovered sitemap URL (explicit `validateUrl` + `SSRF_BLOCKED` throw before fetch — `fetchSitemap` validates internally but silently returns `[]`), CLI/HTTP/MCP scrape, extract, map, watch, and bulk_scrape per-URL. CDP connections are localhost-only (`ws://`/`wss://localhost`, no userinfo) and bypass the warm pool.
- **Route interception chain ends in `fallback()`, never `continue()`.** Playwright runs page-level routes ahead of context-level ones regardless of registration order, so a page-level `route.continue()` would send the request straight to the network and the context-level SSRF interceptor would never run. Any new page-level route added to `extractFromContext` must end in `fallback()`.

## Consequences

**Positive:** One auditable validation surface; SSRF block is explicit, not silent; transport-level URL leakage is redacted at every sink; bypass is impossible in production by configuration.

**Trade-off:** False-positive risk on legitimate internal targets (e.g., scraping an intranet docs site). Operators must explicitly opt out via `PAGEHAUL_SSRF_BYPASS` in non-production only. No CLI flag disables SSRF.

**Related gotchas:**
- SSRF bypass requires unset or dev/test `NODE_ENV` — blocked in production.
- `route.continue()` silently disables the SSRF interceptor; handlers end in `fallback()`.
- `fetchRaw` re-validates the entry URL, not just redirect hops.
- CDP: localhost-only endpoint, userinfo rejected, SSRF route on every context including future ones.

## Related records

- `.vault/plans/2026-11-19-clean-room-benchmark-remediation.md` — remediation campaign that re-verified the block across decomposed entry points
- `src/tests/ssrf-path.test.mjs` — proxy-list path traversal pin (MED-7)
- `src/tests/redact-urls-in-text.test.mjs` — URL-in-text redaction pin
- `src/tests/fetch-raw-entry-ssrf.test.mjs` — entry-URL re-validation pin
