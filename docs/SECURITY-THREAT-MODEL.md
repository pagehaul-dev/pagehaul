<!-- SPDX-License-Identifier: MIT -->
# Browser threat model — pagehaul (STRIDE)

Source of truth: code + passing tests. When this doc disagrees with code, code wins.

**Scope:** the browser tier of pagehaul's shared scrape pipeline (`src/lib/`): browser.mjs, browser-launch.mjs, browser-extract.mjs, browser-runner.mjs, browser-circuit.mjs, browser-pool.mjs, browser-lifecycle.mjs, browser-admission.mjs, cdp.mjs, watch.mjs, ssrf.mjs. Tier: balanced/heavy (Chromium via patchright, Firefox fallback) plus CDP connect (`--cdp-endpoint`). Single-scrape, crawl, watch, bulk, and MCP entry points all funnel through scrapeUrl → tier-decision.mjs → browser tier.

**Method:** STRIDE (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege). Each threat carries a verified code reference, its in-code mitigation, and a residual risk rating.

**Severity scale:** CRITICAL = direct exploit path with no mitigation; HIGH = mitigated but design-constrained or platform-limited; MEDIUM = defense-in-depth dependent / operator-boundary dependent; LOW = mitigated, residual regression risk only.

## Assets

- **A1** The local machine running pagehaul (renderer process = Chromium)
- **A2** Scraped target content and its origin (SSRF targets, internal IPs)
- **A3** User credentials/tokens embedded in target URLs (query strings, userinfo)
- **A4** Cookies and session state (per-jar cookie handling, warm pool)
- **A5** pagehaul's own output stream (CLI stdout, HTTP JSON, MCP framed results)
- **A6** Operator environment (env vars, CHROMIUM_FLAGS, --cdp-endpoint)

## Trust boundaries

- **TB1** Network → pagehaul fetch (SSRF boundary, all tiers, ssrf.mjs validateUrl)
- **TB2** Target page DOM → Readability/cheerio extraction (XSS boundary, format.mjs)
- **TB3** Chromium renderer → host OS (sandbox boundary, CHROMIUM_BASE_FLAGS)
- **TB4** External CDP endpoint → pagehaul context (cdp.mjs connectCdp)
- **TB5** Concurrent MCP clients / server requests (isolation boundary, _jar: new Map)
- **TB6** Warm pool ↔ successive scrapes (state bleed boundary, browser-runner.mjs)

## Threat register

### B-01 — SPOOFING — CDP endpoint userinfo bypass

- **Asset:** A4, A6 | **Severity:** CRITICAL (mitigated)
- **Vector:** operator passes `--cdp-endpoint ws://localhost:9222@evil.com:9223`; a naive `startsWith('ws://localhost')` check would connect to evil.com.
- **Mitigation:** cdp.mjs connectCdp parses the URL after the ws/wss prefix check and rejects any `parsed.username` or `parsed.password` (fail-closed with redactUrl in the message); prefix check requires ws:// or wss:// on localhost/127.0.0.1 port. Circuit breaker tracks CDP connects under engine key 'cdp' (3 failures → OPEN, 60s cooldown).
- **Residual:** LOW — operator-opt-in flag only; fail-closed on malformed input.

### B-02 — SPOOFING — Proxy URL spoofing to internal host

- **Asset:** A2 | **Severity:** MEDIUM
- **Vector:** `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` or per-scrape proxy set to `http://169.254.169.254/` or `socks5://localhost:1080`, leaking pagehaul's egress position.
- **Mitigation:** assertProxyUrlSafe (ssrf.mjs) validates proxy URLs with `validateUrl(proxyUrl, { checkProtocol: false })` — socks4/socks5 allowed as schemes, but internal hosts still blocked via DNS + isBlocked(); DNS failure on proxy host = blocked proxy, fail closed.
- **Residual:** LOW — proxy is operator-supplied configuration; env compromise is out of scope (operator controls the machine).

### B-03 — SPOOFING / TAMPERING — Chromium launch flags spoofed via CHROMIUM_FLAGS

- **Asset:** A1, A3 | **Severity:** MEDIUM
- **Vector:** browser-launch.mjs `_flagsFromEnv()` returns `(process.env.CHROMIUM_FLAGS ?? '').split(/\s+/)` unvalidated (browser-launch.mjs:127). An operator-controlled env var can inject arbitrary Chromium flags (`--proxy-server`, `--disable-web-security`, `--no-sandbox`) into every launch. Firefox ignores `--proxy-server` (proxy bypass leak) — proxy is always passed via Playwright API proxy option in `_buildBrowserEngines`, never launchFlags.
- **Mitigation:** none in code beyond env being local operator configuration; CHROMIUM_FLAGS is never read from network input. `--proxy-server` is explicitly excluded from launchFlags by design note.
- **Residual:** MEDIUM — shared-host or container env compromise gives full renderer-control equivalent. Recommend allowlist or documented operator-boundary (see Recommendations).

### B-04 — TAMPERING — SSRF route interception bypassed by page-level route.continue()

- **Asset:** A2 | **Severity:** CRITICAL (mitigated)
- **Vector:** Playwright runs PAGE-level routes ahead of CONTEXT-level routes regardless of registration order (patchright types.d.ts:4054-4056). makeResourceBlocker in browser-extract.mjs:141 is registered page-level and historically ended in `route.continue()`, sending requests straight to the network so the context-level setupSsrfRoute never ran — every SSRF-blocked host reachable.
- **Mitigation:** context-level `setupSsrfRoute` ends in `route.continue()`; only the page-level `makeResourceBlocker` ends in `route.fallback()` (browser-extract.mjs:153). Page-level routes run ahead of context-level ones regardless of registration order, so any NEW page-level route added to extractFromContext must end in `fallback()`, never `continue()` — a page-level `continue()` bypasses `setupSsrfRoute` entirely. Reordering route() calls does NOT fix it; only the fallthrough chain does.
- **Residual:** LOW — regression risk if a future page-level route uses continue(); lock with a pin test (see Recommendations).

### B-05 — TAMPERING — Service Worker route-interception bypass

- **Asset:** A2, A5 | **Severity:** MEDIUM
- **Vector:** Service Workers intercept at the application layer before Playwright's `context.route()`, so a compromised target SW could rewrite responses after SSRF validation.
- **Mitigation:** `--disable-service-worker` is in CHROMIUM_BASE_FLAGS (browser-launch.mjs:49), eliminating the vector in session mode.
- **Residual:** LOW — if the runtime ever switches back to jsdom or the flag is dropped, the vector reopens; documented in hard rules.

### B-06 — TAMPERING — Warm-pool browser state bleed across scrapes

- **Asset:** A4, A5 | **Severity:** LOW
- **Vector:** a warm Chromium reused for the next scrape carries cookies, cache, storage, and scratch TMPDIR from the previous target.
- **Mitigation:** `_getWarmBrowser` removes the entry from `_warmPool` on retrieval (take-ownership, browser-pool.mjs:87) — two concurrent scrapes never share a browser; warm browsers are never returned to the pool on the error path (killed and untracked); per-request cookie jar `_jar: new Map()` in all MCP handlers; warm-pool TTL sweep (30s default, 15s force-kill interval) and immediate drain under memory pressure.
- **Residual:** LOW — TTL window (≤30s idle) and page cap (`_WARM_MAX_PAGES=50`) bound exposure.

### B-07 — REPUDIATION — No audit trail of scraped URLs

- **Asset:** A3 | **Severity:** LOW (by design)
- **Vector:** URLs (with API keys/tokens/PII in query strings and userinfo) are redacted in logs and errors, so operators cannot reconstruct what was scraped from pagehaul logs alone.
- **Mitigation:** redactUrl / redactUrlsInText at every sink (cli-utils.mjs formatCliError, [retry]/[auto]/[self-heal] log lines) — redaction is the deliberate security control; auditability is sacrificed by design.
- **Residual:** LOW — acceptable tradeoff; operators requiring audit must wrap pagehaul in their own logging layer. Not a bug.

### B-08 — INFORMATION DISCLOSURE — Raw URL embedded in transport error messages

- **Asset:** A3 | **Severity:** MEDIUM (mitigated)
- **Vector:** Playwright and undici embed the full request URL — query string and userinfo included — inside `err.message`. Interpolating err.message into a log or reason leaks secrets past any redaction applied to the caller's own url argument. Four raw sites previously shipped in scrape.mjs (×1) and serve.mjs (×3).
- **Mitigation:** universal sinks run redactUrlsInText over err.message before logging (formatCliError in cli-utils.mjs; per-module [retry]/[auto]/[self-heal] log lines). ssrfBlockedError redacts via redactUrl. Source-scan pin scans `src/lib/*.mjs` PLUS serve.mjs and scrape.mjs explicitly (coverage boundary was the earlier blind spot).
- **Residual:** LOW — pin is mutation-tested (planted bug → RED). New entry points must route errors through the universal sinks.

### B-09 — INFORMATION DISCLOSURE — Cross-user cookie / domain-intel leakage in server mode

- **Asset:** A4 | **Severity:** MEDIUM
- **Vector:** long-lived HTTP server shares domain-intel (strategy-advisor backoffs) across ALL requests — User A's backoff affects User B; a shared cookie jar would leak sessions across MCP clients.
- **Mitigation:** all six MCP tool handlers pass `_jar: new Map()` (per-request cookie isolation); `PAGEHAUL_COOKIE_JAR_ENABLE=0` disables the light-tier jar for multi-user isolation; cache disable via `PAGEHAUL_CACHE_DISABLE=1`. Domain-intel single-tenant is documented as v1 out of scope (self-healing store boundary: `_stored` view enters domain-intel, `_internal` raw never does).
- **Residual:** MEDIUM — server mode is single-tenant by design; multi-tenant isolation deferred to v2.

### B-10 — INFORMATION DISCLOSURE — Cached credentials in Chromium scratch / warm pool

- **Asset:** A4 | **Severity:** LOW
- **Vector:** Chromium user-data dir (scratch TMPDIR) persists cookies, cache, saved passwords between warm-pool reuses.
- **Mitigation:** scratch is bound to browser lifetime via `_bindSessionScratch` WeakMap and reaped in forceKillChromium's finally — the one chokepoint every warm-pool kill path routes through (TTL sweep, page-count cap, liveness-probe fail, duplicate retire, closeWarmPool, runner error path). Warm browser never returned to pool on error path.
- **Residual:** LOW — 30s TTL bounds idle retention; crash leaves scratch until next sweep (60s loss window on the analogous checkpoint pattern).

### B-11 — INFORMATION DISCLOSURE — Control chars / ANSI re-injected via XHR bodies

- **Asset:** A5 | **Severity:** LOW
- **Vector:** `--capture-xhr --format=json` re-inserts captured XHR bodies into JSON output; un-stripped C1/DEL/ANSI sequences would bypass formatOutput sanitization.
- **Mitigation:** cli-handlers.mjs strips control chars and ANSI escape sequences from XHR bodies before re-insertion; XHR capture is SSRF-validated, 50-response / 1MB body capped, fail-closed without content-length.
- **Residual:** LOW.

### B-12 — DENIAL OF SERVICE — Browser launch storm under memory pressure

- **Asset:** A1 | **Severity:** MEDIUM
- **Vector:** each Chromium launch ≈587MB RSS against a 2.7GB budget; concurrent scrapes (crawl, bulk, server) could OOM the host.
- **Mitigation:** `canAdmitBrowser()` admission hysteresis (90%/95% RSS admit block, drain at 85%); memory-pressure-skip records browser-tier learning with `penalize: false` (domain not failing, RAM is); graceful degradation — autoEscalate returns best HTTP-tier result instead of TIER_EXCEEDED; browser tiers get only 1 retry; warm-pool TTL sweep + immediate drain under pressure; normalizeTimeout 100ms floor / 120s clamp.
- **Residual:** MEDIUM — sustained pressure degrades to HTTP-only output; CLI has no out-of-process concurrency cap beyond admission hysteresis.

### B-13 — DENIAL OF SERVICE — Hung browser.close() stalls process exit

- **Asset:** A1 | **Severity:** LOW
- **Vector:** a Chromium that will not close keeps Node's event loop alive past single-scrape CLI completion (warm-pool TTL eviction only fires on the next `_getWarmBrowser` call, which never happens for a single scrape).
- **Mitigation:** forceKillChromium 5s timeout with SIGKILL fallback and process-group kill; scrape.mjs calls closeWarmPool() after stdout write and in the shutdown handler.
- **Residual:** LOW.

### B-14 — DENIAL OF SERVICE — Engine race timer keeps event loop alive

- **Asset:** A1 | **Severity:** LOW
- **Vector:** autoEscalate's per-race timer is not cleared on the fallback (returns-best-result) exit path, leaving a timer that blocks exit indefinitely.
- **Mitigation:** `clearTimeout(timer)` on EVERY exit path (success, error, and the fallback-returns-best-result path) — verified in tier-decision.mjs.
- **Residual:** LOW — depends on the pin holding; no test enforces every exit path.

### B-15 — DENIAL OF SERVICE — Watch mode tight scrape loop

- **Asset:** A1 | **Severity:** LOW
- **Vector:** `--interval=abc` (NaN), `--interval=0`, or bare `--interval` (true→1) launches Chromium on every tick.
- **Mitigation:** scrape.mjs watch interval validation — `Number.isFinite(rawInterval) && rawInterval >= 1000 ? rawInterval : WATCH_INTERVAL_DEFAULT` (300,000ms / 5 min).
- **Residual:** LOW.

### B-16 — DENIAL OF SERVICE — Unbounded crawl frontier / page size

- **Asset:** A1 | **Severity:** LOW
- **Vector:** a crawl target with endless links or enormous pages exhausts RAM/disk.
- **Mitigation:** crawl slices HTML to 500K before extraction (MAX_HTML_SIZE in crawl.mjs); checkpoint queue cap MAX_CHECKPOINT_QUEUE=20_000 and MAX_CHECKPOINT_FILE_SIZE hard byte cap; per-page normalized timeout; WAF-challenged pages skipped before link extraction.
- **Residual:** LOW.

### B-17 — ELEVATION OF PRIVILEGE — --no-sandbox renderer (Termux/Android mandatory)

- **Asset:** A1 | **Severity:** HIGH (platform constraint)
- **Vector:** `--no-sandbox` is mandatory on Android/Termux (no workaround — `_needsNoSandbox()`). A compromised renderer escapes to the host with the invoking user's privileges.
- **Mitigation:** `--no-sandbox` applied ONLY when `_needsNoSandbox()` detects Termux/Android (browser-launch.mjs:114-139); sandbox on by default everywhere else; `headless: true` on all launches; `Dockerfile.full` sets `CHROMIUM_FLAGS="--no-sandbox --disable-setuid-sandbox"` for the container path; stderr warning logged: "[pagehaul] WARNING: --no-sandbox active ... only browse trusted sites"; no `--no-sandbox` via CLI flag ever.
- **Residual:** HIGH on Termux/Android by design — the platform cannot run a sandboxed Chromium; acceptable only with the operator accepting renderer-compromise = host compromise on that device.

### B-18 — ELEVATION OF PRIVILEGE — Externally-owned CDP browser outside circuit breaker

- **Asset:** A1, A4 | **Severity:** LOW
- **Vector:** `--cdp-endpoint` connects to an operator-run Chromium; CDP browsers bypass the warm pool (externally owned, circuit breaker cannot kill them) and SSRF route interception is applied per context.
- **Mitigation:** connectCdp is localhost-only (ws/wss, 127.0.0.1), rejects userinfo, applies `_setupSsrfRoute` to every existing context plus `browser.on('context')` for later contexts, wraps route setup in try/catch with `browser.close()` before rethrow (no orphaned CDP connections), circuit-breaker-tracked under 'cdp' key, caFile is a guided error (no silent TLS bypass), wss://localhost allowed.
- **Residual:** LOW — operator-opt-in; external CDP browser is explicitly operator-controlled infrastructure.

### B-19 — ELEVATION OF PRIVILEGE — Orphaned Chromium keeps event loop / zombies

- **Asset:** A1 | **Severity:** LOW
- **Vector:** warm pool entry not cleaned on CLI exit leaves Chromium running.
- **Mitigation:** closeWarmPool() called after single-scrape CLI output and in shutdown handler; error-path browsers are killed and untracked, never returned to the pool.
- **Residual:** LOW.

## Mitigation coverage map

| Threat | Code location | Mitigation |
|---|---|---|
| B-01 | lib/cdp.mjs connectCdp | userinfo rejection + localhost-only + circuit breaker |
| B-02 | lib/ssrf.mjs assertProxyUrlSafe | proxy URL SSRF validation, fail-closed on DNS failure |
| B-03 | lib/browser-launch.mjs _flagsFromEnv | none (operator env boundary) — see Recommendations |
| B-04 | lib/browser-extract.mjs route.fallback | all routes end in fallback, never continue() |
| B-05 | lib/browser-launch.mjs CHROMIUM_BASE_FLAGS | --disable-service-worker |
| B-06 | lib/browser-pool.mjs _getWarmBrowser | take-ownership delete, TTL sweep, per-request _jar |
| B-07 | lib/ssrf.mjs redactUrl/redactUrlsInText | redaction by design |
| B-08 | lib/cli-utils.mjs formatCliError | redactUrlsInText at universal error sinks |
| B-09 | lib/mcp.mjs handlers (_jar: new Map()) | per-request cookie isolation; multi-tenant out of scope |
| B-10 | lib/browser-lifecycle.mjs forceKillChromium | scratch reaped on every kill path |
| B-11 | lib/cli-handlers.mjs XHR body sanitize | control-char + ANSI strip before JSON re-insert |
| B-12 | lib/browser-admission.mjs canAdmitBrowser | admission hysteresis + graceful degradation |
| B-13 | lib/browser-lifecycle.mjs + scrape.mjs | 5s SIGKILL fallback + closeWarmPool on exit |
| B-14 | lib/tier-decision.mjs autoEscalate | clearTimeout on all exit paths |
| B-15 | lib/scrape.mjs watch interval validation | >=1000ms floor, 5 min default |
| B-16 | lib/crawl.mjs MAX_HTML_SIZE / checkpoint caps | 500K slice, queue + file caps |
| B-17 | lib/browser-launch.mjs _needsNoSandbox | Termux-only, warning logged |
| B-18 | lib/cdp.mjs connectCdp | localhost-only, per-context SSRF route, breaker-tracked |
| B-19 | lib/scrape.mjs closeWarmPool | pool cleanup on CLI exit |

## Residual risk register

| ID | Severity | Residual risk |
|---|---|---|
| B-01 | LOW | operator-opt-in flag; fail-closed |
| B-02 | LOW | proxy is operator configuration |
| B-03 | MEDIUM | unvalidated CHROMIUM_FLAGS on compromised hosts |
| B-04 | LOW | regression risk on new page-level routes (pin test recommended) |
| B-05 | LOW | flag/runtime dependent |
| B-06 | LOW | ≤30s TTL, 50-page cap |
| B-07 | LOW | by-design tradeoff |
| B-08 | LOW | mutation-tested pin covers entry points |
| B-09 | MEDIUM | server mode single-tenant; multi-tenant v2 |
| B-10 | LOW | 30s TTL bounds idle retention |
| B-11 | LOW | sanitized at cli-handlers.mjs |
| B-12 | MEDIUM | degrades to HTTP-only; no CLI concurrency cap |
| B-13 | LOW | SIGKILL fallback + closeWarmPool |
| B-14 | LOW | pin-dependent, not tested |
| B-15 | LOW | interval validation |
| B-16 | LOW | size + queue caps |
| B-17 | HIGH | Termux/Android: renderer compromise = host compromise (no workaround) |
| B-18 | LOW | operator-controlled CDP infrastructure |
| B-19 | LOW | pool cleanup on exit |

## Recommendations

- **R1 (B-04):** Add a pin test that every page-level `route()` registration in extractFromContext ends in `route.fallback()`, never `route.continue()`; loop the sibling family (setupSsrfRoute + makeResourceBlocker + any future route).
- **R2 (B-03):** Either allowlist CHROMIUM_FLAGS entries or document the operator boundary explicitly (env compromise = renderer control) and add a startup warning when CHROMIUM_FLAGS is set.
- **R3 (B-09):** Defer multi-tenant isolation (per-client domain-intel / cookie jars) to v2; document single-tenant server mode in SECURITY.md.
- **R4 (B-14):** Add a test asserting autoEscalate clears its race timer on the best-result fallback path (currently untested).
- **R5:** Publish the Termux --no-sandbox blast radius in README/SECURITY.md with the "only browse trusted sites" wording; revisit if Termux gains user-namespace sandboxing.
- **R6 (B-08):** Re-run the redaction source-scan (entry points + lib/) on every change to src/ root files; the coverage boundary (lib/ vs src/) was the original blind spot.

## Assumptions / out of scope

- MCP prompt injection (tool-result framing, JSON-RPC defenses) is covered by SECURITY.md "MCP Content Framing", not here.
- SSRF for non-browser tiers (ultralight/light undici fetch) is covered by ssrf.mjs validateUrl and its own audit; browser-tier SSRF via route interception is B-04/B-05 here.
- XSS in output formats is covered by cheerio cleanHtml in format.mjs (DOMPurify removed under happy-dom).
- Supply chain (dep versions, install integrity) is out of scope for this model; the browser tier itself introduces no new runtime deps beyond patchright/patchright-core already in the 8 runtime deps.