<!-- GENERATED from .vault/CLAUDE.md — do not edit. Edit the vault, then run: node scripts/sync-docs.mjs -->
# CLAUDE.md — pagehaul

## Identity

Lightweight web scraper CLI for AI agents and servers. 4-tier auto-escalation (ultralight→light→balanced→heavy), LLM-friendly Markdown/HTML/JSON output. Runs on $5 VPS, laptop, or Android/Termux (2.7GB RAM min). 8 runtime npm dependencies, ~70-120MB idle RAM. MIT license.

## Architecture

Three entry points sharing one pipeline: CLI (`scrape.mjs`), HTTP (`serve.mjs`), MCP (`lib/mcp.mjs`). Business logic lives in `src/lib/`. Entry points dispatch to the shared tier engine. Shared constants in `src/lib/constants.mjs`. Config: CLI flags > `scrape.config.json` > `~/.scrape/config.json` > defaults.

```
CLI: scrape.sh → scrape.mjs → tier-decision.mjs → [Tier 0..3] → format.mjs → stdout
HTTP: serve.mjs → serve-handlers.mjs → [handleScrape|handleCrawl|handleExtract|handleMap] → shared pipeline
MCP: lib/mcp.mjs → JSON-RPC 2.0 over stdio → tools/call → shared pipeline
Shared constants: constants.mjs (MAX_HOPS, MAX_BODY_SIZE)
format.mjs → readability-worker.mjs (worker thread, 10s timeout)
```

## Hard Rules

- **SSRF**: All URL validation through `src/lib/ssrf.mjs`. Never bypass.
- **XSS**: HTML output MUST use cheerio `cleanHtml`. DOMPurify was removed (ineffective under happy-dom for core XSS vectors: `<script>`, `on*` handlers, `javascript:` URIs). **happy-dom constraint**: DOMPurify cannot strip these vectors under happy-dom — if the runtime ever switches back to jsdom, re-evaluate whether DOMPurify should be re-added as defense-in-depth.
- **No eval**: No `eval`, `Function`, or dynamic code execution.
- **Server bind**: Default 127.0.0.1. Never 0.0.0.0 without `--host`.
- **Memory**: 2.7GB RAM budget. No feature is worth OOM.
- **Deps**: No new npm dependencies without justification.
- **Pure npm package**: the shipped product must never require Python or any non-Node runtime. Optional pure-npm transports that fail loud when absent are fine. Benchmark-side competitor tooling (scrapling venv) is dev-only, never shipped.
- **Secrets**: No secrets in code — env vars only. Proxy credentials never in logs.
- **URL redaction**: All URLs in logs and error messages MUST use `redactUrl` from `src/lib/ssrf.mjs`. Never log raw URLs — they may contain API keys, tokens, or PII in query strings or userinfo.
- **SPDX headers**: Every new source file MUST include `// SPDX-License-Identifier: MIT` as its first line. All existing source files already have this header.
- **Publish guard**: Before any `git add .` or `git commit`, run `node scripts/detect-private.mjs --staged` to verify no private content is staged. The pre-commit hook runs this automatically, but verify manually before force-adding (`git add -f`) anything.


## Trust Tiers & Anti-Regression Rules (MANDATORY)

Observed failure modes this section prevents: stale TODO → redone work; stale report → re-fixing fixed bugs; doc-contradicts-code → agent deletes working code (near-miss: undici DNS pin deleted on a doc's word).

**Trust tiers — what is authority, what is evidence:**
1. **Code + passing tests** — the only authority. When any doc disagrees with code, code wins. Flag the contradiction; never act on the doc alone.
2. **Live verification (`rg`, `node`, `npm test`)** — how claims are checked before being trusted. A 30-second grep beats a 30-minute regression hunt.
3. **`.vault/CLAUDE.md` + `.vault/AGENTS.md`** (this file pair) — config authority, kept live-derived where numbered.
4. **Dated reports/plans in `.vault/reports/`, `.vault/plans/`** — evidence of what was true on their date. Never authority. `.vault/*/archive/` contents are history — read for context, never as requirements.
   - `.vault/research/2026-11-06-compliance-architecture-report.md` — compliance architecture instruction report (ingested 2026-11-06)
5. **TODO.md** — a queue of candidates, not a backlog of truth. Every unchecked item must be verified not-already-done (`rg` the codebase) before starting.

**Rules that bind every session:**
- **Verify before act**: before fixing/deleting anything a doc claims, `rg` for callers/existence first. Never delete "dead" code on a doc claim alone.
- **Pin-test convention (family-parametrized)**: every bug fix or gotcha lands with a behavioral pin test (import the real module, assert the behavior, `// why:` comment explaining the regression it prevents). Pattern: `src/tests/dns-order.test.mjs`. A fix without a pin test is half-landed — the next refactor re-breaks it silently.
  **Family rule (council 2026-09-10, campaign v3)**: the pin must loop the SIBLING FAMILY, not the one reported call-site — pinning `fetchLight` while `fetchUltraLight` leaks (V1), or one robots.mjs fetch site while two siblings stay bare (V4), ships the same bug again through the sibling. Loop the family in the test (`for (const impl of [...])` / `CASES` array). When `mock.module` is unavailable (Node <24.17), pins must be mock-free: exercise the real error shapes (hang servers, flushed-partial-body routes, `.invalid` TLDs) instead. (Corrected 2026-10-03: this line previously added "this box runs 24.16, so hasMockModule is false" — FALSE. Under `npm test` `hasMockModule` is TRUE on this box; see the hasMockModule bullet below. The mock-free pins were still right choice, but the stated reason was wrong, and the same false claim in `scrape-dispatch.test.mjs` left three `runBatch` tests with empty bodies and no assertions for an unknown period.) Patterns: `src/tests/fetch-abort-timeout.test.mjs` (family loop), `src/tests/challenge-fixtures.test.mjs` (recorded fixtures), `src/tests/robots-fetch-path.test.mjs` (CASES array).
- **Counts are live-derived**: test counts in docs are derived from the suite at write time. `src/tests/docs-drift.test.mjs` (the canary) enforces the ±10% band, vault→root shadow sync, path existence, and TODO freshness at every `npm test` — when it fails RED, update the docs (after verifying the code), don't loosen the band.
- **Root CLAUDE.md/AGENTS.md are generated** — edits there get clobbered by the next `node scripts/sync-docs.mjs`. Always edit `.vault/`, then sync.

## Git Workflow (MANDATORY)

Agents MUST follow these rules for all git operations. No exceptions.

### Branching
- **NEVER commit to `main` directly.** Always create a feature branch first.
- Branch naming: `git checkout -b <type>/<slug>`
- Valid prefixes (closed list): `feat/`, `fix/`, `refactor/`, `docs/`, `chore/`, `perf/`, `test/`, `ci/` — `test/`, never `testing/`
- Slug rules: outcome-oriented kebab-case describing the change's result (`fix/dns-rebinding-pin`, `feat/proxy-support`), not phases/metas (`feat/phase2-worldclass-oss`, `fix/audit-remediation` — vague slugs are legal under any scheme; discipline is the rule)
- Issue number appends when one exists (`fix/123-dns-pin`); never mandatory — pre-issue work must never be blocked on a format
- Multi-commit campaigns allowed: `test/real-world-v3-campaign` shape (scope name carries the info)
- **No branch-name lint, ever** — not in the pre-commit hook, not in CI. Verified against 11 flagship OSS repos (2026-09-11 research): zero enforce or document contributor branch names; a hard name-block trains `--no-verify` habit which silently disables the load-bearing main-commit guard. Conventional commits carry the discipline; branch names are scaffolding deleted at merge.
- **Delete the branch after merge** — locally always; on GitHub, enable auto-delete head branches at publish (see CONTRIBUTING publish checklist)
- **Never pipe `git branch` porcelain output into deletion.** `git branch` pads non-current refs with two leading spaces — a grep exclusion can silently miss `  main` and an approved cleanup batch deletes it (incident 2026-09-11: exactly this). Enumerate branch names explicitly, or script with `git for-each-ref --format='%(refname:short)'`. The `.githooks/reference-transaction` hook (blocks `refs/heads/main`/`master` deletion, prepared-state abort) is the structural backstop — never route around it; the escape hatch (`git -c core.hooksPath=/dev/null`) is maintainer-only.
- Example: `git checkout -b feat/proxy-support` or `fix/ssrf-ipv6-bypass`
- **Pre-commit hook enforces this** — commits to `main`/`master` are blocked by `.githooks/pre-commit` via `git symbolic-ref`

### Commits
- Use conventional commits: `<type>(<scope>): <description>`
- One logical change per commit. Never mix unrelated changes.
- Run tests before committing: `cd src && npm test`
- Never use `git add .` — stage files explicitly with `git add <file>` or `git add -p`

### Pushing
- **NEVER push without explicit user approval.** Always ask first.
- **NEVER force push** (`--force`, `-f`) — this rewrites published history.
- **NEVER push to `main` directly** — push feature branches only.

### Merging
- When work is complete: push the feature branch, then ask the user to create a PR or merge.
- **Only merge to `main` when the user explicitly asks.** Default is PR workflow.
- After merge, delete the feature branch locally and remotely.

### User Override
- If the user explicitly says "commit to main" or "push to main", that overrides the default branch rule.
- If the user says "just commit" without specifying a branch, create a feature branch.
- The user is always the final authority.

## Commands

```bash
cd src && npm test                    # Lint + format + ~2,145 it() calls across 242 test files (add PAGEHAUL_E2E=1 for +6 E2E)
cd src && npx eslint lib/ serve.mjs scrape.mjs
cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore
node src/scrape.mjs scrape https://httpbin.org/html --tier=ultralight  # Smoke test
pagehaul session-sweep                             # Clean up expired/excess sessions
pagehaul session-list                              # List session directories
```

## Critical Gotchas
- `happy-dom` replaces jsdom — DOMPurify does **not** work under it, and the degradation is broader than `<script>`. Measured 2026-10-05 against dompurify 3.4.13 AND 3.4.16 (byte-identical both): `<script>` tags survive, and so do `on*` handlers (`<img onerror=...>` is kept) and `javascript:` URIs (`<a href="javascript:x">` is kept). `onclick` IS stripped. cheerio `cleanHtml` strips `<script>, <style>, <noscript>, <iframe>, <object>, <embed>` tags plus `on*` handlers and `javascript:` URIs — so `cleanHtml`, not DOMPurify, is what actually removes those under happy-dom. **DOMPurify has been removed** (saves ~100KB, eliminates confusion). **happy-dom constraint**: If the runtime ever switches back to jsdom, re-evaluate whether DOMPurify should be re-added as defense-in-depth. The load-bearing layer for `--format=html` is cheerio `cleanHtml`.
- `--no-sandbox` is mandatory on Android/Termux (no workaround).
- MCP server runs over **stdio only** — no HTTP port, no network listener.
- impit proxy fallback: retry without proxy on failure (dual try/catch). Errors throw original proxy error.
- SSRF validation runs on **every** link before BFS queue entry AND filters blocked URLs from yielded links.
- **redactUrl** lives in `ssrf.mjs`, not locally. All entry points import it from there. Never define ad-hoc URL redaction in entry points.
- **Error messages need `redactUrlsInText`, not `redactUrl`**: a transport error (`page.goto`, undici `fetch`) embeds the whole request URL inside `err.message` — query string and userinfo included. Redacting your own `url` argument does nothing for the part appended after the em dash. The universal sinks are `formatCliError` in `cli-utils.mjs` (every CLI error, 4 callers) and the per-module `[retry]`/`[auto]`/`[self-heal]` log lines. Pin: `src/tests/redact-urls-in-text.test.mjs`.
- **`_URL_IN_TEXT` terminators must be "cannot appear in a URL", never "looks like punctuation"**: the class used to stop at `{}|\\^[]`, so `https://host/?x=]&token=SECRET` matched only `https://host/?x=]` and left `&token=SECRET` bare — the guard itself was the leak. Those five characters can never appear unencoded in a path or query, so terminating on them bought nothing while truncating *before* the secret. The shipped class stops only at whitespace, quotes, backtick, `<`, `>`. Found by the automated security review; confirmed by reproduction (all 5 shapes leaked) before fixing. Pinned by the "does not truncate at characters that cannot appear in a URL" test.
- **A scan pin must cover the ENTRY POINTS, not just `lib/`**: the redaction scan read `src/lib/*.mjs` only, so 4 raw sites shipped in `scrape.mjs` (x1) and `serve.mjs` (x3 — unhandled handler, session sweep, fatal). Both are at `src/` root, one directory up from the scanned glob. The pin now scans `lib/*.mjs` PLUS `serve.mjs` and `scrape.mjs` explicitly. This is the family rule biting at directory granularity: the guard's own coverage boundary was the blind spot.
- **A source-scan pin is decorative until proven able to fail**: two earlier versions of the redaction scan passed green while 13 real sites shipped unredacted — worse than no pin, because it manufactures confidence. Three failure shapes, all mutation-proven, none to reintroduce: (1) *sink detection* — asking "is this line a sink?" via a regex missed `log.error(`, `_browserLog.error(`, `logError(`; invert to "flag any error-message interpolation lacking redaction" and let absence of the guard speak. (2) *line matching* — prettier wraps a call across lines, so sink and payload land on different lines; read a window. (3) *window-scoped redaction* — a redaction 10 lines away silently masks a bare interpolation; scope detection to the token (inline `redactUrlsInText(err.message)` or an assignment `const msg = redactUrlsInText(...)` on that name), never "is the word present nearby". Before trusting any new pin, plant the bug and confirm RED.
- **Shared helpers** (import from canonical locations): `ssrfBlockedError` in `ssrf.mjs`, `validateTierHint` in `tier-decision.mjs`, `normalizeCrawlParams` in `crawl.mjs`, `followRedirects` in `fetch.mjs`, `createSemaphore` in `serve-helpers.mjs` (used for both scrape + crawl concurrency), `forceKillChromium` in `browser.mjs`, `closeWarmPool` in `browser.mjs`, `extractDomain` in `url-utils.mjs`.
- **Proxy via API, not CLI flag**: `--proxy-server` CLI flag only works for Chromium — Firefox ignores it, causing proxy bypass (security leak). Proxy is always passed via Playwright API's `proxy` option in `_buildBrowserEngines`. Never add `--proxy-server` to `launchFlags`.
- **`headless: true` everywhere**: All launches (Chromium + Firefox, launch + persistent context) use `headless: true`. `_captureScreenshot` wraps `page.screenshot` in try/catch — failures log to stderr and continue.
- **Firefox fallback**: When Chromium is the selected browser, Firefox is appended as a fallback engine. Circuit breaker iterates engines in order — Firefox activates only when Chromium fails entirely. Firefox has `stealth: false` (patchright anti-detection is Chromium-only).
- **Retry counts**: HTTP tiers (ultralight/light) get 2 retries (fast, cheap). Browser tiers (balanced/heavy) get 1 retry (each launches Chromium ~200MB).
- **Test mocking**: tests mock dependencies via `mock.module()` registered BEFORE dynamic import (see `tests/engine.test.mjs`, `tests/serve.test.mjs` — both gated on `hasMockModule` for Node <22). `mock.module` must run before the dynamic import of the module under test. Injection seams that exist: `_fetch = globalThis.fetch` in `llm-client.mjs` (callLlm), `_jar` opts. Don't invent call-time mock checks — they don't exist in `tier-decision.mjs`/`extract.mjs`.
- **Session cleanup**: `session.mjs` handles TTL-based sweep + LRU eviction. `markSessionActive`/`markSessionInactive` prevent deletion of sessions held by Chromium. Server sweep is opt-in (`PAGEHAUL_SESSION_SWEEP_ENABLE=1`). Env vars: `PAGEHAUL_SESSION_TTL_HOURS`, `PAGEHAUL_SESSION_MAX`, `PAGEHAUL_SESSION_SWEEP_DISABLE`, `PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT`.
- **`formatOutput` is async**: Returns `Promise<string>`. All callers must `await` it. `extractReadable` dispatches to a worker thread (`readability-worker.mjs`) with 10s hard timeout — kills the thread, not just rejects a promise. Worker is `unref()`ed to not keep the event loop alive. New modules should follow the call-time mock check pattern for testability.
- **`--test-force-exit`**: The test runner uses `--test-force-exit` to prevent the worker thread from keeping Node.js alive after tests complete. If adding new worker threads, ensure they are `unref()`ed.
- **Format validation before fetch**: `scrapeUrl` validates `format` and `tier` arguments before making any network calls — fail-fast prevents wasting fetch + browser resources on invalid input.
- **Cookie jar toggle**: `PAGEHAUL_COOKIE_JAR_ENABLE=0` disables the light-tier cookie jar entirely for multi-user server isolation. Default: enabled.
- **Chromium version logging**: Logs to stderr only (not stdout) to avoid corrupting CLI JSON output and MCP JSON-RPC. First-launch only.
- **Warm-pool take-ownership**: `_getWarmBrowser` removes the entry from `_warmPool` on retrieval — two concurrent scrapes must never share the same browser. Browser-tier admission gated on `canAdmitBrowser()` hysteresis (90%/95% RSS, recover at 85%). Never return a warm browser to the pool on error path (kill it, untrack it).
- **Warm-pool cleanup on CLI exit**: `closeWarmPool()` must be called after single-scrape CLI output to prevent orphaned Chromium processes from keeping Node's event loop alive. The 30s TTL eviction in `_warmPool` only fires on the next `_getWarmBrowser` call — which never happens for a single scrape. `scrape.mjs` calls `closeWarmPool()` after stdout write and in the shutdown handler. Batch mode (`closeBrowserPool`) and server mode are unaffected.
- **Crawl is best-first, not BFS**: `crawl.mjs` uses a priority-scored frontier (`scoreUrl`), not a plain queue. URLs are scored by keyword overlap (40%), path depth (30%), and domain authority (30%). See the separate heap gotcha below for the data structure.
- **Adaptive relocation threshold**: `adaptiveRelocate` in `extract.mjs` uses `_SIMILARITY_THRESHOLD = 0.4`. Below this, the match is too weak to trust. Adjust with caution — too low causes false positives on unrelated elements.
- **`--selector` multi-match**: `format.mjs` uses `.map((_, el) => $(el).html()).get().join('')` to concatenate all matched elements. Previously `.html()` returned only the first match — fixed. Warns on zero matches.
- **`--format=citation`**: Citation-style markdown — rewrites `[text](url)` → `text⟨n⟩` with a deduplicated `## References` footer. Token-efficient for LLM consumers.
- **Content pruning fallback**: `formatMarkdown` in `format.mjs` strips nav/footer/aside before Readability. If result is empty (<50 chars), re-derives without pruning — over-aggressive protection.
- **Ad-blocklist: pagehaul ships NO bundled domain list**: `ad-blocklist.mjs` — `isTrackerDomain` is a plain hosts-file matcher, O(depth) suffix matching, fed by `PAGEHAUL_BLOCKLIST_FILE=/path/to/hosts`. **Off by default**; neither that var nor `PAGEHAUL_AD_BLOCK_DISABLE=1` set means blocking is simply off, which is not an error. The previously vendored 16k-domain JSON was REMOVED — it carried no author, URL or licence, and the generator discarded every `#` comment, which is exactly where upstream attribution lives. Redistribution was the problem, not the parsing. `scripts/build-blocklist.mjs` exists as a what-would-change reporter (FL-46): it fetches, diffs, and REPORTS domain counts but writes NOTHING — the loader reads `PAGEHAUL_BLOCKLIST_FILE`. Pin: `src/tests/ad-blocklist.test.mjs`.
- **XHR capture**: `xhr-capture.mjs` — captures XHR/fetch responses during browser-tier scraping. Uses accumulator pattern (`opts.xhrResults = []`) to preserve `autoEscalate`'s string-return contract. 50-response cap, 1MB total body limit (Buffer.byteLength). Fail-closed: skips capture when content-length header is absent (chunked encoding). SSRF-validated URLs. Results appended to JSON output only (--capture-xhr flag). File written before --out file write to keep output paths consistent.
- **Stealth scripts**: `stealth.mjs` — extracted from browser.mjs. Canvas noise, WebGL fingerprint randomization, AudioContext noise, navigator.platform/hardwareConcurrency spoofing. Injected via `page.addInitScript`.
- **Lazy turndown**: `format.mjs` uses `_getTurndown()` + `_getTurndownInstance()` for lazy loading. Rules (stripDataUri, stripDangerousUri) configured lazily on first use. ~100KB saved on import.
- **Adaptive proxy**: `createRotator` supports `strategy: 'adaptive'` — EMA latency tracking (α=0.3), prefers fastest proxy after all proxies have at least one sample. `recordTiming(proxy, ms)` in runBatch per-URL finally block. Unknown strategies now throw (fail-fast).
- **`_stripControlChars` excludes `\x09` (tab) and `\x0a` (newline)**: The regex intentionally skips these — tab is valid in markdown tables, newline is structural. Only strip control chars that are never legitimate in output: `\x00-\x08`, `\x0b-\x0c`, `\x0e-\x1f`, `\x7f-\x9f`. Match `cli-utils.mjs:_sanitizeControlChars` range for consistency.
- **ANSI strip covers all sequence types**: `_ANSI_REGEX` in `format.mjs` strips CSI (`ESC [`), OSC (`ESC ]`), DCS (`ESC P`), APC (`ESC _`), PM (`ESC ^`), and SS2/SS3 (`ESC N/O`). Not just CSI — OSC/DCS/APC can inject terminal links and hyperlinks.
- **DNS_LOOKUP_FAILED throws**: `validateUrl` in `ssrf.mjs` throws `PagehaulError(DNS_LOOKUP_FAILED, ...)` for DNS failures instead of returning `false`. All callers must wrap in try/catch — treat DNS failures as blocked. Callers: `crawl.mjs` (3), `fetch-light.mjs` (1), `fetch-ultralight.mjs` (1), `serve-handlers.mjs` (2), `scrape.mjs` (1), `mcp.mjs` (2 — scrape + map). Sitemap loops should catch per-URL and skip individual DNS failures.
- **resolveTier suffix returns value, not key**: `tierHint[matchKey]` not `matchKey`. The `find()` returns the key; returning it (e.g., `'example.com'`) instead of the value (e.g., `'balanced'`) causes silent fallback to tier 0.
- **SSRF bypass requires unset or dev/test NODE_ENV**: `PAGEHAUL_SSRF_BYPASS=1` blocked when `NODE_ENV` is `production` or custom. Unset `NODE_ENV` (local dev) allowed. Integration tests rely on this. **Placement critical**: bypass check must be OUTSIDE `validateUrl`'s try/catch — the throw for blocked envs is swallowed by the fail-closed catch if placed inside.
- **normalizeTimeout**: `constants.mjs` exports `normalizeTimeout(v, fallback)` — 100ms floor, 120s clamp, falls back to 15s. Applied at the shared chokepoints: `scrapeUrl` fetch opts (single scrapes), `crawl` per-page fetches, and HTTP `parseScrapeQuery`. Passing an already-normalized value is idempotent.
- **Crawl frontier is a binary heap**: `crawl.mjs` uses inline `_heapPush`/`_heapPop` for O(n log n). Don't `.sort()` the frontier — use `_heapPop`/`_heapPush`.
- **Crawl integrity (council follow-ups)**: (1) `crawl()` fail-closes on invalid `tier` strings — `INVALID_TIER` throw instead of silently skipping the `Math.min` cap (which escalated to heavy). (2) WAF-challenged pages are actually skipped: `detectWaf(html)?.detected` → `pagesSkipped++` + `continue` BEFORE link extraction — challenge links never pollute the frontier and consumers never receive challenge HTML. (3) `crawl()` accepts `timeout` (normalized) and threads it into every page fetch.
- **Outcome gate is format-aware**: `assessFinalOutput` in `tier-decision.mjs` scores the format-aware payload via `_gatePayload` — JSON output scores the parsed `content` field, HTML output scores tag-stripped text, everything else scores raw. Without this, `--format=json`'s envelope chars (>50 regardless of content) masked identical failures, so exit code depended on output format. Gate is called at 4 chokepoints: `scrapeUrl`, `autoEscalate`, `extractStructured` pre-transform, CLI handler post-format.
- **ProxyAgent LRU**: `fetch.mjs` caches undici `ProxyAgent`s per proxy URL (max 5, evict-oldest with `.close()`). Never construct a per-request `new ProxyAgent()` — it creates a connection pool that is never closed and leaks across long crawl/server runs.
- **Checkpoint queue cap**: `MAX_CHECKPOINT_QUEUE = 20_000`. `MAX_CHECKPOINT_FILE_SIZE` is the hard byte limit. Prevents 30MB+ checkpoint files.
- **Warm pool sweep**: 15s `setInterval` force-kills warm entries past TTL. Under memory pressure, warm pool drained immediately.
- **Graceful degradation**: `autoEscalate` returns best HTTP-tier result under memory pressure instead of throwing `TIER_EXCEEDED`.
- **Citation code block protection**: `formatCitation` splits on code boundaries before link rewriting. Code segments pass through untouched.
- **MCP cookie isolation**: All MCP tool handlers (scrape, crawl, extract, map, watch, bulk_scrape) pass `_jar: new Map()` for per-request cookie isolation. Without this, concurrent MCP clients share cookies across requests — a cross-user data leakage vector. `mcp.mjs` map handler also wraps `validateUrl` per-URL in the sitemap loop to prevent one DNS failure from aborting the entire response.
- **Circuit breaker abort detection**: `isAbort` in `browser.mjs` checks only `raceSignal?.aborted` and `err.name === 'AbortError'`. Bare `/Target closed/i` regex was removed — it misclassified memory-pressure kills (Chromium OOM) as intentional aborts, preventing the circuit breaker from tracking real infrastructure failures.
- **WAF 403/429 escalation**: `autoEscalate` in `tier-decision.mjs` detects HTTP 403/429 in `err.message` and jumps directly to browser tier (`balanced`), skipping remaining HTTP tiers that would also be blocked. The `idx = browserIdx - 1` + `continue` pattern is correct because the for-loop post-increment fires on `continue`. The `tier !== 'balanced' && tier !== 'heavy'` guard prevents infinite loops.
- **Checkpoint lifecycle**: Checkpoint is now saved at crawl completion (after the while loop in `crawl.mjs`). Deletion is gated behind `--checkpoint-cleanup` flag (default: keep for resume). Previously checkpoints were always deleted on success — this broke the resume/verification contract.
- **Single-scrape throttle skip**: CLI, HTTP, and MCP single-scrape paths all set `skipThrottle: true`. Throttle only matters for crawl politeness (multiple same-domain requests), not individual scrapes. The forwarding chain: entry point → `scrapeUrl` opts → `fetchOpts` → `autoEscalate`/`TIER_FETCH` → `_fetchLightImpl` → `throttleRequest`.
- **Watch mode: single-shot for MCP and HTTP, loop for CLI**: MCP `watch` tool checks once and returns `{changed, hash, previousHash, diff, timestamp}`. HTTP `GET /watch?url=...&selector=...` is ALSO single-shot — one check per request, call repeatedly at the desired interval (serve-handlers.mjs:697; campaign-v4 parity row: 2nd call returns `changed:false` against the stored hash). Only the CLI `pagehaul watch <url> --interval=5m` runs the loop. Hash store is per-URL under `~/.pagehaul/watch/` (default), overridable via `PAGEHAUL_WATCH_HASH_DIR` — lazy accessor, not a hardcoded const (fixed v4 T13, `02de1dd`; the earlier "env var is dead" note was stale).
- **CDP connection is localhost-only**: `connectCdp` in `cdp.mjs` rejects non-localhost endpoints. CDP connections bypass the warm pool — externally-owned browsers can't be killed by the circuit breaker. SSRF route interception is applied to every context. Do NOT add CDP browsers to `_warmPool`.
- **MCP hostile JSON-RPC defense**: `mcp.mjs` rejects non-object messages (null, arrays, strings) after `JSON.parse` with `-32600 Invalid Request`. `Object.hasOwn` is used for tool dispatch instead of `obj[name]` to prevent `__proto__`/`constructor` lookup. `handleRequest` is wrapped in try/catch returning `-32603 Internal error` on unhandled exceptions. All error responses use `msg?.id ?? null` per JSON-RPC 2.0 spec.
- **MCP tool-result content framing**: MCP tool results wrap scraped content in `[BEGIN-<nonce>] UNTRUSTED EXTERNAL DATA\n<content>\n--END-<nonce>--` (mcp.mjs:449; per-call nonce prevents forged frame boundaries across scrapes). Deliberate prompt-injection defense — the frame gives LLM agents a clear boundary between tool output and external data. Consumer consequence (v4 OC2): MCP result oracles must match BARE-WORD substrings only — results are `JSON.stringify`'d, so quoted substrings never match the file bytes.
- **Service Worker route interception bypass**: `--disable-service-worker` is in `CHROMIUM_BASE_FLAGS` in `browser.mjs`. Service Workers intercept at application layer before Playwright's `context.route()` — disabling eliminates this bypass vector in session mode.
- **CDP endpoint userinfo validation**: `connectCdp` in `cdp.mjs` parses the endpoint URL after the `ws://` prefix check. Rejects any URL with `parsed.username` or `parsed.password` — prevents `ws://localhost:9222@evil.com:9223` userinfo bypass.
- **XHR body sanitization**: `cli-handlers.mjs` strips control chars and ANSI escape sequences from XHR bodies before re-insertion into JSON output. Without this, `--capture-xhr --format=json` would reintroduce C1/DEL/ANSI characters that `formatOutput` had sanitized.
- **Null JSON-LD guard**: `extractMetadataFrom$` in `format.mjs` checks `v !== null && typeof v === 'object'` after `JSON.parse` on `<script type="application/ld+json">` content. Prevents TypeError crash on `null` JSON-LD during `--metadata` crawl.
- **DoH is opt-in only**: `PAGEHAUL_DNS_OVER_HTTPS=1` enables DNS-over-HTTPS. Resolves ALL addresses via DoH, passes through `isBlocked()`, populates `DNS_CACHE`. DoH endpoint IP is pre-resolved via system DNS (public IPs, safe to pin). Do NOT make DoH the default.
- **Pause/resume uses `_watchState` shared object**: `crawl.mjs` lifts crawl state (`frontier`, `visited`, `results`) to a shared mutable object. SIGINT handler in `scrape.mjs` calls `saveActiveCheckpoint()` which reads `_watchState` and saves via `saveCheckpoint()`. Generator clears `_watchState._active` on completion.
- **Bulk scrape: sequential, not parallel**: `bulkScrape` in `bulk.mjs` processes URLs sequentially with a 2-slot semaphore. Per-URL `_jar: new Map()` for cookie isolation. `skipThrottle: false` (crawl-like, must throttle). MAX_BULK_URLS = 5, MAX_BULK_TIMEOUT_MS = 120,000. `sem.withLock()` resolves to a release function, not `withLock` callback.
- **Watch interval validation**: `scrape.mjs` uses `Number.isFinite(rawInterval) && rawInterval >= 1000 ? rawInterval : WATCH_INTERVAL_DEFAULT`. Without this, `--interval=abc` (NaN), `--interval=0`, or bare `--interval` (true→1) creates a tight scrape loop launching Chromium on every tick. `WATCH_INTERVAL_DEFAULT` is 300,000ms (5 min).
- **Timeout forwarding through scrapeUrl**: `scrapeUrl` in `scrape.mjs` destructures and forwards `timeout` into `fetchOpts`. Without this, `--timeout` on watch/bulk paths was silently dropped — hung targets kept each poll alive indefinitely.
- **Watch tier/proxy forwarding**: `watchLoop` → `watchUrl` → `scrapeUrl` forwards `tier` and `proxy`. Watch previously hardcoded `tier: 'auto'` with no proxy path — users on proxied networks got silently wrong behavior.
- **CDP browser cleanup on SSRF route failure**: `connectCdp` in `cdp.mjs` wraps `_setupSsrfRoute` in try/catch and calls `browser.close()` before rethrowing. Without this, a failed route setup orphaned the CDP connection — not tracked by warm pool, so circuit breaker couldn't recover it.
- **--cdp-endpoint wiring**: `cli-handlers.mjs` `buildScrapeOpts` passes `cdpEndpoint` to `runScrape`. When set, bypasses the normal tier system and connects via `connectCdp` → `extractFromContext` → `cdp.close()`. Previously the flag was advertised but completely dead.
- **CAPTCHA token service uses POST bodies (Phase 0.2)**: 2captcha-style requests are POST form-encoded (`in.php` submit, `res.php` poll) — the API key travels in the body, never the query string (proxies and TLS terminators log the URL line). Without `PAGEHAUL_CAPTCHA_KEY`, every solver returns `{success:false, reason}` naming the env var — solvers never silently skip. Pin: `src/tests/captcha-solver.test.mjs` asserts key in body + never in query.
- **CDP SSRF route covers future contexts (Phase 0.3)**: `connectCdp` awaits `_setupSsrfRoute` on every existing context AND registers `browser.on('context', ...)` for contexts created after connect (runScrape's fallback `newContext()`). The handler is fire-and-forget — never `close()` an externally-owned browser from it. The explicit awaited loop is still required: existing contexts' 'context' events fired during `connectOverCDP` init, so the handler never sees them.
- **CDP connects are circuit-breaker-tracked (Phase 0.3)**: `connectCdp` registers under engine key `'cdp'`, reusing browser.mjs's `_checkCircuitBreaker`/`_recordBrowserFailure`/`_recordBrowserSuccess` exports — 3 dead-endpoint connects → OPEN, 60s cooldown, guided error on the 4th. The breaker tracks CONNECT attempts only; a route-setup failure after a successful connect doesn't trip it (the endpoint is healthy). Test files with multiple failed-connect tests need a top-level `afterEach` breaker wipe or test order leaves the breaker OPEN for later tests.
- **--cdp-ca-file is a guided error, not a runtime option (Phase 0.3)**: patchright's `connectOverCDP` accepts no CA option, and Node's TLS root store is boot-time-only — setting `NODE_EXTRA_CA_CERTS` at runtime is a verified no-op (rootCertificates stayed 145). The flag throws `CDP_ENDPOINT` pointing at `NODE_EXTRA_CA_CERTS=<file>` before launch instead of silently ignoring. `wss://localhost` endpoints ARE allowed (TLS-terminated CDP behind publicly-trusted certs).
- **Watch signal handling**: `watchLoop` in `watch.mjs` listens for SIGINT, SIGTERM, and SIGHUP. Without this, SIGTERM/SIGHUP left the setInterval running until the 10s force-exit timer.
- **Atomic hash writes in watch**: `saveHash` in `watch.mjs` writes to a `.tmp` file then renames. Prevents interleaved/corrupted reads from concurrent watch processes on the same URL.
- **Engine race timer hang**: `autoEscalate` in `tier-decision.mjs` must `clearTimeout(timer)` on EVERY exit path (success, error, and the fallback-returns-best-result path). Missing the fallback path leaves a timer that keeps the event loop alive indefinitely. PR1 fix.
- **waitUntil null-coalesce**: `extractFromContext` in `browser.mjs` uses `opts.waitUntil ?? 'domcontentloaded'` — NOT `||`. Config.mjs defaults `waitUntil` to `null`. `??` correctly falls through `null` to `'domcontentloaded'`. Using `||` would overwrite a valid `''` value (Playwright: wait for no event). PR2 fix.
- **MCP JSON-RPC safeId**: `mcp.mjs` uses `safeId(msg)` instead of `msg?.id` for JSON-RPC responses. `msg.id` can be any type (string, number, array, object). JSON-RPC 2.0 spec allows string, number, or null IDs. `safeId` passes through finite numbers and strings (capped at 100 chars), returns `null` for everything else. Without this, array/object ids break the response contract. PR3 fix.
- **Scheme-less URL normalization**: `scrapeUrl` in `lib/scrape.mjs` uses inline regex `/^[a-z][a-z0-9+.-]*:\/\//i` to detect scheme-less URLs, then prepends `http://`. This covers all 3 entry points (CLI, HTTP, MCP) since they all route through `scrapeUrl`. Without this, `httpbin.org/html` passed to `new URL()` throws Invalid URL. PR4 fix.
- **IPv4-first DNS**: All 3 entry points (`scrape.mjs`, `serve.mjs`, `lib/mcp.mjs`) call `dns.setDefaultResultOrder('ipv4first')` at startup. Without this, IPv6-capable hosts may resolve to `::1` which bypasses `127.0.0.1`-based SSRF checks. PR4 fix.
- **HTTP endpoint timeout wiring**: `serve-handlers.mjs` `handleScrape` passes `timeout` from query params into `scrapeUrl` opts. Without this, `--timeout` was silently ignored on the HTTP endpoint — targets that responded slowly but eventually hung the request indefinitely. PR4 fix.
- **Truncation marker**: `format.mjs` `extractReadable` appends `'\n\n[Content truncated at 1MB — full source exceeds limit]'` to both `textContent` and `content` when the 1MB gate is hit. LLM consumers must be told content is incomplete — without the marker, they process partial output as full page content. PR5 fix.
- **Two truncation gates, two signals — never mix them**: the **1MB field gate** lives inside `extractReadable` and appends the marker *inside* `content`; the **500K document gate** lives in `formatOutput` (`_sizeGateFired`) and for text formats appends `'\n\n[Content truncated at 500K — full source exceeds limit]'` to the finished output. `formatOutput`'s local was renamed `_sizeGateFired` precisely because a second `_truncated` binding in the same file named the other gate. **Machine formats (`json`/`jsonl`) must never receive the prose marker** — that shipped for a while and made every >500K `--format=json` scrape unparseable (`SyntaxError: Unexpected non-whitespace character after JSON`). `_isMachineFormat` gates it; json carries `_truncated: true` instead. A consumer checking only `_truncated` misses the 1MB case and one grepping for the marker misses the 500K case — both signals are correct and unifying them would change what a consumer finds inside `content`.
- **`_degraded`, the `diagnostics` seam, and the H3 guard**: `extractReadable` sets `diagnostics.degraded` (and `_degraded: true` in the json envelope) when the Readability worker **throws** and the cheerio fallback runs — a successful-but-empty extraction is not degradation, and the <50K fast path never reaches the worker, so `#root`-style SPA markup is the smallest input that takes the worker path. The worker call goes through `_dispatchWorkerImpl`, and `_setWorkerDispatchForTest(fn)` is the test seam (`fn ?? _dispatchWorker`, so `undefined` restores) — the fallback is otherwise unreachable from the public API. `degraded` travels out of `scrapeUrl` as `result.degraded` (HTTP returns `result` verbatim; MCP reads it into `_meta.degraded`) because markdown is the DEFAULT format and carries no in-band signal, and MCP consumers have no stderr. `crawl()`/`bulkScrape()` do not carry it yet. The H3 degraded arm is gated on `_origLen > 500_000` and measures body text **before** the marker is appended — the marker is 57 chars, so measuring after it made `bodyTextLen < 50` impossible. It returns `stripped` unchanged for machine formats, or the raw body text would leave the function as non-JSON.
- **TIMEOUT_ERROR contract**: `errors.mjs` exports `TIMEOUT_ERROR` code with suggestion `'Increase --timeout or try a simpler page'`. `fetch.mjs` `_fetchLightImpl` wraps both `followRedirects` and `_readBodyWithLimit` catches for `TimeoutError` (real `AbortSignal.timeout` DOMException), `AbortError`, and `ABORT_ERR` code with `PagehaulError(TIMEOUT_ERROR, ...)`. AI agents parse `[TIMEOUT_ERROR]` programmatically — raw DOMException breaks the `[CODE] message. Suggestion: action` contract. PR5 fix.
- **serve.mjs env var fallback**: CLI entry point in `serve.mjs` reads `PAGEHAUL_PORT` and `PAGEHAUL_HOST` from env vars when `--port`/`--host` CLI flags are not provided. Tests and containers pass config via env vars (not CLI flags), so without this fallback the server ignores both `PAGEHAUL_PORT` and `PAGEHAUL_HOST`, defaulting to `127.0.0.1:7717`. This broke 8 server-security tests and all container health checks.
- **Self-healing: direct imports (no facade)**: Consumers import directly from source modules: `strategy-advisor.mjs` (`getStrategy`, `recordScrapeResult`, `recordFetchOutcome`), `domain-intel.mjs` (`saveDomainIntel`, `loadDomainIntel`, etc.). No `self-heal.mjs` facade — YAGNI.
- **Self-healing: advisor exception guard**: Every `getStrategy()`/`recordFetchOutcome()` call inside `autoEscalate`'s per-tier try block is independently guarded. Advisor errors fall through to cold-start (tier 0, no delay). Must NOT be misclassified as tier failures.
- **Self-healing: retry-ownership**: `withRetry` owns within-tier retries (2× HTTP, 1× browser). Strategy-advisor owns across-tier moves only. Never double-retry.
- **Self-healing: memory-pressure-skip**: When `canAdmitBrowser()` returns false and learned tier is browser, record as `memory-pressure-skip` with `penalize: false`. Domain isn't failing — local RAM is the bottleneck.
- **Self-healing: store boundary**: `_stored` view (`{ type, httpStatus }`) enters domain-intel. `_internal` view (`{ type, retryable, raw, status }`) stays in strategy-advisor. `raw` field NEVER enters any store.
- **Self-healing: persistence**: `PAGEHAUL_DOMAIN_INTEL_PERSIST=1` enables file-backed storage at `~/.pagehaul/domain-intel.json`. checkpoint.mjs pattern: randomUUID tmp, 0o600, validatePath, 10MB cap. 60s loss window on crash.
- **Self-healing: server-mode single-tenant**: Domain-intel is shared across ALL requests in a long-lived server. User A's backoff affects User B. Multi-tenant isolation NOT in v1 scope.
- **Route precedence: `route.continue()` silently disables the SSRF interceptor**: Playwright runs PAGE-level routes ahead of CONTEXT-level ones regardless of registration order (patchright types.d.ts:4054-4056). `makeResourceBlocker` in `browser-extract.mjs` is registered page-level, so `route.continue()` there sends the request straight to the network and the context-level `setupSsrfRoute` handler never runs — every blocked host becomes reachable. The handler ends in `route.fallback()`, NOT `continue()`, for exactly this reason. Reordering the two `route()` calls does NOT fix it; only falling through the chain does. Any NEW page-level route added to `extractFromContext` must end in `fallback()`, never `continue()`.
- **`execArgv` cannot cap a worker thread's heap**: `format.mjs:_getWorker` passes `resourceLimits: { maxOldGenerationSizeMb: 128 }`, not `execArgv: ['--max-old-space-size=128']`. Node >= 24 REJECTS `--max-old-space-size` in a worker's execArgv with `ERR_WORKER_INVALID_EXEC_ARGV`, and the throw is SYNCHRONOUS — it escaped `_dispatchWorker`'s Promise entirely and landed in the bare catch in `extractReadable`, so every page >= 50KB silently took the cheerio fallback, the 10s hard timeout became unreachable, and the event loop blocked instead. A cap that throws is worse than no cap: it looks like it works.
- **`init` layout: path arithmetic differs between the dev tree and the packed tarball**: `admin-commands.mjs` resolves `scrape.config.json.example` by climbing 3 levels. In the dev tree that lands on the repo root, which ALSO carries a copy — so it works by accident and CI/local stay green. Packed, the same climb lands on `<proj>/node_modules`, where the file has never existed. This is the FIRST command a new user runs (README `--help`, Quickstart); it failed on 100% of real installs. Pin: `src/tests/init-packed-layout.test.mjs` — it packs a REAL tarball via `npm pack` rather than faking a directory, because the defect is precisely about what npm actually ships and `npm pack` enforces `files[]`.
- **`mock.module` replaces the module's WHOLE export surface, and a module may be mocked only once per process**: mocking `browser.mjs` without restating its other exports leaves them `undefined` for every importer; `mockLib` (`src/tests/helpers/module-mock.mjs`) exists to record the real-vs-missing key set and pin parity against it. The factory derives the real surface in a CHILD PROCESS on purpose — deriving it in-process loads the module for real, and where two modules import each other (`browser.mjs:43` <-> `browser-pool.mjs:9`) the second one captures the REAL binding before the mock exists. Measured: `mockLib('browser.mjs')` left `_buildBrowserEngines` in force inside `browser-pool` and every pool test failed with `engines is not iterable`. Because a module may be mocked only ONCE per process (`ERR_INVALID_STATE`), a sibling test file cannot be imported to reuse its mock — and importing a test file RUNS its tests.
- **`ignore-scripts` and lifecycle scripts are independent gates; only the workflow step is enforced**: `src/.npmrc` sets `ignore-scripts=true` AND `src/package.json` declares `prepublishOnly: "npm test"` — but `release.yml` also runs `npm test` as its OWN explicit step (working-directory `src`) before `npm publish`. So there are two independent test gates, and the release.yml step is the one that is unambiguously enforced. **Put new publish-time checks in `release.yml`, not in `prepublishOnly`** — adding only to `prepublishOnly` puts them behind the `ignore-scripts` toggle, and the same logic runs twice whenever it is added to both. (T25 attempted to verify the runtime interaction empirically and could NOT: six probes, every control arm negative including `npm run prepack` itself on a package.json that declared it. No runtime claim is recorded here for that reason — this entry states only what reading the three files establishes.)


## Environment Variables

All configuration via `process.env`. Never hardcode secrets. See `.env.example` for defaults.

| Variable | Default | Description |
|----------|---------|-------------|
| `PAGEHAUL_PORT` | `7717` | HTTP server port |
| `PAGEHAUL_HOST` | `127.0.0.1` | Bind address (never 0.0.0.0 without `--host`) |
| `PAGEHAUL_API_KEY` | — | API key for non-loopback auth (required when host != 127.0.0.1) |
| `PAGEHAUL_RATE_MAX` | `30` | HTTP server rate limit, requests per 60s window, per client IP (multi-client deployments; range [1,10000]; invalid/absent falls back to 30 — a typo must never disable rate limiting) |
| `PAGEHAUL_BROWSER` | `auto` | Browser selection: auto\|chromium\|chrome\|firefox\|edge |
| `PAGEHAUL_COOKIE_JAR_ENABLE` | `1` | Cookie jar for light tier (set 0 for multi-user isolation) |
| `PAGEHAUL_CACHE_DISABLE` | `0` | Disable disk cache (set 1 for multi-user isolation) |
| `PAGEHAUL_LIVE` | `0` | Gates the live-network integration tests (`src/tests/integration/live-mcp.test.mjs`) — not a product live-output mode; no CLI flag or production code reads it |
| `PAGEHAUL_AD_BLOCK_DISABLE` | `0` | Disable ad/tracker blocklist |
| `PAGEHAUL_DNS_OVER_HTTPS` | `0` | DNS-over-HTTPS (opt-in only, never default) |
| `PAGEHAUL_SSRF_BYPASS` | `0` | Bypass SSRF validation (dev/test only, blocked in production) |
| `PAGEHAUL_2CAPTCHA_KEY` | — | API key for 2captcha-compatible CAPTCHA token service (no key → solvers report honestly, never silently skip) |
| `PAGEHAUL_2CAPTCHA_URL` | `https://2captcha.com` | Base URL of a 2captcha-compatible token service |
| `PAGEHAUL_SESSION_TTL_HOURS` | `24` | Session TTL in hours (0 = disable age-based sweep) |
| `PAGEHAUL_SESSION_MAX` | `10` | Max sessions before LRU eviction |
| `PAGEHAUL_SESSION_SWEEP_ENABLE` | `0` | Enable periodic server sweep |
| `PAGEHAUL_SESSION_SWEEP_DISABLE` | `0` | Disable CLI sweep |
| `PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT` | `0` | Allow sweep as root |
| `PAGEHAUL_WARM_POOL_TTL_MS` | `30000` | Warm-pool TTL in ms (clamped 0–600000; `0` disables pooling and kills Chromium on return) |

## References

- `AGENTS.md` — full architecture, all commands, key files, development practices, emergency protocols, testing coverage (gotchas are vault-only)
- `SECURITY.md` — threat model and mitigations
- `TESTING.md` — full test matrix
- `CONTRIBUTING.md` — fork workflow, dev setup, PR checklist, release process
- `THIRD_PARTY_LICENSES.md` — third-party dependency licenses (Apache-2.0 attributions)


