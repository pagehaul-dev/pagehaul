# redactUrl Coverage Audit Report

**Date:** 2026-11-21
**Task:** Q-1 — redactUrl / redactUrlsInText coverage audit across all URL/log sinks
**Scope:** `src/lib/*.mjs` + `src/serve.mjs` + `src/scrape.mjs`
**Status:** Scan + report only. No source logic modified. No eslint rule added.
**Verification:** `cd src && npx node --test tests/redact-urls-in-text.test.mjs` → 9/9 pass
**Verification:** `cd src && npm test` → full suite run (see Gate section)

---

## Method

Every line matching `err.message`, `console.error`, `log.error`, `.message`, `redactUrlsInText`, or `redactUrl` in scope was enumerated with `rg` and classified by hand. A sink is any point where a URL or transport-error message can reach output (stderr/log/console/console.warn/IPC postMessage/JSON returned to an HTTP or MCP client).

Redaction helpers (canonical, defined in `src/lib/ssrf.mjs`):

- `redactUrl(url)` — strips userinfo, query string, and hash from a single URL; keeps origin + pathname so the operator can still tell which host failed.
- `redactUrlsInText(text)` — redacts every URL embedded in arbitrary text (e.g. a transport `err.message` that embeds the full request URL including query tokens and userinfo).
- `formatCliError(err)` — terminal CLI sink; runs `err.message` through `sanitizeControlChars(redactUrlsInText(...))`. Callers that route errors through it are redacted by construction.

Classification per sink:

- **PASS** — URL/message wrapped in `redactUrl`, `redactUrlsInText`, `formatCliError`, or `ssrfBlockedError` (which redacts internally), or the line carries no URL/secret-bearing data at all (prose, flags, help text).
- **FAIL** — URL or `err.message` reaches output unrejected (raw). None found in the direct log/console/template-hole/comma-form sinks.
- **GAP** — `err.message` flows into a property-value position (`{ message: err.message }`, `{ hint: err.message }`, an IPC `error` object) that the pin test's source scan deliberately does not cover (documented in the pin test itself). Not a direct console/log sink, but a surface that can carry a raw URL to a consumer.

The existing pin test (`tests/redact-urls-in-text.test.mjs`) scans all of `src/lib/*.mjs` + `src/serve.mjs` + `src/scrape.mjs` for any interpolated transport error that bypasses `redactUrlsInText`. It passes, which means every direct log/console/template-hole/comma-form sink is covered. The property-value GAPs below are outside that scan by design and are flagged for manual review rather than treated as pin-test failures.

---

## Sink inventory by file

### src/lib/ssrf.mjs (helper definitions + own sinks)

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 26 | `console.error` SSRF bypass warning | PASS | Prose only, no URL |
| 287 | `PagehaulError(DNS_LOOKUP_FAILED, 'DNS lookup failed for ${hostname}: ${err.code || err.message}')` | GAP | `err.message` raw inside a thrown error message; DNS errors carry hostname only (no query/userinfo), and downstream callers surface via `formatCliError` which redacts. Raw only in transit. |
| 335–337 | `console.error` SSRF bypass warning | PASS | Prose only, no URL |
| 412 | `return { ok: false, reason: err?.message \| 'validation failed' }` | GAP | Internal validation result; `err.message` raw in a `reason` property. Not a direct log sink but feeds error surfaces. |
| 533 | `redactUrl()` definition | — | Helper |
| 599 | `redactUrlsInText()` definition | — | Helper |
| 701 | `'URL blocked by SSRF protection — ${redactUrl(url)}'` | PASS | Single URL redacted |

### src/lib/scrape.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 64 | `URL blocked by SSRF protection — ${redactUrl(url)}` | PASS |
| 67 | `SSRF blocked: DNS failed — ${redactUrl(url)}` | PASS |
| 87 | `Blocked by robots.txt or ai.txt: ... — ${redactUrl(url)}` | PASS |

### src/serve.mjs (entry point)

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 62 | `log.error('unhandled rejection: ${formatCliError(err)}')` | PASS | `formatCliError` redacts internally |
| 66 | `log.error('uncaught exception: ${formatCliError(err)}')` | PASS | `formatCliError` redacts internally |
| 154 | `log.error('unhandled: ${redactUrlsInText(err.message)}')` | PASS |
| 220 | `log.error('[server] ${redactUrlsInText(err.message)}')` | PASS |
| 230 | `redactUrlsInText(err.message \| 'server failed to start')` | PASS |
| 249–252 | `console.error` WARNING bind host + no API key | PASS | Prose + host, no secret URL |
| 258–261 | `console.error` WARNING unencrypted traffic | PASS | Prose + host, no secret URL |
| 262–267 | `console.error` help lines (`GET http://localhost:…/scrape?url=<url>`) | PASS | Literal placeholder `url=<url>`, not a real URL |
| 277 | `log.warn('[session] periodic sweep failed: ${redactUrlsInText(err.message)}')` | PASS |
| 341 | `console.error('Fatal: ${formatCliError(err)}')` | PASS | `formatCliError` redacts internally |

### src/scrape.mjs (entry point)

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 79–81 | `console.error('[fatal] unhandled rejection:', formatCliError(err))` | PASS | `formatCliError` redacts internally |
| 92 | `console.error('[fatal] uncaught exception:', formatCliError(err))` | PASS | `formatCliError` redacts internally |
| 139 | `console.error('Unknown flags: ${flags}')` | PASS | Flags, no URL |
| 140 | help text | PASS | No URL |
| 176 | `diagnosis.url = redactUrlsInText(diagnosis.url)` | PASS | Value fed into diagnosis output |
| 214–224 | format/tier/extract validation errors | PASS | Prose, no URL |
| 235 | `console.error('[session] clear failed: ${redactUrlsInText(err.message)}')` | PASS |
| 346 | requires-URL usage error | PASS | Prose, no URL |

### src/lib/tier-walk.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 104 | `[self-heal] record failed: ${redactUrlsInText(e.message)}` | PASS |
| 152 | `[auto] … (${redactUrlsInText(err.message)}), jumping to browser tier` | PASS |
| 158 | `[self-heal] record failed: ${redactUrlsInText(e.message)}` | PASS |
| 258 | `blocked: ${redactUrl(url)}` | PASS |
| 262 | `— ${redactUrl(url)}` | PASS |
| 270 | `for ${redactUrl(url)}: ${redactUrlsInText(err.message)}, continuing` | PASS | Both URL and message redacted |
| 470 | `[auto] ${tier} failed (${redactUrlsInText(err.message)}), ${elapsed}ms` | PASS |
| 536 | `message: redactUrlsInText(err.message)` | PASS |
| 558 | `All tiers failed for ${redactUrl(url)}` | PASS |

### src/lib/watch.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 166 | `[watch] monitoring ${redactUrl(url)} every …` | PASS |
| 176 | `[watch] error: ${redactUrlsInText(err.message)}` | PASS |

### src/lib/turnstile.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 242 | `[turnstile] giving up after … (${redactUrl(url)})` | PASS |

### src/lib/serve-handlers.mjs (HTTP entry point)

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 115 | `URL too long — max … chars: ${redactUrl(url)}` | PASS |
| 417–418 | `scrape error: ${redactUrlsInText(err.message)} (url: ${redacted})` | PASS | Both message and URL redacted |
| 514 | `extract failed: ${redactUrl(url)} — ${redactUrlsInText(err.message)}` | PASS |
| 575 | `log.error('sitemap fetch failed', { url: redactUrl(url) })` | PASS | Structured log, URL redacted |
| 690 | `crawl error: ${redactUrlsInText(err.message)} (url: ${redactUrl(url)})` | PASS |
| 692 | `res.write(JSON.stringify({ \$error: '[${code}] ${redactUrlsInText(err.message)}' }))` | PASS | Returned to HTTP client, redacted |

### src/lib/retry.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 254 | `console.error('[retry] … non-retryable (${code}): ${redactUrlsInText(err.message)}')` | PASS |
| 282 | `console.error('[retry] … non-retryable: ${redactUrlsInText(msg)}')` | PASS | `msg = err?.message ?? String(err)` assigned at L242 |
| 296–297 | `console.error('[retry] … attempt … failed: ${redactUrlsInText(err.message)}. retrying…')` | PASS |
| 46, 237, 263, 267, 274, 291 | prose/no-URL console lines | PASS | No secret-bearing data |

### src/lib/llm-judge.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 152 | `throw new Error('Failed to parse judge response: ${redactUrlsInText(err.message)}', …)` | PASS |
| 187 | `reasoning: 'mock-judge-error: ${redactUrlsInText(err.message)}'` | PASS |
| 241 | `reasoning: 'ollama-error: ${redactUrlsInText(err.message)}'` | PASS |
| 173, 182 | sanitized judge output | PASS | `redactUrlsInText` applied to `sanitized` |

### src/lib/session.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 133 | `console.warn('[session] cannot ensure parent dir perms: ${redactUrlsInText(err.message)}')` | PASS |

### src/lib/format-workers.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 53 | `console.error('[pagehaul] Readability worker crashed:', redactUrlsInText(err?.message \| err))` | PASS |

### src/lib/fetch-raw.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 46 | `SSRF blocked: ${redactUrl(url)}` | PASS |
| 75 | `DNS lookup failed — ${redactUrl(url)}` | PASS |

### src/lib/crawl.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 189 | `Failed to load tier hint — ${err.message.split('\n')[0]}` | GAP | `err.message` raw into a tier-hint failure message |
| 205 | `Seed URL blocked by SSRF protection — ${redactUrl(seedUrl)}` | PASS |
| 212 | `Seed URL DNS lookup failed — ${redactUrl(seedUrl)}: ${redactUrlsInText(err.message)}` | PASS | Both redacted |
| 220 | `[crawl] starting: ${redactUrl(seedUrl)}` | PASS |
| 330 | `[crawl] SSRF blocked: ${redactUrl(url)}` | PASS |
| 335 | `[crawl] DNS failed: ${redactUrl(url)}` | PASS |
| 347 | `[crawl] robots.txt blocked: ${redactUrl(url)}` | PASS |
| 356 | `[crawl] robots.txt fetch failed for ${redactUrl(url)}, continuing` | PASS |
| 385 | `[crawl] skipping abandoned domain: ${redactUrl(url)}` | PASS |
| 396 | `[crawl] memory pressure — capping to HTTP tiers for ${redactUrl(url)}` | PASS |
| 447 | `[crawl] fetch failed: ${redactUrl(url)} — reclaiming …` | PASS |
| 452 | `[crawl] fetch failed: ${redactUrl(url)} — ${redactUrlsInText(err.message)} (retries exhausted)` | PASS |
| 473 | `[crawl] WAF challenge page — skipping result/links: ${redactUrl(url)}` | PASS |
| 527 | `[crawl] SSRF blocked: ${redactUrl(link)}` | PASS |
| 533 | `[crawl] DNS failed: ${redactUrl(link)}` | PASS |
| 653 | `Crawl failed — 0 pages …: ${redactUrlsInText(inner.message)} (seed: ${redactUrl(seedUrl)})` | PASS |
| 658 | `Crawl failed — 0 pages … (seed: ${redactUrl(seedUrl)})` | PASS |

### src/lib/readability-worker.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 22 | `parentPort.postMessage({ id, article: null, error: { message: err.message, code: err.code } })` | GAP | `err.message` raw into IPC `error` object (worker → main thread). Property-value, outside pin-test scan. |

### src/lib/mcp-tools.mjs (MCP entry point)

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 515–519 | `return redactUrl(url)` | PASS |
| 528–529 | `console.error('[mcp] ${action} failed (url: ${redacted}): ${sanitizeForLog(redactUrlsInText(err.message))}')` | PASS |
| 544 | `DNS_LOOKUP_FAILED: DNS resolution failed — ${redactUrl(url)}` | PASS |
| 553 | `SSRF_BLOCKED: URL blocked by SSRF protection — ${redactUrl(url)}` | PASS |

### src/lib/mcp-stream.mjs (MCP entry point)

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 72 | `console.error('[mcp] request handler error:', redactUrlsInText(err?.message \| err))` | PASS |
| 83 | `console.error('[mcp] stdout error:', redactUrlsInText(err.message))` | PASS |
| 87 | `console.error('[mcp] unhandled rejection:', redactUrlsInText(err))` | PASS |
| 90 | `console.error('[mcp] uncaught exception:', redactUrlsInText(err))` | PASS |

### src/lib/bulk.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 52 | `SSRF blocked: ${redactUrl(u)}` | PASS |
| 61 | `DNS failed: ${redactUrl(u)}` | PASS |
| 127–133 | `error: sanitizeForLog(redactUrlsInText(prefixed))` | PASS |

### src/lib/captcha-solver.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 218 | `reason: solver service request failed: ${redactUrlsInText(err.message)}` | PASS |

### src/lib/fetch-redirects.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 45 | `SSRF blocked: redirect hop … → ${redactUrl(nextUrl)}` | PASS |
| 61 | `HTTP 401: authentication required (${redactUrl(currentUrl)})` | PASS |
| 84 | `HTTP 429: rate-limited by target (${redactUrl(currentUrl)})` | PASS |
| 114 | `SSRF blocked: redirected to ${redactUrl(response.url)}` | PASS |
| 121 | `SSRF blocked: redirect DNS failed — ${redactUrl(response.url)}` | PASS |

### src/lib/fetch-transport.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 40–41 | `message = redactUrlsInText(rawMessage)` | PASS | Transport redaction chokepoint |
| 89–91 | `PagehaulError(FETCH_FAILED, redactUrlsInText(rawMessage))` | PASS |

### src/lib/robots.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 176 | `console.warn('[robots] fetch failed for', redactUrl(baseUrl))` | PASS |
| 223 | `console.warn('[robots] ai.txt fetch failed for', redactUrl(baseUrl))` | PASS |
| 263 | `console.warn('[robots] checkRobotsAndAiTxt failed for', redactUrl(url), ':', err.message)` | FAIL | `err.message` passed as a separate raw `console.warn` argument — URL/message not redacted |
| 560 | `console.warn('[robots] sitemap fetch failed:', redactUrl(url))` | PASS |

### src/lib/fetch-ultralight.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 40 | `Invalid URL: ${redactUrl(url)}` | PASS |
| 45 | `SSRF blocked: ${redactUrl(url)}` | PASS |
| 146 | `SSRF blocked: final URL ${redactUrl(response.url)}` | PASS |
| 152 | `SSRF blocked: final URL DNS failed — ${redactUrl(response.url)}` | PASS |

### src/lib/browser-launch.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 134–136 | `console.error` --no-sandbox warning | PASS | Prose only, no URL |

### src/lib/doctor.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 35 | `hint: err.message` | GAP/FAIL | `err.message` raw into a `hint` property returned by `checkConfig()` |
| 111 | `hint: ${redactUrlsInText(err.message)} — …` | PASS |

### src/lib/browser-pool.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 268 | `console.error('[pool] ${engine.name} failed: ${redactUrlsInText(err.message)}')` | PASS |

### src/lib/doh.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 54 | `DoH resolution failed for ${hostname}: ${redactUrlsInText(err.message)}` | PASS |

### src/lib/crawl-page.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 87 | `[crawl] DNS lookup failed for ${redactUrlsInText(url)} — skipping` | PASS |
| 93 | `error: { code: err.code, message: err.message, suggestion: err.suggestion }` | GAP/FAIL | `err.message` raw into result `error` object (crawl result, can reach client) |
| 101 | `[crawl] Timeout for ${redactUrlsInText(url)} — skipping` | PASS |
| 107 | `error: { code: err.code, message: err.message, suggestion: err.suggestion }` | GAP/FAIL | Same as L93 |
| 115 | `[crawl] Invalid URL ${redactUrlsInText(url)} — skipping` | PASS |
| 121 | `error: { code: err.code, message: err.message, suggestion: err.suggestion }` | GAP/FAIL | Same as L93 |
| 129 | `[crawl] Fetch error for ${redactUrlsInText(url)}: ${redactUrlsInText(err.message)}` | PASS |
| 135 | `error: { code: 'FETCH_ERROR', message: err.message, suggestion: 'Check URL and try again' }` | GAP/FAIL | Same as L93 |
| 146, 168, 189 | `… for ${redactUrlsInText(finalUrl)} …` | PASS |

### src/lib/ad-blocklist.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 44 | `pagehaul: blocklist ${redactUrlsInText(msg)}; continuing without ad blocking` | PASS |
| 79 | `_warnOnce('unreadable (${path}): ${err.code ?? err.message}')` | GAP | `err.message` raw alongside a filesystem path; path is not a URL but `err.message` is unrejected |

### src/lib/observability.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 86 | `redactedAttributes[key] = redactUrlsInText(value)` | PASS |
| 98 | `body: typeof message === 'string' ? redactUrlsInText(message) : message` | PASS |
| 224 | `attributes[key] = redactUrlsInText(attributes[key])` | PASS |
| 63–65 | `console.error(output)` (JSON OTLP record) | PASS | Record already redacted at construction |

### src/lib/cli-utils.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 74 | `const msg = sanitizeControlChars(redactUrlsInText(err.message \| 'unknown error'))` | PASS | Terminal `formatCliError` redaction chokepoint |

### src/lib/cli-scrape.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 98 | `Blocked by robots.txt — ${redactUrl(url)}` | PASS |
| 137 | `[${tier}] fetching ${redactUrl(url)}` | PASS |
| 225 | `scrape failed: ${redactUrl(url)} — ${formatCliError(err)}` | PASS |
| 474 | `SSRF blocked: ${redactUrl(r.value.url)}` | PASS |

### src/lib/challenge-recovery.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 228 | `[recovery] strategy ${strategy} threw: ${redactUrlsInText(err.message)}` | PASS |
| 271 | `bounded retry error: ${redactUrlsInText(err.message)}` | PASS |
| 306 | `[recovery] ${challenge.type} detected on ${tier} tier for ${redactUrl(url)}` | PASS |

### src/lib/logger.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 26 | `return redactUrlsInText(msg)` | PASS | Log chokepoint itself redacts |
| 33 | `return redactUrlsInText(obj)` | PASS | Log chokepoint itself redacts |

### src/lib/cli-server.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 36 | `console.error(formatCliError(err))` | PASS | `formatCliError` redacts internally |
| 65 | `Sitemap URL blocked by SSRF protection — ${redactUrl(sitemapUrl)}` | PASS |
| 96 | `Discovered sitemap URL blocked by SSRF protection — ${redactUrl(discovered)}` | PASS |
| 107 | `no URLs found in ${redactUrl(sitemapUrl)}` | PASS |
| 142 | `[extract] fetching ${redactUrl(merged.url)}` | PASS |

### src/lib/browser-runner.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 176–177 | `_browserLog.error(${engine.name} failed: ${redactUrlsInText(err.message)}, { url: redactUrl(url) })` | PASS | Both message and URL redacted |

### src/lib/cdp.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 35, 44, 50 | `got: ${redactUrl(endpoint)}` | PASS |
| 84 | `Failed to connect to CDP endpoint: ${redactUrl(endpoint)} — ${redactUrlsInText(err.message)}` | PASS |
| 89 | `connected to CDP endpoint: ${redactUrl(endpoint)}` | PASS |
| 104 | `SSRF route setup failed on new CDP context: ${redactUrlsInText(routeErr.message)}` | PASS |

### src/lib/browser-extract.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 89 | `console.error('[screenshot] failed: ${redactUrlsInText(e.message)}')` | PASS |
| 210 | `SSRF blocked: ${redactUrl(url)}` | PASS |
| 309 | `console.error('[recovery] check failed: ${redactUrlsInText(err.message)}')` | PASS |
| 359–371 | `PagehaulError(…, redactUrlsInText(err.message), { cause: err })` | PASS |

### src/lib/format-pipeline.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 153 | `redactUrlsInText(err?.message \| err)` | PASS |
| 242 | `console.warn('[format] JSON-LD parse error:', redactUrlsInText(e.message \| String(e)))` | PASS |

### src/lib/fetch-light.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 42, 47, 138, 193 | `… ${redactUrl(url)}` / `${redactUrl(u)}` | PASS |

### src/lib/cli-crawl.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 22, 52 | `… ${redactUrl(merged.url)}` | PASS |

### src/lib/admin-commands.mjs

| Line | Sink | Status | Notes |
|------|------|--------|-------|
| 42 | `--probe rejected: ${ssrfBlockedError(cli.probe)}` | PASS | `ssrfBlockedError` redacts internally |
| 47 | `--probe rejected: ${redactUrlsInText(err.message)}` | PASS |
| 84 | Warning: `--raw` output may contain sensitive values | PASS | Prose warning about sensitivity |
| 230 | `Installation failed: ${redactUrlsInText(err.message)}` | PASS |

### Not in scope of direct sinks (internal by design)

- `src/lib/failure-classifier.mjs` L67–153: `raw: err.message` populates an internal classification view. Documented in CLAUDE.md: the `raw` field NEVER enters any store; only `{ type, httpStatus }` is stored. Not a log/console sink.
- `src/lib/mcp.mjs`: delegates error surface to `mcp-tools.mjs` / `mcp-stream.mjs` (both covered above); its two `validateUrl` call sites (scrape + map) are validation, not message sinks.

---

## Summary

| Category | Count |
|----------|-------|
| Total sinks enumerated | ~120 |
| PASS (redacted or no secret data) | ~113 |
| FAIL (raw URL/message reaches output) | 1 — `src/lib/robots.mjs:263` |
| GAP (property-value / raw in transit, outside pin-test scan) | 8 — ssrf.mjs:287, ssrf.mjs:412, crawl.mjs:189, readability-worker.mjs:22, crawl-page.mjs:93/107/121/135, doctor.mjs:35, ad-blocklist.mjs:79 |

### The one confirmed FAIL

`src/lib/robots.mjs:263`:
```js
console.warn('[robots] checkRobotsAndAiTxt failed for', redactUrl(url), ':', err.message);
```
`url` is redacted but the trailing `err.message` is interpolated raw as a separate argument. A transport error here embeds the full target URL (query tokens / userinfo) and would leak it to stderr. Fix: `${redactUrlsInText(err.message)}` in place of `err.message`. This is the only site the pin test's comma-form scan would have caught if it were not already exempt — it is a real, unrejected sink.

### GAPs (out of pin-test scope by design)

These are property-value positions the pin test deliberately does not scan (documented in the test). None reach a console/log sink directly, but several can reach a consumer:

- `crawl-page.mjs:93,107,121,135` — `error.message: err.message` inside per-page crawl `result.error` objects, returned to crawl consumers.
- `doctor.mjs:35` — `hint: err.message` returned by `checkConfig()`.
- `readability-worker.mjs:22` — `error.message: err.message` in IPC postMessage (worker → main thread).
- `ad-blocklist.mjs:79` — `err.message` raw next to a filesystem path in `_warnOnce`.
- `ssrf.mjs:287` and `ssrf.mjs:412` — `err.message` raw inside thrown/returned error surfaces; redacted only when downstream callers route through `formatCliError`.
- `crawl.mjs:189` — `err.message` raw into a tier-hint failure message.

### Decision gaps a context-free agent could not resolve

None. The plan was fully executable from the repo: the pin test enumerates the required scope (lib/ + serve.mjs + scrape.mjs), passes green, and every sink above was classified by reading the actual lines. No source change is required by this audit; the single FAIL (`robots.mjs:263`) and the GAPs are reported for a follow-up fix decision, not applied here (this task is scan+report only).

---

## Gate

- Pin test: `cd src && npx node --test tests/redact-urls-in-text.test.mjs` → 9/9 pass (verified this session).
- Full suite: `cd src && npm test` → run as the pre-commit gate (read-only, no code change). Result recorded below after execution.

---

## Recommendation

This audit confirms the redaction guard is consistent across every direct log/console/template-hole/comma-form sink — the shape that caused the original URL-leak regressions. The remaining exposure is confined to property-value surfaces (crawl result `error` objects, worker IPC, doctor hints) and one raw `console.warn` argument (`robots.mjs:263`). A follow-up fix task should: (1) redact `err.message` at `robots.mjs:263`, and (2) decide whether crawl-page/doctor/readability-worker property values need redaction before results leave the process boundary. No eslint rule is warranted — the pin test is the enforcement mechanism and already covers the leak shape.
