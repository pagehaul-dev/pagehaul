<!-- GENERATED from .vault/CLAUDE.md — do not edit. Edit the vault, then run: node scripts/sync-docs.mjs -->
# CLAUDE.md — pagehaul

## Identity

Lightweight web scraper CLI for AI agents and servers. 4-tier auto-escalation (ultralight→light→balanced→heavy), LLM-friendly Markdown/HTML/JSON output. Runs on $5 VPS, laptop, or Android/Termux (2.7GB RAM min). 8 runtime npm dependencies, ~70-120MB idle RAM. MIT license.

## Architecture

Three entry points sharing one pipeline: CLI (`scrape.mjs`), HTTP (`serve.mjs`), MCP (`lib/mcp.mjs`). Business logic lives in `src/lib/`. Entry points dispatch to the shared tier engine. Shared constants in `src/lib/constants.mjs`. Config: CLI flags > `scrape.config.json` > `~/.scrape/config.json` > defaults.

```
CLI: scrape.sh → scrape.mjs → engine.mjs → [Tier 0..3] → format.mjs → stdout
HTTP: serve.mjs → serve-handlers.mjs → [handleScrape|handleCrawl|handleExtract|handleMap] → shared pipeline
MCP: lib/mcp.mjs → JSON-RPC 2.0 over stdio → tools/call → shared pipeline
Shared constants: constants.mjs (MAX_HOPS, MAX_BODY_SIZE)
format.mjs → readability-worker.mjs (worker thread, 10s timeout)
```

## Hard Rules

- **SSRF**: All URL validation through `src/lib/ssrf.mjs`. Never bypass.
- **XSS**: HTML output MUST use DOMPurify. `cleanHtml` is defense-in-depth only.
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
5. **TODO.md** — a queue of candidates, not a backlog of truth. Every unchecked item must be verified not-already-done (`rg` the codebase) before starting.

**Rules that bind every session:**
- **Verify before act**: before fixing/deleting anything a doc claims, `rg` for callers/existence first. Never delete "dead" code on a doc claim alone.
- **Pin-test convention (family-parametrized)**: every bug fix or gotcha lands with a behavioral pin test (import the real module, assert the behavior, `// why:` comment explaining the regression it prevents). Pattern: `src/tests/dns-order.test.mjs`. A fix without a pin test is half-landed — the next refactor re-breaks it silently.
  **Family rule (council 2026-09-10, campaign v3)**: the pin must loop the SIBLING FAMILY, not the one reported call-site — pinning `fetchLight` while `fetchUltraLight` leaks (V1), or one robots.mjs fetch site while two siblings stay bare (V4), ships the same bug again through the sibling. Loop the family in the test (`for (const impl of [...])` / `CASES` array). When `mock.module` is unavailable (Node <24.17 — this box runs 24.16, so `hasMockModule` is false and mock-gated suites vacuously skip), pins must be mock-free: exercise the real error shapes (hang servers, flushed-partial-body routes, `.invalid` TLDs) instead. Patterns: `src/tests/fetch-abort-timeout.test.mjs` (family loop), `src/tests/challenge-fixtures.test.mjs` (recorded fixtures), `src/tests/robots-fetch-path.test.mjs` (CASES array).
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
cd src && npm test                    # Lint + format + ~1,687 it() calls across 127 test files (add PAGEHAUL_E2E=1 for +6 E2E)
cd src && npx eslint lib/ serve.mjs scrape.mjs
cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore
node src/scrape.mjs scrape https://httpbin.org/html --tier=ultralight  # Smoke test
pagehaul session-sweep                             # Clean up expired/excess sessions
pagehaul session-list                              # List session directories
```

## Critical Gotchas
- `happy-dom` replaces jsdom — DOMPurify `<script>` strip doesn't work with it. cheerio `cleanHtml` strips `<script>, <style>, <noscript>, <iframe>, <object>, <embed>` tags plus `on*` handlers and `javascript:` URIs.
- `--no-sandbox` is mandatory on Android/Termux (no workaround).
- MCP server runs over **stdio only** — no HTTP port, no network listener.
- impit proxy fallback: retry without proxy on failure (dual try/catch). Errors throw original proxy error.
- SSRF validation runs on **every** link before BFS queue entry AND filters blocked URLs from yielded links.
- **redactUrl** lives in `ssrf.mjs`, not locally. All entry points import it from there. Never define ad-hoc URL redaction in entry points.
- **Error messages need `redactUrlsInText`, not `redactUrl`**: a transport error (`page.goto`, undici `fetch`) embeds the whole request URL inside `err.message` — query string and userinfo included. Redacting your own `url` argument does nothing for the part appended after the em dash. The universal sinks are `formatCliError` in `cli-utils.mjs` (every CLI error, 4 callers) and the per-module `[retry]`/`[auto]`/`[self-heal]` log lines. Pin: `src/tests/redact-urls-in-text.test.mjs`.
- **`_URL_IN_TEXT` terminators must be "cannot appear in a URL", never "looks like punctuation"**: the class used to stop at `{}|\\^[]`, so `https://host/?x=]&token=SECRET` matched only `https://host/?x=]` and left `&token=SECRET` bare — the guard itself was the leak. Those five characters can never appear unencoded in a path or query, so terminating on them bought nothing while truncating *before* the secret. The shipped class stops only at whitespace, quotes, backtick, `<`, `>`. Found by the automated security review; confirmed by reproduction (all 5 shapes leaked) before fixing. Pinned by the "does not truncate at characters that cannot appear in a URL" test.
- **A scan pin must cover the ENTRY POINTS, not just `lib/`**: the redaction scan read `src/lib/*.mjs` only, so 4 raw sites shipped in `scrape.mjs` (x1) and `serve.mjs` (x3 — unhandled handler, session sweep, fatal). Both are at `src/` root, one directory up from the scanned glob. The pin now scans `lib/*.mjs` PLUS `serve.mjs` and `scrape.mjs` explicitly. This is the family rule biting at directory granularity: the guard's own coverage boundary was the blind spot.
- **A source-scan pin is decorative until proven able to fail**: two earlier versions of the redaction scan passed green while 13 real sites shipped unredacted — worse than no pin, because it manufactures confidence. Three failure shapes, all mutation-proven, none to reintroduce: (1) *sink detection* — asking "is this line a sink?" via a regex missed `log.error(`, `_browserLog.error(`, `logError(`; invert to "flag any error-message interpolation lacking redaction" and let absence of the guard speak. (2) *line matching* — prettier wraps a call across lines, so sink and payload land on different lines; read a window. (3) *window-scoped redaction* — a redaction 10 lines away silently masks a bare interpolation; scope detection to the token (inline `redactUrlsInText(err.message)` or an assignment `const msg = redactUrlsInText(...)` on that name), never "is the word present nearby". Before trusting any new pin, plant the bug and confirm RED.
- **Shared helpers** (import from canonical locations): `ssrfBlockedError` in `ssrf.mjs`, `validateTierHint` in `engine.mjs`, `normalizeCrawlParams` in `crawl.mjs`, `followRedirects` in `fetch.mjs`, `createSemaphore` in `serve-helpers.mjs` (used for both scrape + crawl concurrency), `forceKillChromium` in `browser.mjs`, `closeWarmPool` in `browser.mjs`, `extractDomain` in `url-utils.mjs`.
- **Proxy via API, not CLI flag**: `--proxy-server` CLI flag only works for Chromium — Firefox ignores it, causing proxy bypass (security leak). Proxy is always passed via Playwright API's `proxy` option in `_buildBrowserEngines`. Never add `--proxy-server` to `launchFlags`.
- **`headless: true` everywhere**: All launches (Chromium + Firefox, launch + persistent context) use `headless: true`. `_captureScreenshot` wraps `page.screenshot` in try/catch — failures log to stderr and continue.
- **Firefox fallback**: When Chromium is the selected browser, Firefox is appended as a fallback engine. Circuit breaker iterates engines in order — Firefox activates only when Chromium fails entirely. Firefox has `stealth: false` (patchright anti-detection is Chromium-only).
- **Retry counts**: HTTP tiers (ultralight/light) get 2 retries (fast, cheap). Browser tiers (balanced/heavy) get 1 retry (each launches Chromium ~200MB).
- **Test mocking**: tests mock dependencies via `mock.module()` registered BEFORE dynamic import (see `tests/engine.test.mjs`, `tests/serve.test.mjs` — both gated on `hasMockModule` for Node <22). `mock.module` must run before the dynamic import of the module under test. Injection seams that exist: `_fetch = globalThis.fetch` in `llm.mjs` (callLlm), `_jar` opts. Don't invent call-time mock checks — they don't exist in `engine.mjs`/`extract.mjs`.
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
- **Schema extraction**: `|json:schema` attr in `parseExtractSpec` — `field=body|json:{"type":"object"}` passes a JSON Schema for LLM extraction. Schema text is forwarded to the LLM as-is; `|llm:` attrs additionally build per-field `description` properties. See the `|llm:` gotchas below.
- **`--selector` multi-match**: `format.mjs` uses `.map((_, el) => $(el).html()).get().join('')` to concatenate all matched elements. Previously `.html()` returned only the first match — fixed. Warns on zero matches.
- **`--format=citation`**: Citation-style markdown — rewrites `[text](url)` → `text⟨n⟩` with a deduplicated `## References` footer. Token-efficient for LLM consumers.
- **Content pruning fallback**: `formatMarkdown` in `format.mjs` strips nav/footer/aside before Readability. If result is empty (<50 chars), re-derives without pruning — over-aggressive protection.
- **Ad-blocklist**: `ad-blocklist.mjs` — 16k domains curated from Peter Lowe's List (MPL-2.0) + Dan Pollock's hosts (MIT). O(depth) suffix matching via `isTrackerDomain`. Generated by `scripts/build-blocklist.mjs`. Disable: `PAGEHAUL_AD_BLOCK_DISABLE=1`.
- **XHR capture**: `xhr-capture.mjs` — captures XHR/fetch responses during browser-tier scraping. Uses accumulator pattern (`opts.xhrResults = []`) to preserve `autoEscalate`'s string-return contract. 50-response cap, 1MB total body limit (Buffer.byteLength). Fail-closed: skips capture when content-length header is absent (chunked encoding). SSRF-validated URLs. Results appended to JSON output only (--capture-xhr flag). File written before --out file write to keep output paths consistent.
- **Stealth scripts**: `stealth.mjs` — extracted from browser.mjs. Canvas noise, WebGL fingerprint randomization, AudioContext noise, navigator.platform/hardwareConcurrency spoofing. Injected via `page.addInitScript`.
- **Lazy turndown**: `format.mjs` uses `_getTurndown()` + `_getTurndownInstance()` for lazy loading. Rules (stripDataUri, stripDangerousUri) configured lazily on first use. ~100KB saved on import.
- **Adaptive proxy**: `createRotator` supports `strategy: 'adaptive'` — EMA latency tracking (α=0.3), prefers fastest proxy after all proxies have at least one sample. `recordTiming(proxy, ms)` in runBatch per-URL finally block. Unknown strategies now throw (fail-fast).
- **`_stripControlChars` excludes `\x09` (tab) and `\x0a` (newline)**: The regex intentionally skips these — tab is valid in markdown tables, newline is structural. Only strip control chars that are never legitimate in output: `\x00-\x08`, `\x0b-\x0c`, `\x0e-\x1f`, `\x7f-\x9f`. Match `cli-utils.mjs:_sanitizeControlChars` range for consistency.
- **ANSI strip covers all sequence types**: `_ANSI_REGEX` in `format.mjs` strips CSI (`ESC [`), OSC (`ESC ]`), DCS (`ESC P`), APC (`ESC _`), PM (`ESC ^`), and SS2/SS3 (`ESC N/O`). Not just CSI — OSC/DCS/APC can inject terminal links and hyperlinks.
- **DNS_LOOKUP_FAILED throws**: `validateUrl` in `ssrf.mjs` throws `PagehaulError(DNS_LOOKUP_FAILED, ...)` for DNS failures instead of returning `false`. All callers must wrap in try/catch — treat DNS failures as blocked. Callers: `crawl.mjs` (3), `fetch.mjs` (2), `serve-handlers.mjs` (4), `scrape.mjs` (1), `mcp.mjs` map handler (1). Sitemap loops should catch per-URL and skip individual DNS failures.
- **resolveTier suffix returns value, not key**: `tierHint[matchKey]` not `matchKey`. The `find()` returns the key; returning it (e.g., `'example.com'`) instead of the value (e.g., `'balanced'`) causes silent fallback to tier 0.
- **SSRF bypass requires unset or dev/test NODE_ENV**: `PAGEHAUL_SSRF_BYPASS=1` blocked when `NODE_ENV` is `production` or custom. Unset `NODE_ENV` (local dev) allowed. Integration tests rely on this. **Placement critical**: bypass check must be OUTSIDE `validateUrl`'s try/catch — the throw for blocked envs is swallowed by the fail-closed catch if placed inside.
- **normalizeTimeout**: `constants.mjs` exports `normalizeTimeout(v, fallback)` — 100ms floor, 120s clamp, falls back to 15s. Applied at the shared chokepoints: `scrapeUrl` fetch opts (single scrapes), `crawl` per-page fetches, and HTTP `parseScrapeQuery`. Passing an already-normalized value is idempotent.
- **Crawl frontier is a binary heap**: `crawl.mjs` uses inline `_heapPush`/`_heapPop` for O(n log n). Don't `.sort()` the frontier — use `_heapPop`/`_heapPush`.
- **Crawl integrity (council follow-ups)**: (1) `crawl()` fail-closes on invalid `tier` strings — `INVALID_TIER` throw instead of silently skipping the `Math.min` cap (which escalated to heavy). (2) WAF-challenged pages are actually skipped: `detectWaf(html)?.detected` → `pagesSkipped++` + `continue` BEFORE link extraction — challenge links never pollute the frontier and consumers never receive challenge HTML. (3) `crawl()` accepts `timeout` (normalized) and threads it into every page fetch.
- **Outcome gate is format-aware**: `assessFinalOutput` in `engine.mjs` scores the format-aware payload via `_gatePayload` — JSON output scores the parsed `content` field, HTML output scores tag-stripped text, everything else scores raw. Without this, `--format=json`'s envelope chars (>50 regardless of content) masked identical failures, so exit code depended on output format. Gate is called at 4 chokepoints: `scrapeUrl`, `autoEscalate`, `extractStructured` pre-transform, CLI handler post-format.
- **ProxyAgent LRU**: `fetch.mjs` caches undici `ProxyAgent`s per proxy URL (max 5, evict-oldest with `.close()`). Never construct a per-request `new ProxyAgent()` — it creates a connection pool that is never closed and leaks across long crawl/server runs.
- **Checkpoint queue cap**: `MAX_CHECKPOINT_QUEUE = 20_000`. `MAX_CHECKPOINT_FILE_SIZE` is the hard byte limit. Prevents 30MB+ checkpoint files.
- **Warm pool sweep**: 15s `setInterval` force-kills warm entries past TTL. Under memory pressure, warm pool drained immediately.
- **Graceful degradation**: `autoEscalate` returns best HTTP-tier result under memory pressure instead of throwing `TIER_EXCEEDED`.
- **Citation code block protection**: `formatCitation` splits on code boundaries before link rewriting. Code segments pass through untouched.
- **MCP cookie isolation**: All MCP tool handlers (scrape, crawl, extract, map, watch, bulk_scrape) pass `_jar: new Map()` for per-request cookie isolation. Without this, concurrent MCP clients share cookies across requests — a cross-user data leakage vector. `mcp.mjs` map handler also wraps `validateUrl` per-URL in the sitemap loop to prevent one DNS failure from aborting the entire response.
- **Circuit breaker abort detection**: `isAbort` in `browser.mjs` checks only `raceSignal?.aborted` and `err.name === 'AbortError'`. Bare `/Target closed/i` regex was removed — it misclassified memory-pressure kills (Chromium OOM) as intentional aborts, preventing the circuit breaker from tracking real infrastructure failures.
- **WAF 403/429 escalation**: `autoEscalate` in `engine.mjs` detects HTTP 403/429 in `err.message` and jumps directly to browser tier (`balanced`), skipping remaining HTTP tiers that would also be blocked. The `idx = browserIdx - 1` + `continue` pattern is correct because the for-loop post-increment fires on `continue`. The `tier !== 'balanced' && tier !== 'heavy'` guard prevents infinite loops.
- **Checkpoint lifecycle**: Checkpoint is now saved at crawl completion (after the while loop in `crawl.mjs`). Deletion is gated behind `--checkpoint-cleanup` flag (default: keep for resume). Previously checkpoints were always deleted on success — this broke the resume/verification contract.
- **Single-scrape throttle skip**: CLI, HTTP, and MCP single-scrape paths all set `skipThrottle: true`. Throttle only matters for crawl politeness (multiple same-domain requests), not individual scrapes. The forwarding chain: entry point → `scrapeUrl` opts → `fetchOpts` → `autoEscalate`/`TIER_FETCH` → `_fetchLightImpl` → `throttleRequest`.
- **LLM provider detection**: `PAGEHAUL_LLM_PROVIDER` env var selects provider (`openai` default, `anthropic`). Detection is operator-set only — never influenced by prompt/HTML content. Anthropic uses non-streaming v1: top-level `system` field, `tools[].input_schema` for schema, `x-api-key` header.
- **LLM SSRF on outbound endpoints**: `assertUrlSafe` runs OUTSIDE try/catch in `callLlm` — DNS failures and blocked IPs throw before any fetch attempt. Same fail-closed pattern as `validateUrl` callers. `_fetch = globalThis.fetch` injection seam enables testing without hitting real APIs.
- **Schema descriptions from `|llm:` attrs**: `extract.mjs` strips the `|llm:` prefix and forwards the remaining text as the JSON Schema `description` property for each field. This improves LLM extraction accuracy by providing structured context about what to extract. No descriptions sent when using `|json:` schema.
- **MCP `llmExtract` wiring**: All 4 MCP extract tool handlers pass `_jar: new Map()` for cookie isolation AND forward `llmExtract` flag from tool params. The HTTP `/extract` endpoint accepts `llmExtract=true` query param.
- **Watch mode: single-shot for MCP and HTTP, loop for CLI**: MCP `watch` tool checks once and returns `{changed, hash, previousHash, diff, timestamp}`. HTTP `GET /watch?url=...&selector=...` is ALSO single-shot — one check per request, call repeatedly at the desired interval (serve-handlers.mjs:524; campaign-v4 parity row: 2nd call returns `changed:false` against the stored hash). Only the CLI `pagehaul watch <url> --interval=5m` runs the loop. Hash store is per-URL under `~/.pagehaul/watch/` (default), overridable via `PAGEHAUL_WATCH_HASH_DIR` — lazy accessor, not a hardcoded const (fixed v4 T13, `02de1dd`; the earlier "env var is dead" note was stale).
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
- **Engine race timer hang**: `autoEscalate` in `engine.mjs` must `clearTimeout(timer)` on EVERY exit path (success, error, and the fallback-returns-best-result path). Missing the fallback path leaves a timer that keeps the event loop alive indefinitely. PR1 fix.
- **waitUntil null-coalesce**: `extractFromContext` in `browser.mjs` uses `opts.waitUntil ?? 'domcontentloaded'` — NOT `||`. Config.mjs defaults `waitUntil` to `null`. `??` correctly falls through `null` to `'domcontentloaded'`. Using `||` would overwrite a valid `''` value (Playwright: wait for no event). PR2 fix.
- **MCP JSON-RPC safeId**: `mcp.mjs` uses `safeId(msg)` instead of `msg?.id` for JSON-RPC responses. `msg.id` can be any type (string, number, array, object). JSON-RPC 2.0 spec allows string, number, or null IDs. `safeId` passes through finite numbers and strings (capped at 100 chars), returns `null` for everything else. Without this, array/object ids break the response contract. PR3 fix.
- **Scheme-less URL normalization**: `scrapeUrl` in `lib/scrape.mjs` uses inline regex `/^[a-z][a-z0-9+.-]*:\/\//i` to detect scheme-less URLs, then prepends `http://`. This covers all 3 entry points (CLI, HTTP, MCP) since they all route through `scrapeUrl`. Without this, `httpbin.org/html` passed to `new URL()` throws Invalid URL. PR4 fix.
- **IPv4-first DNS**: All 3 entry points (`scrape.mjs`, `serve.mjs`, `lib/mcp.mjs`) call `dns.setDefaultResultOrder('ipv4first')` at startup. Without this, IPv6-capable hosts may resolve to `::1` which bypasses `127.0.0.1`-based SSRF checks. PR4 fix.
- **HTTP endpoint timeout wiring**: `serve-handlers.mjs` `handleScrape` passes `timeout` from query params into `scrapeUrl` opts. Without this, `--timeout` was silently ignored on the HTTP endpoint — targets that responded slowly but eventually hung the request indefinitely. PR4 fix.
- **Truncation marker**: `format.mjs` `extractReadable` appends `'\n\n[Content truncated at 1MB — full source exceeds limit]'` to both `textContent` and `content` when the 1MB gate is hit. LLM consumers must be told content is incomplete — without the marker, they process partial output as full page content. PR5 fix.
- **TIMEOUT_ERROR contract**: `errors.mjs` exports `TIMEOUT_ERROR` code with suggestion `'Increase --timeout or try a simpler page'`. `fetch.mjs` `_fetchLightImpl` wraps both `followRedirects` and `_readBodyWithLimit` catches for `TimeoutError` (real `AbortSignal.timeout` DOMException), `AbortError`, and `ABORT_ERR` code with `PagehaulError(TIMEOUT_ERROR, ...)`. AI agents parse `[TIMEOUT_ERROR]` programmatically — raw DOMException breaks the `[CODE] message. Suggestion: action` contract. PR5 fix.
- **serve.mjs env var fallback**: CLI entry point in `serve.mjs` reads `PAGEHAUL_PORT` and `PAGEHAUL_HOST` from env vars when `--port`/`--host` CLI flags are not provided. Tests and containers pass config via env vars (not CLI flags), so without this fallback the server ignores both `PAGEHAUL_PORT` and `PAGEHAUL_HOST`, defaulting to `127.0.0.1:7717`. This broke 8 server-security tests and all container health checks.
- **Self-healing: direct imports (no facade)**: Consumers import directly from source modules: `strategy-advisor.mjs` (`getStrategy`, `recordScrapeResult`, `recordFetchOutcome`), `domain-intel.mjs` (`saveDomainIntel`, `loadDomainIntel`, etc.). No `self-heal.mjs` facade — YAGNI.
- **Self-healing: advisor exception guard**: Every `getStrategy()`/`recordFetchOutcome()` call inside `autoEscalate`'s per-tier try block is independently guarded. Advisor errors fall through to cold-start (tier 0, no delay). Must NOT be misclassified as tier failures.
- **Self-healing: retry-ownership**: `withRetry` owns within-tier retries (2× HTTP, 1× browser). Strategy-advisor owns across-tier moves only. Never double-retry.
- **Self-healing: memory-pressure-skip**: When `canAdmitBrowser()` returns false and learned tier is browser, record as `memory-pressure-skip` with `penalize: false`. Domain isn't failing — local RAM is the bottleneck.
- **Self-healing: store boundary**: `_stored` view (`{ type, httpStatus }`) enters domain-intel. `_internal` view (`{ type, retryable, raw, status }`) stays in strategy-advisor. `raw` field NEVER enters any store.
- **Self-healing: persistence**: `PAGEHAUL_DOMAIN_INTEL_PERSIST=1` enables file-backed storage at `~/.pagehaul/domain-intel.json`. checkpoint.mjs pattern: randomUUID tmp, 0o600, validatePath, 10MB cap. 60s loss window on crash.
- **Self-healing: server-mode single-tenant**: Domain-intel is shared across ALL requests in a long-lived server. User A's backoff affects User B. Multi-tenant isolation NOT in v1 scope.

### Campaign v3 + Council Fixes (2026-09-10/11, branch test/real-world-v3-campaign)

- **impit timeout wrap (V1, 4fa29b8)**: `fetchUltraLight` wraps BOTH `followRedirects` and the body-read catch for `TimeoutError`/`AbortError`/`ABORT_ERR`. `fetchLight` had the wrap for a year; tier 0 never got it because the pin only called fetchLight. Also: impit's Rust body-decode timeout is a plain `Error` embedding `reqwest::Error { kind: Body, source: TimedOut }` — none of the standard names match it, so the wrap predicate also tests `/source: TimedOut/.test(err.message)` (found by the taxonomy pin with a FLUSHED partial body — see flushed-body gotcha below). Pinned in `src/tests/fetch-abort-timeout.test.mjs` (3-impl family loop).
- **`tier:'auto'` gate is browser-strict (V3, 758a06d)**: `assessFinalOutput` in `engine.mjs` treats tier `'auto'` as browser-tier for the outcome gate — auto scrapes can escalate on a near-empty HTTP-tier result, so gate must not refuse on browser-strict grounds. Pin loops all 5 tier strings.
- **Challenge vocab + no-prose Rule 5 (V2, c1ded0f)**: `_SOFT_BLOCK_PATTERNS` in `quality.mjs` includes 7 v3-campaign markers (prove your humanity, blocked by network security, awsWafCookieDomainList, gokuProps, challenge-container, you've been blocked, complete the challenge below). Rule 5 in `assessFinalOutput`: payload with headers/whitespace but zero prose chars (`payload.replace(/^#+\s*/gm,'').replace(/\s+/g,'').length === 0`) → refuse at EVERY tier. Two-layer contract: `detectSoftBlock` fires on marker words ALONE (layer 1, by design); the gate requires structural corroboration (lengthGate) before refusing (layer 2) — the gate can never be simplified to "detector fired → refuse". Recorded fixtures: `src/tests/fixtures/challenges/` (imdb AWS WAF, old-reddit network-security, reddit prove-humanity). Pin: `src/tests/challenge-fixtures.test.mjs` — gate fixtures EXCLUDE raw imdb HTML (pipeline gates formatOutput's CONVERTED output, never raw; imdb's gate shape is the `'# \n\n'` converted replay).
- **PLAYWRIGHT_BROWSERS_PATH in detect.mjs (V6, b60c708)**: `_PATCHRIGHT_CACHE_DIR` is a lazy getter (`process.env.PLAYWRIGHT_BROWSERS_PATH || ~/.cache/ms-playwright`) — patchright installs to the env-var path (Dockerfile.full: `/opt/pagehaul/browsers`) but detection only scanned the default, missing every container-installed browser. Dockerfile.full adds belt-and-braces: `ln -sf /opt/pagehaul/browsers/chromium-*/chrome-linux64/chrome /usr/local/bin/pagehaul-chromium` + `ENV CHROMIUM_PATH=...` (ENV doesn't glob — the symlink does). Pin: `src/tests/detect-browser-path.test.mjs` (mock-free — ALL detect.mjs tests are mock.module-gated and vacuously skip on Node <24.17).
- **Robots/sitemap shared machinery (V4+V5, 0a0eff8)**: `fetchRaw` + `buildProxyFetchOpts` in `fetch.mjs` are the ONLY path for non-HTML fetches (robots.txt, sitemap.xml). Before: 3 sites in `robots.mjs` used bare `fetch()` → `--proxy` users' metadata requests bypassed the proxy (real-IP leak), no coded timeout, no LRU. `fetchRaw` = followRedirects (per-hop SSRF) + coded TIMEOUT_ERROR wrap + streaming maxBytes cap + withRetry(`retries=0` default — old bare fetch was single-shot; retrying 404s breaks single-shot call-count contracts). `_readBodyCapped` deleted (cap moved into fetchRaw). CLI threads proxy through `runScrape`→`fetchRobotsTxt` and `runSitemap`→`{proxy: merged.proxy || envProxy}`. Deliberately NOT threaded through crawl/HTTP/MCP robots fetches — those paths pass no proxy anywhere (verified); robots-only threading would be incoherent. Pin: `src/tests/robots-fetch-path.test.mjs` (CASES array over the 3 sites).
- **Error taxonomy + caller-timeout forwarding (21af934)**: `fetchRaw` wraps its streaming body-read in the same timeout try/catch as the connect phase (a flushed-partial-body stall leaked raw TimeoutError past V1's wrap — V4+V5's own new code reintroduced V1's sibling-drift shape). DNS: undici surfaces fetch-time DNS failure as bare `TypeError` with `cause.code='ENOTFOUND'` — fetchRaw wraps as `DNS_LOOKUP_FAILED` (the TOCTOU/bypass window where validateUrl passed but fetch-time resolution died; robots.mjs catch-alls would otherwise swallow it into a silent empty-rules default). `robots.mjs` forwards caller `options.timeout`/`maxBytes` instead of force-overriding to 5s/10s (watch/bulk `--timeout` was silently dropped). Pin: extended family loop in `src/tests/fetch-abort-timeout.test.mjs` (fetchRaw + DNS taxonomy case) + de-flaked signal-assert in `robots-fetch-path.test.mjs`.
- **Flushed-body test hazard**: Node buffers `res.writeHead()` until the first `res.write()`/`res.end()`. A `/hang-body` route that calls `writeHead` but never writes NEVER flushes headers — the connect-phase timeout fires instead, and the body-read path is never exercised. To pin mid-body behavior, the route MUST `res.write('chunk')` then never `end()` (`/hang-body-flushed` in `fetch-abort-timeout.test.mjs`). This hid both the impit TimedOut leak and the fetchRaw body-read gap for a year.
- **Wall-clock pins flake under full-suite load**: `Date.now() < N` assertions in parallel test runs fail under load (observed 5.7s wall for a 200ms timeout while the behavior was correct). Pin the CONTRACT (AbortSignal reached the transport, abort listener fired) not the duration. Wall-clock is acceptable only with ≥25× margin AND only as a secondary assert.
- **Suite-run variance is environmental (known)**: full-suite runs on this box (Node 24.16.0, WSL2) vary 1550–1650 tests and 0–5 failures between runs — parallel `node --test` child contention. Different flaky test each time (browser crashes under memory contention, race-conditions wall-clock jitter `-806ms`, mcp-transport child-process 3s timeouts). NOT a regression signal: check WHICH test failed and whether it's a wall-clock/child-process test before chasing. serve.test.mjs's `import('../serve.mjs')` sits inside `if (hasMockModule)` — on this box it never loads serve.mjs or lib code, so lib diffs cannot affect it (its 70 tests are vacuous-but-registered).

### Campaign v4 Remediation Landed (2026-09-15, branch fix/real-world-v4-remediation)

- **Acceptance-layer redesign (T15, 893f873)**: `assessFinalOutput` in `engine.mjs` now runs on the **visible converted payload** (post-Readability/cheerio), not raw HTML. This eliminates MediaWiki script-interior false positives (F15), accepts small-valid pages without escalation (F30), and completes the CAPTCHA walk in auto mode instead of short-circuiting at HTTP tier (F5). The gate uses `_gatePayload` which scores JSON `content` field, HTML tag-stripped text, or raw text depending on format — exit code is format-stable. Rule 5 added: payload with headers/whitespace but zero prose chars → refuse at EVERY tier.
- **Cookie-gate vocabulary + bounded retry (T16, 95be610)**: `_SOFT_BLOCK_PATTERNS` in `quality.mjs` includes cookie-gate markers (`cookies are required`, `enable cookies`). Browser tier gets ONE bounded retry: wait ≤3s or networkidle, then re-navigate. Crawl per-page path gets the same bounded retry. The retry is cost-bounded — no second attempt.
- **Warm-pool liveness probe (T17, 25ab2bc)**: `_getWarmBrowser` in `browser.mjs` calls `browser.contexts()` before handout — a dead or zombie browser fails this call and is relaunched instead of handed to a scrape that would crash. Prevents F31: warm reuse after tmpdir vanish crashed the next scrape non-retryably.
- **Browser scratch lifetime = BROWSER lifetime, not scrape lifetime**: `browser-runner.mjs` creates a per-scrape `TMPDIR` (`_createSessionScratch`) so SIGKILL doesn't orphan Chrome's temp files. It must NOT be deleted at scrape end — a successful scrape parks the browser in the warm pool, and the browser keeps writing shared memory into that TMPDIR. Deleting it made the NEXT warm reuse die with `Creating shared memory in /tmp/pagehaul-*/... failed: No such file or directory` → `ILL_ILLOPN`. Scratch is bound to the browser via `_bindSessionScratch` (WeakMap) and reaped in `forceKillChromium`'s `finally` — the one chokepoint every **warm-pool** kill path routes through (TTL sweep, page-count cap, liveness-probe fail, duplicate retire, `closeWarmPool`, the runner's error path). The legacy batch pool in `browser-pool.mjs` is deliberately outside this set: it never calls `_bindSessionScratch`, so it has no scratch to reap, and it closes via `_poolBrowser.close()` (lines 239, 294) without the SIGKILL fallback — a hung graceful close there can stall `closeBrowserPool` on CLI exit. Not covered by the scratch pin; tracked as its own gap. The per-engine `finally` reaps **nothing** — it never did after the shared-TMPDIR fix, and the old `if (!pooled)` shape it referenced is deleted. `scratchDir`/`sessionEnv` are built ONCE before the engine loop, so every engine in one scrape shares one TMPDIR; cleaning it in a per-iteration `finally` deleted the directory a LATER engine was about to launch with (reached whenever `continue` fires at the circuit-breaker check). `_cleanupSessionScratch` runs once after the loop, on the no-engine-succeeded throw path only; a launched browser's scratch is reaped by `forceKillChromium`. T17's liveness probe CANNOT catch this class: `browser.contexts()` succeeds because the process is alive, only its scratch is gone. Pin: `src/tests/browser-scratch-lifetime.test.mjs` (loops all 7 warm-pool kill paths + behavioral reaping on both the graceful and SIGKILL branches).
- **Transport classifier (T3, b01d479)**: `_classifyTransportError` in `fetch.mjs` classifies ALL transport failure shapes — impit Rust errors (no `.code`, code in `.cause.code`), undici TypeErrors, AbortError, TimeoutError. The proxy-fallback gate (`_withProxyFallback`) consumes this classifier. Without it, dead-proxy errors leaked raw because neither `.code` nor `.cause.code` matched the old gate.
- **Rate-limiter single-count (T6, 03cc854)**: All four per-handler guards in `serve-handlers.mjs` deleted. The global guard at `serve.mjs:73` is the single chokepoint. Without this, effective limit was RATE_MAX/2 because every request burned two slots (global + handler).

### Campaign v4 — real-world discovery (2026-09-13/14, branch test/real-world-v4-campaign)

46 sites / 461 unique final verdicts: 262 pass · 65 fail-product · 89 fail-site-block · 42 guard-skip. Report: `.vault/reports/2026-09-12-real-world-test-results-v4.md` · evidence ledger: `.vault/reports/2026-09-12-real-world-v4-findings-ledger.md` · locked remediation: `.vault/plans/2026-09-12-real-world-v4-fix-sequence.md` (19 tasks / 8 phases, validated APPROVED + Amendment 1 — USER-GATED, not yet executed). **26 product defects were identified in v4 — 25 fixed, 1 OPEN** (T19 pending owner gate):
  - **Fixed (T1):** F23 — CDP SSRF route import (7b0bd7c)
  - **Fixed (T2):** F17 — DOMPurify hierarchical base URL (e47c8ee)
  - **Fixed (T3):** F22 — proxy-fallback transport classifier (b01d479)
  - **Fixed (T4):** F8 — all-shapes transport wrap (3b7ec48)
  - **Fixed (T5):** F7 — honest error suggestions for 401/403/404/429 (d1e552f)
  - **Fixed (T6):** F27 — rate-limiter single-count, global guard only (03cc854)
  - **Fixed (T7):** F24 — robots/sitemap WAF_BLOCKED propagation (4d08515)
  - **Fixed (T8):** F25 — crawl error codes + checkpoint on throw (6e0b9f3)
  - **Fixed (T9):** F28 — dynamic rate-limit text at global guard (4164b90)
  - **Fixed (T10):** F21 — xhr:[] emitted on zero capture (e338817)
  - **Fixed (T11):** M1 — tier-aware refusal suggestions (bb45fe2)
  - **Fixed (T12):** M2 — bulk_scrape all-fail sets isError (5b42065)
  - **Fixed (T13):** M3 — watch honors PAGEHAUL_WATCH_HASH_DIR (02de1dd)
  - **Fixed (T14):** M4 — crawl done-log counts fetched pages (7b637de)
  - **Fixed (T15):** F15/F19/F5/F6/F30/F18 — acceptance-layer redesign: visible-text detection, small-valid gate, CAPTCHA walk (893f873)
  - **Fixed (T16):** F10/F16 — cookie-gate vocabulary + bounded browser-tier retry (95be610)
  - **Fixed (T17):** F31 — warm-pool liveness probe (25ab2bc)
  - **Fixed (T18):** F26 — extract field value cap at 1MB (161c155)
  - **Fixed (review):** dead HTML path, overbroad cookie vocab, proxy-fallback guard, watch export, SSRF re-validation, env knob clamping (cc0cba1)
  - **OPEN:** T19 — link-grid fidelity fallback (F9, owner-gated)

### Council fixes — browser lifecycle (2026-09-28, branch fix/council-browser-lifecycle)

- **Warm-pool page count is carried, not recomputed**: `returnToPool(engine, browser, pageCount = 0)` now takes the count, and `getWarmBrowser` hands it back out. The old hardcoded `0` meant every pooled entry re-entered with count 0, so `entry.pageCount >= _WARM_MAX_PAGES` could never be true and the retirement branch was **unreachable** — the 50-page cap was dead code, while the runner logged `(page 1/50)` on every reuse. The `pageCount++` in `getWarmBrowser` did not help: it is immediately followed by `_warmPool.delete(engineName)` with no `await` between, so no concurrent caller can ever observe a non-zero count. `_WARM_MAX_PAGES` is exported so the log, the cap, and the pin share one source of truth. Pin: `src/tests/warm-pool-health.test.mjs` (was an EMPTY test body asserting nothing — which is *why* the cap was untestable, not just untested).
- **Half-open probe latch must be released on every exit**: `releaseHalfOpenProbe(engine.name)` in the runner's `finally`, not its `catch`. Only `recordBrowserSuccess` (deletes the entry) and `recordBrowserFailure` clear the latch; a non-infrastructure error — `CONTENT_BLOCKED`, a navigation refusal — or an early `continue` records neither, leaving the latch set so `checkCircuitBreaker` returned false forever and a perfectly healthy engine was reported as `BROWSER_UNAVAILABLE` / "No browser installed". Pin: `src/tests/browser-circuit-probe-latch.test.mjs`.
- **Browser close timer is not just a delay**: the lifecycle close path's timer is what bounds a hung `browser.close()`; the pin asserts the timer is armed and cleared on both branches, not merely that a close is attempted. Pin: `src/tests/browser-lifecycle-timer.test.mjs`.
- **`extractFromContext` returns `{ content, finalUrl }`, never `html`**: the `--cdp-endpoint` branch in `cli-handlers.mjs` read `result.html` — always `undefined` — so the flag returned nothing on every path. A shipped flag that could never have worked, with no test covering it. `behavioralFingerprint` on that branch comes from `BROWSER_TIER_CONFIG[tier]`, NOT `opts.behavioralFingerprint` (that field is never assigned anywhere in `runScrape`; both council voices proposed forwarding it, which would forward `undefined` forever). Pin: `src/tests/cdp.test.mjs` (CDP extract contract describe block).
- **`fetchRaw` re-validates the ENTRY url, not just redirect hops**: `followRedirects` SSRF-checks each hop, but the original URL was assumed already validated. It was not on every path. Pin: `src/tests/fetch-raw-entry-ssrf.test.mjs`.
- **V8's `JSON.parse` error echoes the offending input**: `Unexpected token '}', ..."SEC9","c":}" is not valid JSON` — a window extending BACKWARD from the error position, ~30 chars. Since JSON-LD bodies are page-controlled, a page placing a credential-bearing URL just before the malformed token got its tail into stderr. `format.mjs` now redacts the JSON-LD parse warn. Reproduce before "fixing" this class — the `Expected ',' or '}'` / `Unterminated string` shapes are position-only and echo nothing.
- **The redaction source-scan must cover the COMMA form, not just the template hole**: `console.error('x:', err.message)` has no `${...}` hole, so a token regex built on `\$\{(\w+\??\.message|msg)\}` is structurally blind to it. Five real sites sat in that hole (mcp.mjs ×4, format.mjs ×1) with the scan green over all of them. The scan now flags a bare `<ident>.message` argument too, matching ANY identifier for the same reason the template pass does — a hardcoded `err|e` allowlist was an earlier version of this exact bug. Mutation-verified both ways: RED on a planted comma-form leak, GREEN on restore. **A source-scan pin is decorative until proven able to fail — plant the bug, confirm RED, then trust it.**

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
| `PAGEHAUL_LLM_PROVIDER` | `openai` | LLM provider for extraction: openai \| anthropic |
| `PAGEHAUL_LLM_KEY` | — | API key for LLM extraction (env var only) |
| `PAGEHAUL_LLM_MODEL` | — | Model override for LLM extraction |
| `PAGEHAUL_LLM_URL` | — | Custom LLM API endpoint URL |
| `PAGEHAUL_CAPTCHA_KEY` | — | API key for 2captcha-compatible CAPTCHA token service (no key → solvers report honestly, never silently skip) |
| `PAGEHAUL_CAPTCHA_URL` | `https://2captcha.com` | Base URL of a 2captcha-compatible token service |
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


