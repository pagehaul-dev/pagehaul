# Changelog — pagehaul

<a href="https://semver.org"><img src="https://img.shields.io/badge/SemVer-2.0.0-brightgreen?style=flat" alt="Semantic Versioning"></a>

All notable changes to pagehaul are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.13](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.12...pagehaul-v0.2.13) (2027-01-02)


### Bug Fixes

* add crash and sentinel guards in format-pipeline.mjs ([#99](https://github.com/pagehaul-dev/pagehaul/issues/99)) ([8ad4a15](https://github.com/pagehaul-dev/pagehaul/commit/8ad4a1529e7ff21e5c7e320f946427e394e60482))

## [0.2.12](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.11...pagehaul-v0.2.12) (2027-01-01)


### Bug Fixes

* **browser:** harden pool lifecycle, shutdown, latch ([#93](https://github.com/pagehaul-dev/pagehaul/issues/93)) ([12b927d](https://github.com/pagehaul-dev/pagehaul/commit/12b927d13387c169d4e963d3d9dc01c64ae49ce2))
* **cli,mcp:** restore CLI/MCP parity for batch output, proxy, sitemap, init, MCP output gate ([#90](https://github.com/pagehaul-dev/pagehaul/issues/90)) ([d16d014](https://github.com/pagehaul-dev/pagehaul/commit/d16d014d338d01ed6d7092b34b9e1a497ca7564a))
* **config,doctor:** harden config and engine checks ([#83](https://github.com/pagehaul-dev/pagehaul/issues/83)) ([2c4cd3e](https://github.com/pagehaul-dev/pagehaul/commit/2c4cd3e02ef4fcefa676cc2cbd27b21845347034))
* **crawl,domain-intel,serve:** harden bounds, cancellation, and startup load ([#84](https://github.com/pagehaul-dev/pagehaul/issues/84)) ([dc73759](https://github.com/pagehaul-dev/pagehaul/commit/dc73759e1b9fd5b880a1bf336d11e27202428bc4))
* **deps:** update ws to 8.23.4 and glob to 15.0.14 ([#91](https://github.com/pagehaul-dev/pagehaul/issues/91)) ([76a9787](https://github.com/pagehaul-dev/pagehaul/commit/76a97876c44a3c9d415479615e6e0e900231fbe3))
* **extract,format:** harden fallback, caps, tables, and workers ([#89](https://github.com/pagehaul-dev/pagehaul/issues/89)) ([41306d8](https://github.com/pagehaul-dev/pagehaul/commit/41306d83228b51163de37cf6971500a701a81906))
* **extract,format:** resolve presets, block prototype-shadowing fields, and fix pruning fallback ([#82](https://github.com/pagehaul-dev/pagehaul/issues/82)) ([310b1a1](https://github.com/pagehaul-dev/pagehaul/commit/310b1a19d29b6978314d8ff5b48b71843064d736))
* **fetch:** harden redirect header stripping, body caps, and pre-abort handling ([#88](https://github.com/pagehaul-dev/pagehaul/issues/88)) ([bf2e37e](https://github.com/pagehaul-dev/pagehaul/commit/bf2e37e8c3281448b42449a288159bcd683946cd))
* harden cache, session, config, watch, browser paths ([#94](https://github.com/pagehaul-dev/pagehaul/issues/94)) ([33f5065](https://github.com/pagehaul-dev/pagehaul/commit/33f5065ddcc826e734cae883a571bc88199570b5))
* harden session dir tightening and watch cleanup ([#85](https://github.com/pagehaul-dev/pagehaul/issues/85)) ([22faf06](https://github.com/pagehaul-dev/pagehaul/commit/22faf062f8e24b5dde7c645adcc935d7409aa8e1))
* **quality,tier-walk:** tighten SPA, soft-block, HTML, and tier guards ([#78](https://github.com/pagehaul-dev/pagehaul/issues/78)) ([310f2ed](https://github.com/pagehaul-dev/pagehaul/commit/310f2ed2330e327af450c1e41b033dcc29d031d1))
* **retry,tier-walk:** fail fast on terminal errors ([#92](https://github.com/pagehaul-dev/pagehaul/issues/92)) ([cec498c](https://github.com/pagehaul-dev/pagehaul/commit/cec498c3dfeed05212381d72276adfe64bb43263))
* **robots,proxy,cdp:** harden compliance, proxy privacy, and route failures ([#87](https://github.com/pagehaul-dev/pagehaul/issues/87)) ([5b2b5ee](https://github.com/pagehaul-dev/pagehaul/commit/5b2b5eeac8501479a2307753a3c33159345e7eab))
* **test:** pass t in benchmark and fix pack-bin-smoke ([#95](https://github.com/pagehaul-dev/pagehaul/issues/95)) ([8544799](https://github.com/pagehaul-dev/pagehaul/commit/85447996fb4edd1baae2a9b6fdf5bc113f988d2a))

## [0.2.11](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.10...pagehaul-v0.2.11) (2026-12-28)


### Bug Fixes

* **cache,robots:** harden Cache-Control parsing, ai.txt TTL, robots getState, and sitemap validation ([#73](https://github.com/pagehaul-dev/pagehaul/issues/73)) ([255e2f9](https://github.com/pagehaul-dev/pagehaul/commit/255e2f95c37aed4fb25229b5c0724b9eb32a03ab))
* **cookie-jar:** harden Set-Cookie and redirect host keying ([#70](https://github.com/pagehaul-dev/pagehaul/issues/70)) ([3e53783](https://github.com/pagehaul-dev/pagehaul/commit/3e5378349300050748796b8867756206088e9d1d))
* **deps:** harden html/selector guards and renew domutils exceptions ([#68](https://github.com/pagehaul-dev/pagehaul/issues/68)) ([58d9e49](https://github.com/pagehaul-dev/pagehaul/commit/58d9e49aa25145bfd24022f1093cdc7b1e16ee7d))
* **errors,diagnose:** drop 4 orphan codes; check blocklist file ([#65](https://github.com/pagehaul-dev/pagehaul/issues/65)) ([7dc8dcd](https://github.com/pagehaul-dev/pagehaul/commit/7dc8dcd616def546c42914b524062dc56dd2c651))
* **fetch,browser:** harden transport and browser guards ([#71](https://github.com/pagehaul-dev/pagehaul/issues/71)) ([57cd0cf](https://github.com/pagehaul-dev/pagehaul/commit/57cd0cf7501a84923dd40c56e6a5e9b88a6d9387))
* **observability,mcp,retry:** harden guards and fix /metrics json crash ([#72](https://github.com/pagehaul-dev/pagehaul/issues/72)) ([c07b570](https://github.com/pagehaul-dev/pagehaul/commit/c07b5707ed4ed63b4ead657c0e37dec772911075))
* **sanitize,turndown,tables:** harden CSS, URI, CSV, and nested-table handling ([#74](https://github.com/pagehaul-dev/pagehaul/issues/74)) ([764af35](https://github.com/pagehaul-dev/pagehaul/commit/764af35ea71057259473315777a2fbb5350d1ee0))

## [0.2.10](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.9...pagehaul-v0.2.10) (2026-12-26)


### Bug Fixes

* bound challenge-detection regexes to prevent quadratic backtracking on long single-line inputs ([#60](https://github.com/pagehaul-dev/pagehaul/issues/60)) ([8989c55](https://github.com/pagehaul-dev/pagehaul/commit/8989c554323cbfebd83b196c434f9fbe24219625))
* **crawl,browser:** preserve checkpoint flushes and clean up pool timers ([#59](https://github.com/pagehaul-dev/pagehaul/issues/59)) ([cea55ab](https://github.com/pagehaul-dev/pagehaul/commit/cea55ab4504fd6cd2f8ea083037ed204369559a5))
* **server,mcp:** bound semaphore queues, share scrape cap, harden shutdown ([#57](https://github.com/pagehaul-dev/pagehaul/issues/57)) ([6746eac](https://github.com/pagehaul-dev/pagehaul/commit/6746eac2a5213aa1c7e0a28bd6cacc3890d0be9d))
* **ssrf:** block RFC 3849 2001:db8::/32 and fail-closed hostless URLs ([#61](https://github.com/pagehaul-dev/pagehaul/issues/61)) ([521ad34](https://github.com/pagehaul-dev/pagehaul/commit/521ad344a649a3e52930f736a44f6be174cfe04e))

## [0.2.9](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.8...pagehaul-v0.2.9) (2026-12-25)


### Bug Fixes

* **config:** harden home directory resolution and win32 test gates ([#52](https://github.com/pagehaul-dev/pagehaul/issues/52)) ([47f09fa](https://github.com/pagehaul-dev/pagehaul/commit/47f09fa176767f91a68d3403fba96922fb4b19be))
* **deps:** bump minimatch override to 11.0.22 and align engines.node ([#54](https://github.com/pagehaul-dev/pagehaul/issues/54)) ([490efb5](https://github.com/pagehaul-dev/pagehaul/commit/490efb5fc886e1df3f844c8ee5ff2ab18f6787fd))
* **runtime:** strip sensitive headers on redirects and harden body, pipe, and heap limits ([#55](https://github.com/pagehaul-dev/pagehaul/issues/55)) ([87171ce](https://github.com/pagehaul-dev/pagehaul/commit/87171ceafa730d52dd93f8817f1335ae0ff02ef7))

## [0.2.8](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.7...pagehaul-v0.2.8) (2026-12-24)


### Bug Fixes

* **checkpoint:** reject symlinks when loading checkpoints ([#39](https://github.com/pagehaul-dev/pagehaul/issues/39)) ([ceda89a](https://github.com/pagehaul-dev/pagehaul/commit/ceda89a2d33b1c84e1f19f9f36e4b854002d847c))
* **deps:** override parse5 to 8.1.1 for GHSA-wp8c-jm64-5g84 ([#43](https://github.com/pagehaul-dev/pagehaul/issues/43)) ([8eae4f6](https://github.com/pagehaul-dev/pagehaul/commit/8eae4f67056f2bcfabf8fcd70518218af80eb59b))
* **format:** enforce DOM depth, node count, and pre-clean HTML length caps ([#50](https://github.com/pagehaul-dev/pagehaul/issues/50)) ([4d62953](https://github.com/pagehaul-dev/pagehaul/commit/4d62953478818d441b5578a049f9eb2885138fd5))

## [0.2.7](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.6...pagehaul-v0.2.7) (2026-12-20)


### Bug Fixes

* **browser:** cap browser admission by cgroup memory limit, not physical RAM ([#35](https://github.com/pagehaul-dev/pagehaul/issues/35)) ([df31d05](https://github.com/pagehaul-dev/pagehaul/commit/df31d050680c8dab7f0c6595f048341372ce82e7))
* **config:** resolve home dir cross-platform and skip cwd-relative fallback ([#37](https://github.com/pagehaul-dev/pagehaul/issues/37)) ([3e82a30](https://github.com/pagehaul-dev/pagehaul/commit/3e82a301f9cc668a529acf4643c1796efbcc249f))

## [0.2.6](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.5...pagehaul-v0.2.6) (2026-12-20)


### Bug Fixes

* **watch:** scope hash keys, clean up temp files on error, and fix signal listener teardown ([#33](https://github.com/pagehaul-dev/pagehaul/issues/33)) ([b34ddaa](https://github.com/pagehaul-dev/pagehaul/commit/b34ddaa4b0e525c4cc4a9d6b1a311c02adb9841a))

## [0.2.5](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.4...pagehaul-v0.2.5) (2026-12-20)


### Bug Fixes

* **crawl/cache:** order response check before cache, forward skipThrottle, fix attr: prefix and cache overwrite sizing ([#32](https://github.com/pagehaul-dev/pagehaul/issues/32)) ([a0d9986](https://github.com/pagehaul-dev/pagehaul/commit/a0d99866325cede8a67c8a8def74bf7d3caea330))
* **protocol:** harden MCP JSON-RPC, redirects, HTTP dedup/status, and server lifecycle ([#30](https://github.com/pagehaul-dev/pagehaul/issues/30)) ([0ee2471](https://github.com/pagehaul-dev/pagehaul/commit/0ee2471b584cb47168401e22bb74b44691eceef1))

## [0.2.4](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.3...pagehaul-v0.2.4) (2026-12-19)


### Bug Fixes

* **security:** harden SSRF, proxy validation, DoH IPv6, and Host handling ([#28](https://github.com/pagehaul-dev/pagehaul/issues/28)) ([8141a3e](https://github.com/pagehaul-dev/pagehaul/commit/8141a3e59a361d2899b7996e381c005a5cf719e1))

## [0.2.3](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.2...pagehaul-v0.2.3) (2026-12-18)


### Bug Fixes

* escape backslashes before markdown chars and triage CodeQL alerts ([#19](https://github.com/pagehaul-dev/pagehaul/issues/19)) ([f5845c2](https://github.com/pagehaul-dev/pagehaul/commit/f5845c2f69b5ad8218b0be22f8821ffca1f8bc2b))

## [0.2.2](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.1...pagehaul-v0.2.2) (2026-12-18)


### Bug Fixes

* accumulate repeated --extract flags, clean CLI stdout/stderr UX, and stabilize startup tests ([#16](https://github.com/pagehaul-dev/pagehaul/issues/16)) ([b068dc3](https://github.com/pagehaul-dev/pagehaul/commit/b068dc39bf299861a7076e5053d96e72d88e71b5))
* **ci:** resolve benchmark-relative --node-dir paths in aggregate CI step ([#18](https://github.com/pagehaul-dev/pagehaul/issues/18)) ([2de32f7](https://github.com/pagehaul-dev/pagehaul/commit/2de32f7f12b951575114f2a763c13694a66b670a))

## [0.2.1](https://github.com/pagehaul-dev/pagehaul/compare/pagehaul-v0.2.0...pagehaul-v0.2.1) (2026-12-17)


### Bug Fixes

* **ci:** switch release to OIDC trusted publishing, fix SBOM, benchmark aggregate, and version sync ([2d31bfb](https://github.com/pagehaul-dev/pagehaul/commit/2d31bfb6ba3fc4a48cd70d85d3590c3119237de1))

## [0.2.0] — 2026-11-17

**First public release.** The 0.0.x and 0.1.x lines were developed privately and never published
to npm — 0.2.0 is the first version on the public registry. The entries below describe how it got
here, not migrations you need to make. Pre-release history is preserved under Development History.

### Added
- **New fetch module architecture** — `lib/fetch.mjs` is now a re-export facade decomposed into 8 focused modules: `fetch-agents`, `fetch-body`, `fetch-cookies`, `fetch-hints`, `fetch-light`, `fetch-raw`, `fetch-redirects`, `fetch-transport`, `fetch-ultralight`. Improves testability, maintainability, and tree-shaking.
- **New crawl module architecture** — `lib/crawl.mjs` decomposed into focused siblings: `crawl-checkpoint.mjs`, `crawl-frontier.mjs`. Priority-scored frontier (best-first, not BFS) with binary heap (`_heapPush`/`_heapPop`) for O(n log n) performance.
- **Fetch transport abstraction** — Unified `_normalizeTransportError` classifier in `fetch.mjs` handles all transport failure shapes (impit Rust errors without `.code`, undici TypeErrors with `.cause.code`, AbortError, TimeoutError). A dead proxy fails closed with a coded error; retrying without the proxy requires an explicit `proxyFallback: true` opt-in.
- **All-shapes transport wrap** — Every transport failure wrapped as coded `PagehaulError` with honest suggestion. Non-transport errors (HTTP 4xx/5xx) rethrown without wrapping.
- **Tier-aware refusal suggestions** — Error suggestions now reflect current tier ("try `--tier=browser`" instead of generic suggestion).
- **Honest error suggestions** — HTTP 401/403/404/429 errors suggest "check credentials", "check URL exists", "try again later" instead of generic "check network".
- **Warm-pool liveness probe** — `_getWarmBrowser` calls `browser.contexts()` before handout to detect dead/zombie browsers and relaunch instead of crashing.
- **Browser scratch lifetime bound to browser** — Per-scrape `TMPDIR` created in `browser-runner.mjs` bound to browser via WeakMap, reaped in `forceKillChromium`'s `finally` across all 7 warm-pool kill paths. Prevents `ILL_ILLOPN` on warm reuse after tmpdir vanish.
- **Circuit probe latch fix** — Half-open probe latch released on every exit path (`finally`, not `catch`). Prevents healthy engine reported as `BROWSER_UNAVAILABLE`.
- **Browser close timer bound** — Lifecycle close path timer bounds hung `browser.close()`; timer armed and cleared on both branches.
- **CDP extract contract** — `extractFromContext` returns `{ content, finalUrl }`, never `html`. `--cdp-endpoint` branch fixed to read correct fields.
- **fetchRaw entry SSRF re-validation** — Original URL re-validated, not just redirect hops.
- **JSON-LD parse warn redaction** — V8's JSON.parse error echoes offending input (~30 chars back); parse warn now redacts to prevent credential leakage from malformed JSON-LD.
- **Redaction source-scan hardened** — Flags bare `<ident>.message` argument form (comma form), not just template holes. Mutation-verified RED on planted leak.

### Breaking Changes
- **Exit codes reflect content failure** — Challenge/WAF-blocked pages exit non-zero. Previously challenge pages exited 0, masking silent failures from AI agent retry logic.
- **Module imports changed** — Direct imports from decomposed fetch/crawl modules now required (e.g., `import { fetchLight } from './lib/fetch-light.mjs'`). Barrel re-exports removed from `lib/fetch.mjs` and `lib/crawl.mjs`.

### Security
- **Acceptance-layer redesign** — `assessFinalOutput` in `engine.mjs` runs on visible converted payload (post-Readability/cheerio), not raw HTML. Fixes MediaWiki script-interior false positives, accepts small-valid pages without escalation, completes CAPTCHA walk in auto mode. Rule 5: zero-prose payloads refuse at every tier.
- **Cookie-gate challenge vocabulary** — `_SOFT_BLOCK_PATTERNS` expanded with cookie-gate markers (`cookies are required`, `enable cookies`). Browser tier gets one bounded retry (≤3s wait or networkidle, one re-navigate). Crawl per-page path gets same bounded retry.
- **Rate limiter single-count** — Removed all four per-handler guards in `serve-handlers.mjs`. Global guard in `serve.mjs` is now the single chokepoint; effective limit matches `PAGEHAUL_RATE_MAX` instead of being halved.
- **Dynamic rate-limit text** — 429 response body names effective limit (`RATE_MAX` interpolated) instead of hardcoded "30 requests/minute".
- **Robots/sitemap WAF_BLOCKED propagation** — `fetchRaw` surfaces `WAF_BLOCKED` errors from robots.txt/sitemap fetches instead of swallowing into silent empty-rules defaults.
- **Crawl error codes + checkpoint on throw** — `crawl.mjs` preserves inner error codes on abort and saves checkpoint on throw path, preventing data loss on interrupted crawls.
- **Proxy-fallback transport classifier** — Shared `_normalizeTransportError` classifies all transport failure shapes. Proxy failures surface as coded errors instead of raw transport errors, and the proxy is never dropped for a retry unless `proxyFallback: true` is passed.
- **CDP SSRF route import** — `connectCdp` uses named import `{ _setupSsrfRoute }` from `browser.mjs`. SSRF route now applies to all contexts, including pre-existing ones.
- **DOMPurify hierarchical base URL** — Sanitizer Window uses hierarchical base URL, preventing `ERR_INVALID_URL` on relative `href` attributes during HTML sanitization.

### Fixed
- **XHR empty capture** — `--capture-xhr` now emits `xhr: []` when capture yields zero results.
- **Bulk scrape all-fail isError** — `bulk_scrape` MCP tool sets `isError: true` when all URLs in a batch fail.
- **Watch hash dir env var** — `watch.mjs` honors `PAGEHAUL_WATCH_HASH_DIR` env var via lazy accessor.
- **Crawl done-log page count** — Done-log counts actually fetched pages.
- **Extract field value cap** — Field values from CSS extraction capped at 1MB with `[truncated]` marker.
- **Review findings remediation** — Dead HTML code path removed, overbroad cookie vocabulary narrowed, proxy-fallback guard tightened, watch export fixed, SSRF re-validation added, env knob clamping applied.
- **Warm-pool page count carried** — `returnToPool` takes page count; `getWarmBrowser` hands it back. 50-page cap (`_WARM_MAX_PAGES`) now enforced.
- **Speculative tier racing** — `autoEscalate` speculative racing fixed (light wins when fast with good content, balanced wins when light slow with SPA content, resolves when light yields null before balanced launches).

### Removed
- **`lib/public.mjs`** — Dead code (268 bytes) that duplicated `serve.mjs` inline route table with zero imports anywhere. Not in public API.
- **Comparison and migration pages** — `docs/comparisons/` and `docs/migration/` (9 files, 1,477 lines) are not part of this release. They carried claims about other projects that could not be kept true on a release schedule — one stated another project had no CLI or MCP server when it has both, others pointed at an MCP invocation that hangs a stdio client. They return after the 0.2.1 reference sweep, rewritten against a dated claim inventory.

### Chore
- **Test count** — 3,666 executed cases across 277 test files (Node 25 / Linux; 66 gated: live E2E, container, and feature gates; 0 failures in a clean run; PAGEHAUL_E2E=1 enables live-network E2E tests). Docs carry the static `it()` count (~2,478) — the reproducible figure.
- **Release gate** — 9/9 checks pass (`scripts/release-gate-check.mjs`).
- **Mock-surface parity** — Census asserts exactly 90 factory call sites; hand-written project-module mocks = 0 (empty family).
- **Pin-test convention** — Family-parametrized pin tests loop sibling family, mock-free (real error shapes: hang servers, flushed-partial-body routes, `.invalid` TLDs).

## [0.1.1] — 2026-09-22 (private, never published)

### Added
- **Monitor/Watch mode** — `pagehaul watch <url> --interval=5m` CLI, MCP `watch` tool (single-shot content change detection), HTTP `GET /watch?url=...&interval=5m`. Hash-based change detection with optional diff output. Store in `.pagehaul/watch/` directory.
- **Streaming JSONL export** — `--format=jsonl` for streaming crawl output. Writes one JSON object per line per-yield instead of accumulating all results in memory. Reduces peak memory for large crawls.
- **Docker images** — `pagehaul/pagehaul:lite` (~80MB, HTTP tiers only, Node 20 Alpine) and `pagehaul/pagehaul:full` (~450MB, includes Chromium, Node 20 Debian). Multi-arch (amd64 + arm64). CI builds on tag push to GHCR.
- **CDP connection** — `--cdp-endpoint` flag to connect to an existing browser via Chrome DevTools Protocol. Localhost-only (SSRF-enforced). Bypasses warm pool — externally-owned browsers are not tracked. SSRF route interception applied to all contexts.
- **DNS-over-HTTPS** — `PAGEHAUL_DNS_OVER_HTTPS=1` enables DoH resolution via Cloudflare (1.1.1.1) or Google (8.8.8.8). All resolved addresses pass through SSRF validation and populate DNS cache. Opt-in only.
- **Bulk scrape MCP tool** — `bulk_scrape` tool for multi-URL scraping (max 5). Sequential processing with 2-slot semaphore. Per-URL error isolation, per-URL cookie jar, SSRF validation on every URL.
- **Pause/Resume with Ctrl+C** — SIGINT during crawl saves checkpoint automatically. Resume with `--checkpoint` flag. Uses shared `_watchState` object for safe mid-await state capture.
- **LLM-based extraction** — Multi-provider LLM extraction via `PAGEHAUL_LLM_KEY` env var. OpenAI-compatible (default) and Anthropic (non-streaming v1) providers, selected via `PAGEHAUL_LLM_PROVIDER`. `|llm:<prompt>` syntax in extract spec for natural-language field extraction with schema descriptions forwarded to JSON Schema for higher accuracy. `--llm-extract` CLI flag and `llmExtract=true` HTTP query param. `--llm-model` to override model. `_fetch` injection seam for testable HTTP calls.
- **SSRF on LLM endpoints** — `assertUrlSafe` validates outbound LLM API URLs before fetch, preventing SSRF via crafted `PAGEHAUL_LLM_URL`. Placed outside try/catch per fail-closed pattern.
- **TypeScript declarations** — Complete `.d.ts` for all public API exports: `scrapeUrl`, `crawl`, `extract`, `llmExtract`, `bulkScrape`, `PagehaulError` with all 16 error codes. Type-check validation test.

### Security
- **ANSI terminal-injection hardening** — `_ANSI_REGEX` in `format.mjs` now strips all sequence types: CSI (`ESC [`), OSC (`ESC ]`), DCS (`ESC P`), APC (`ESC _`), PM (`ESC ^`), and SS2/SS3 (`ESC N/O`). OSC/DCS/APC can inject terminal links and hyperlinks, not just CSI. (VULN-1 remediation)
- **DEL/C1 control character stripping** — `_stripControlChars` extended to remove DEL (`\x7f`) and C1 control range (`\x80-\x9f`), closing terminal-control injection gaps beyond the base C0 range. (VULN-2 remediation)
- **Log injection fix** — Comprehensive ANSI strip applied across sitemap output and all log/error paths, matching the `cli-utils.mjs:_sanitizeControlChars` range. `_stripControlChars` intentionally preserves tab (`\x09`) and newline (`\x0a`) as they are valid in markdown output. (VULN-9 remediation)
- **Security docs updated** — SECURITY.md and root documentation shadows updated to reflect the hardened ANSI/control-character mitigation surface.

### Fixed
- **`--cdp-endpoint` wiring** — Wired the `--cdp-endpoint` CLI flag through `buildScrapeOpts` → `runScrape` into the CDP bypass branch. Connects `connectCdp` → `extractFromContext` → `cdp.close()` so the flag is no longer dead.
- **Watch interval validation** — `--interval=abc` no longer causes a ~1ms tight loop. CLI now clamps with `Number.isFinite(rawInterval) && rawInterval >= 1000` guard, falling back to the 5-minute default.
- **CDP SSRF route cleanup** — `connectCdp` wraps SSRF route setup in try/catch; on failure, calls `browser.close()` before rethrowing so a partial browser doesn't leak.
- **Watch signal handling** — `watchLoop` now handles `SIGTERM` and `SIGHUP` in addition to `SIGINT` for clean shutdown in containers and background processes.
- **Watch atomic hash writes** — `saveHash` writes to a `.tmp` file then renames, preventing corruption from crashes mid-write.
- **Bulk scrape error messages** — `bulkScrape` catch block forwards `err.message` instead of a generic fallback, giving MCP callers the actual failure reason.
- **TypeScript declarations** — Fixed `connectCdp` return type to include `browser`, `contexts`, `isConnected`, `close`. Fixed `resolveViaDoH` return type to `Promise<string[] | null>`.
- **Ad-blocklist dead code** — Removed unused `AD_TRACKER_DOMAINS` object (16k-entry inline map) that was superseded by the lazy JSON import. ~500KB less module weight.
- **TDZ (temporal dead zone) bug** — Resolved a flagged temporal-dead-zone issue surfaced by the pre-ship audit; variable initialization ordering corrected.
- **Config proxy warning** — `scrape.config.json` now emits a warning when a proxy is configured via config file, aligning behavior with the proxy-via-API-only rule (never `--proxy-server` CLI for Firefox).
- **MCP exit code handling** — MCP server now sets the correct `exitCode` on shutdown paths.
- **`assertUrlSafe` helper** — Extracted as a shared helper for consistent URL-safety assertions across entry points.
- **SPDX header fixes** — Missing/inconsistent SPDX headers corrected in the audit pass.
- **Test fixes** — Audit-flagged test issues resolved (docs, tests).
- **Docs fixes** — Audit-flagged documentation issues resolved.
- **CDP SSRF route import** — `connectCdp` now uses named import `{ _setupSsrfRoute }` from `browser.mjs` instead of destructuring a non-existent default export. SSRF route now applies to all contexts, including pre-existing ones. (F23, 7b0bd7c)
- **DOMPurify hierarchical base URL** — Sanitizer Window uses hierarchical base URL, preventing `ERR_INVALID_URL` on relative `href` attributes during HTML sanitization. (F17, e47c8ee)
- **Proxy-fallback transport classifier** — Shared `_normalizeTransportError` in `fetch.mjs` classifies all transport failure shapes (impit Rust errors without `.code`, undici TypeErrors with `.cause.code`, AbortError, TimeoutError). Proxy failures now surface as coded errors instead of raw transport errors, and the proxy is never dropped for a retry unless `proxyFallback: true` is passed. (F22, b01d479)
- **All-shapes transport wrap** — Every transport failure is now wrapped as a coded `PagehaulError` with an honest suggestion. Non-transport errors (HTTP 4xx/5xx) are rethrown without wrapping. (F8, 3b7ec48)
- **Honest error suggestions** — HTTP 401/403/404/429 errors now suggest "check credentials", "check URL exists", or "try again later" instead of the generic "check network". (F7, d1e552f)
- **Rate limiter single-count** — Removed all four per-handler guards in `serve-handlers.mjs`. The global guard in `serve.mjs` is now the single chokepoint, so effective limit matches `PAGEHAUL_RATE_MAX` instead of being halved. (F27, 03cc854)
- **Robots/sitemap WAF_BLOCKED propagation** — `fetchRaw` in `fetch.mjs` now surfaces `WAF_BLOCKED` errors from robots.txt and sitemap fetches instead of swallowing them into silent empty-rules defaults. (F24, 4d08515)
- **Crawl error codes + checkpoint on throw** — `crawl.mjs` preserves inner error codes on abort and saves checkpoint on the throw path, preventing data loss on interrupted crawls. (F25, 6e0b9f3)
- **Dynamic rate-limit text** — The 429 response body now names the effective limit (`RATE_MAX` interpolated) instead of hardcoding "30 requests/minute". (F28, 4164b90)
- **XHR empty capture** — `--capture-xhr` now emits `xhr: []` when capture yields zero results, making it distinguishable from the flag being ignored. (F21, e338817)
- **Tier-aware refusal suggestions** — Error suggestions now reflect the current tier ("try `--tier=browser`" instead of "try `--tier=balanced`" while already on balanced). (M1, bb45fe2)
- **Bulk scrape all-fail isError** — `bulk_scrape` MCP tool now sets `isError: true` when all URLs in a batch fail, so MCP clients see the failure. (M2, 5b42065)
- **Watch hash dir env var** — `watch.mjs` honors `PAGEHAUL_WATCH_HASH_DIR` env var via lazy accessor instead of a dead hardcoded constant. (M3, 02de1dd)
- **Crawl done-log page count** — Done-log now counts actually fetched pages instead of relying on a checkpoint-gated accumulator that lied. (M4, 7b637de)
- **Warm-pool liveness probe** — `_getWarmBrowser` calls `browser.contexts()` before handout to detect dead or zombie browsers and relaunch instead of crashing the next scrape. (F31, 25ab2bc)
- **Extract field value cap** — Field values from CSS extraction are now capped at 1MB with `[truncated]` marker, preventing container-matched selectors from exploding output. (F26, 161c155)
- **Review findings remediation** — Dead HTML code path removed, overbroad cookie vocabulary narrowed, proxy-fallback guard tightened, watch export fixed, SSRF re-validation added, env knob clamping applied. (cc0cba1)

### Campaign v2 fixes (September 2026)
> **Breaking:** Exit codes now reflect content failure — challenge/WAF-blocked pages exit non-zero. Previously challenge pages exited 0, masking silent failures from AI agent retry logic.
- **F1 — MCP bin guard** — Verified MCP tools work against installed global bin via `scripts/pack-bin-smoke.mjs` and `tests/phase3-mcp-regression.mjs`.
- **F2 — Browser-tier memory tracking** — Warm-pool admission gated on RSS hysteresis: drains warm pool at 90%, blocks Chromium launch at ≥95% (`critical`), recovers at ≤85%. Reservation counter (`_pendingLaunches`) is serialized inside the admission lock; test-only live-binding accessors exported (`_getPendingLaunches`/`_setPendingLaunches`).
- **F2b — Outcome gate** — Challenge/WAF content gated at 4 chokepoints (`scrapeUrl`, `autoEscalate`, `extractStructured`, CLI handler): `CONTENT_BLOCKED`/`CONTENT_TOO_SHORT` fire before stdout, exit code reflects content failure. Gate scores the format-aware payload (JSON `content` field, HTML tag-stripped text) — exit code no longer depends on output format.
- **F3 — Timeout floor** — `normalizeTimeout` clamps to `MIN_TIMEOUT_MS = 100` (120s max), applied at the shared chokepoints (`scrapeUrl`, `crawl` per-page, HTTP `parseScrapeQuery`). Prevents FATAL on `--timeout=10`; previously HTTP bypassed via raw `Math.min` and MCP had no timeout param at all.
- **F8 — Sitemap discovery** — `discoverSitemapUrl` probes robots.txt `Sitemap:` directive then `/sitemap.xml` probe. All 3 entry points (CLI, HTTP, MCP) gain discovery fallback.
- **F9 — Robots group scoping** — RFC 9309 compliant: consecutive `User-agent:` lines form one group; only matching group's rules apply; rules before the first `User-agent:` line are ignored (promoting them to an implicit `*` group shadowed real `*` rules — robots bypass). Verified by `tests/regression/robots-groups.test.mjs`.
- **F10 — Ad-blocklist** — 16k curated domains (Peter Lowe + Dan Pollock). O(depth) suffix matching. Generated by `scripts/build-blocklist.mjs`.
- **F11a — Tier forwarding, all entry points** — User `--tier` cap forwarded CLI → crawl with `Math.min` cap; HTTP `/crawl?tier=` and MCP `crawl` tool now parse, validate (fail-closed `INVALID_TIER`), and forward it too. Invalid tier strings previously disabled the cap entirely. `--tier=ultralight` never launches Chromium.
- **F13 — DNS-rebinding TOCTOU (light tier)** — `resolveAndPin` validates AND pins IP; undici `Agent` with custom `lookup` pins the connection on the light tier. Residual unpinned surface documented in SECURITY.md (impit tier-0, browser tier, proxy, robots/sitemap fetchers).
- **Fidelity floor** — `live-harness.mjs` judge catches stub-pass (e.g. amazon 578 chars vs 34.5K baseline) via `fidelityFloor` expect option and `pass-degraded` verdict. Evaluated on the pass path only — genuine failures are no longer relabeled as degraded output.
- **Hostile MCP regression** — `tests/phase3-mcp-regression.mjs`: 4 security tests (unknown method, `__proto__` tool, hostile JSON-RPC forms, SSRF metadata) run against installed bin.
- **README truth pass** — 4 false claims restored with evidence references. Docker recipe fixed (`pagehaul scrape` → `node src/scrape.mjs scrape`).
- **Publish gate** — `docs/PUBLISH-GATE-V2.md` (F-ids aligned to this changelog) certifies the campaign fixes, pack-bin-smoke PASS, dns-rebind regression PASS; status CONDITIONAL pending the manual 2.7GB soak run.

### Council follow-ups (September 2026 — validation + regression hunt)
- **Sitemap probe hardening** — `/sitemap.xml` probe uses `redirect: 'manual'` (auto-follow skipped per-hop SSRF revalidation) and a truncate-not-throw 256-byte snippet reader (the old 1KB cap threw on every real sitemap — step-3 discovery was dead code).
- **Crawl skips WAF-challenged pages** — `pagesSkipped` now actually skips: challenge pages are no longer yielded or link-extracted (previously counted-then-yielded, so challenge links polluted the frontier and the skip log lied).
- **ProxyAgent pool reuse** — Light-tier proxy connections use a per-proxy-URL LRU cache (max 5) instead of one never-closed `ProxyAgent` per request.
- **Vacuous test fixes (mutation-verified)** — `browser-admission.test.mjs` mutated a dead local copy of `_pendingLaunches` (exported primitive snapshot); now uses live-binding accessors and asserts the reservation flips admission. `dns-rebind-regression.test.mjs` mocked the unit under test; rewritten to pin a reserved-TLD hostname to a local server so the request only succeeds if the pin is consumed.
- **Crawl timeout plumbing** — `crawl()` accepts `timeout` (normalized) and threads it to every page fetch; CLI `--timeout` for crawl is no longer dead.
- **pack-bin-smoke cleanup** — the packed `.tgz` is removed from `src/` on completion (was gitignored residue accumulating per run).

### Changed
- **Session-identity cleanup** — Removed the stale session-identity logic in favor of the canonical session management in `session.mjs`.
- **`scrapeUrl` JSDoc** — Documented the `scrapeUrl` signature/behavior to match the actual implementation.
- **Acceptance-layer redesign** — `assessFinalOutput` in `engine.mjs` now runs on the visible converted payload (post-Readability/cheerio), not raw HTML. Fixes MediaWiki script-interior false positives (F15), accepts small-valid pages without escalation (F30), and completes the CAPTCHA walk in auto mode instead of short-circuiting at HTTP tier (F5). Added Rule 5: zero-prose payloads refuse at every tier. (T15, 893f873)
- **Cookie-gate challenge vocabulary** — `_SOFT_BLOCK_PATTERNS` in `quality.mjs` expanded with cookie-gate markers (`cookies are required`, `enable cookies`). Browser tier gets one bounded retry (≤3s wait or networkidle, one re-navigate) for cookie-gate and client-challenge pages. Crawl per-page path gets the same bounded retry. (T16, 95be610)

### Chore
- **Doc sync system** — Root `CLAUDE.md` / `AGENTS.md` are generated from canonical local sources; a drift check keeps them in sync before release.

## [0.1.0] — 2026-08-30 (private, never published)

> Developed privately; never published to npm or GitHub. Version numbering was reset from internal pre-release (1.x/2.x).
> Pre-release history is preserved below under Development History.

### Added
- **4-tier auto-escalation** — ultralight (impit TLS fingerprint HTTP) → light (native fetch) → balanced (Chromium + patchright fingerprint coherence) → heavy (Chromium full). Auto mode escalates only when quality gate fails
- **MCP server** — Model Context Protocol over stdio with 6 tools: `scrape`, `crawl`, `extract`, `map`. Native integration for Claude, Cline, Codex, Windsurf
- **HTTP server** — `pagehaul serve` starts localhost API on port 7717 with `/scrape`, `/crawl`, `/extract`, `/map`, `/health` endpoints
- **Programmatic API** — `lib/index.mjs` exports `scrapeUrl()`, `crawl()` (generator), `extractStructured()` for library use
- **Structured JSON logging** — `createLogger({module})` factory in `lib/logger.mjs`. Opt-in JSON via `JSON_LOG=true`
- **Prometheus /metrics endpoint** — `lib/metrics.mjs` tracks uptime, request counts (ok/error), active scrapes, RSS memory
- **Deep health check** — `/health?deep=true` probes DNS resolution, memory usage, and tier availability
- **Browser circuit breaker** — Per-engine circuit breaker in `lib/browser.mjs`. 3 consecutive failures → OPEN for 60s → HALF_OPEN single probe
- **Crawl memory guard** — Warning at 200MB RSS, hard stop at 400MB RSS in BFS crawl loop
- **Docker support** — Multi-stage Dockerfile with non-root `pagehaul` user, docker-compose.yml with 2G memory limit
- **Browser auto-detection** (`lib/detect.mjs`): Detects installed Chromium, Google Chrome, Firefox, and Microsoft Edge. `--browser` flag for explicit selection
- **Proxy rotation** — File-based proxy lists with round-robin. HTTP and SOCKS5. Env var support (`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`). Weighted and random strategies
- **UA rotation** — 40 real Chrome/Firefox/Edge user agents, random per request
- **CAPTCHA detection** — Detects reCAPTCHA, hCaptcha, Cloudflare Turnstile, generic CAPTCHA
- **WAF detection** — `lib/waf.mjs` detects 9 WAF vendors (Cloudflare, Akamai, AWS WAF, Imperva, DataDome, PerimeterX, F5 BIG-IP, Sucuri, Barracuda)
- **Structured extraction** — Multi-field CSS extraction via `--extract` — field=selector|attr format
- **BFS deep crawl** — Configurable depth, page limit, same-domain scoping, checkpoint/resume
- **Config file support** — `scrape.config.json` in cwd or `~/.scrape/config.json`. CLI flags always override
- **Batch mode** — Process URL lists from file. Continues past failures. Configurable concurrency
- **SSRF protection** — Blocks private IPs, link-local, cloud metadata endpoints (169.254.169.254). Per-hop redirect validation. IPv6 support including Teredo/6to4 blocking
- **URL redaction** — All URLs in logs and error messages use `redactUrl()` — credentials and tokens stripped
- **Timing-safe auth** — Bearer token comparison uses `crypto.timingSafeEqual` when bound to non-loopback
- **CRLF header injection prevention** — `validateHeader()` rejects CR/LF in header names and values
- **openGraph/twitterCard prototype pollution guard** — Blocks `__proto__`, `constructor`, `prototype` from meta extraction
- **Disk cache** — 5-minute TTL, LRU eviction at 100 entries
- **Rate limiting** — Configurable inter-request delay. Per-domain throttling for crawl mode
- **Error classification** — SSL non-retryable, rate limit backoff, OOM bail. `PagehaulError` class with 17 typed error codes
- **Token budget** — `SCRAPER_MAX_TOKENS` env var truncates markdown output
- **Login wall detection** — Detects "sign in to continue", "members only", captcha pages
- **Content scoring** — Text density heuristic (0-100) for quality assessment
- **Screenshot capture** — `--screenshot` saves full-page PNG (browser tiers)
- **Context isolation** — Incognito browser contexts prevent cookie/state leakage
- **Session persistence** — `--session=<name>` preserves cookies/login state across scrapes via Playwright `userDataDir`
- **WebRTC leak prevention** — `--block-webrtc` disables WebRTC to prevent real IP leaks through STUN/TURN
- **Canvas fingerprint noise** — `--canvas-noise` injects uniform random noise into canvas fingerprint
- **Google referer header** — `--google-search` sends Google Referer on HTTP tiers
- **Ad/tracker blocking** — `--block-ads` blocks ~300 known ad and tracker domains
- **CAPTCHA/Turnstile detection and reporting** — detects Cloudflare Turnstile interstitials and reports them; no solver ships (`--solve-cf` is reserved and inert)
- **Mixed-mode tier routing** — `--tier-hint=<file>` maps domains to max tiers for crawl
- **npm provenance** — Sigstore-backed build attestation via `npm publish --provenance`
- **Pre-commit hooks** — Git hooks (`.githooks/`) run ESLint + Prettier on staged `.mjs` files
- **TypeScript declarations** — `lib/index.d.ts` with types for all exports
- **Benchmark script** — `bench.mjs` measures tier performance across public URLs
- **URL fuzz tests** — 69 adversarial tests for SSRF bypass attempts
- **Security regression test suite** — 19 tests covering CRLF validation, prototype pollution, cookie jar, throttling
- **~1,180 tests** — Unit, integration, adversarial, security, performance, edge-case, E2E, and reliability suites
- **SKILL.md** — AI agent onboarding document for Claude Code / Cursor integration
- **docs/pagehaul-vs-competitors.md** — Feature comparison against Crawl4AI, fastCRW, and Scrapling
- **docs/migration/** — Migration guides from 5 competitors with difficulty ratings and index page
- **docs/recipes/** — Recipe gallery with 10 usage patterns and index page
- `session-sweep` and `session-list` CLI subcommands for session lifecycle management
- `--dry-run` flag for `session-sweep`; `--all` flag for `session-list`
- `--session-clear` flag for persistent browser sessions
- 5 session management env vars: `PAGEHAUL_SESSION_TTL_HOURS`, `PAGEHAUL_SESSION_MAX`, `PAGEHAUL_SESSION_SWEEP_ENABLE`, `PAGEHAUL_SESSION_SWEEP_DISABLE`, `PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT`
- Opt-in periodic server sweep via `PAGEHAUL_SESSION_SWEEP_ENABLE=1`
- Docker tmpfs ceilings for sessions (128MB) and temp (256MB)
- **lazy-deps.mjs** — Shared lazy loaders for cheerio and DOMPurify (deduplicated from format/extract/crawl/quality)
- **errors.mjs** — 11 new structured error codes: `BROWSER_POOL_EXHAUSTED`, `BROWSER_POOL_RESTART_FAILED`, `BROWSER_POOL_CRASHED`, `ROBOTS_BODY_TOO_LARGE`, `PROXY_UNKNOWN_STRATEGY`, `BROWSER_NOT_FOUND`, `CRAWL_TIER_HINT_FAILED`, `SESSION_INVALID_NAME`, `SESSION_SWEEP_DISABLED`, `SESSION_SWEEP_ROOT`, `SESSION_IN_USE` (17 → 34 total)

### Changed
- **extract.mjs** — `_SIMILARITY_THRESHOLD` bumped 0.35 → 0.4 (eliminates false-positive on zero-class-overlap elements)
- **extract.mjs** — `_sanitizeFragment` rewritten: cheerio primary sanitizer + DOMPurify defense-in-depth with corruption guard for happy-dom backend
- **extract.mjs** — Removed dead code: `extractWithSchema` and `_validateSchema` (never exported, never called)
- **format.mjs / crawl.mjs / quality.mjs / extract.mjs** — Imports migrated to `lazy-deps.mjs` for shared cheerio/DOMPurify instances
- **constants.mjs** — Now exports `TIER_ORDER`, `VALID_TIERS`, `VALID_FORMATS` (moved from `engine.mjs` re-exports)
- **engine.mjs** — Re-exports removed (`TIER_ORDER`, `VALID_TIERS`, `VALID_FORMATS` now in `constants.mjs`)
- **cache.mjs** — In-memory API only: `getCached`/`setCache`/`clearCache`/`normalizeUrl` (disk persistence removed)
- **tests** — All test files updated to match in-memory cache API (removed stale `cacheRead`/`cacheWrite`/`getCacheKey` references)
- **SPONSORS.md** — Restructured to 6 tiers ($5–$300+) with visible upgrade path, invitational tone
- **CODE_OF_CONDUCT.md** — Replaced Contributor Covenant v2.1 boilerplate with Axios-style short version
- **FUNDING.yml / FUNDING.json** — Updated sponsor platform to `pagehaul-dev` org
- **README.md / CONTRIBUTING.md / package.json** — Updated sponsor links from `pandabuild` to `pagehaul-dev`
- **TESTING.md** — Updated test count badge from ~960 to ~1,180 (actual: ~1,180)
- **ARCHITECTURE.md** — Updated 7 drifted module line counts to match actuals
- **AGENTS.md** — Updated dependency count (7 → 8), test count (~960 → ~1,180), and 3 module line counts
- **SECURITY.md** — Added tier hint atomic write documentation
- **logger.mjs** — Log output now goes to stderr (was stdout)
- **SKILL.md** — Added `_meta` field (tier/format/waf) to scrape output docs; fixed RAM figures (ultralight ~30-50MB, balanced ~200-350MB)
- **README.md** — Documentation table now includes all doc files (pagehaul-vs-competitors, ADVANCED-USAGE, SKILL.md)
- **docs/MCP.md** — Added SKILL.md cross-reference for AI agent onboarding
- **MCP protocolVersion bumped to 2026-07-28** — aligns with latest MCP specification release candidate
- **README restructured for MCP-first** — Quick Start now leads with MCP config; "For AI Agents" section updated with npx one-liner and SKILL.md link; nav bar reordered
- **Dependency count corrected** — README now accurately says "8 dependencies" (was "7")

### Fixed
- **args.mjs** — Registered `--concurrency` in `SUBCOMMAND_FLAGS.scrape` so it appears in `pagehaul scrape --help` and shell completions
- **detectWaf signature mismatch** — TypeScript declaration (`index.d.ts`) corrected from 2-param `(headers, body)` to 1-param `(body?)` matching the actual `waf.mjs` implementation
- Light-tier HTTPS crash from undici 7.x `assert(socket)` — removed custom `tls.connect`/`net.connect` dispatcher that was incompatible with undici 7.x socket assertion. `validateUrl` SSRF validation is primary defense; standard Agent handles DNS natively. (`fetch.mjs`)
- Benchmark harness: browser tiers (balanced/heavy) now skip gracefully when no Chromium/Firefox detected, instead of throwing ERROR rows that pollute baselines. (`benchmark/bench.mjs`)
- `_inflight` Map in scrape dedup now has 150s TTL cleanup with ownership guard — prevents stale entries when response handler is killed before promise settles. (`serve-handlers.mjs`)
- `session-sweep --help` and `session-list --help` now show proper help text instead of "Unknown subcommand"
- `sweepSessions` LRU eviction now computes against post-TTL count, preventing over-eviction when TTL and LRU overlap
- `sweepSessions` execute path `kept` count now excludes LRU-evicted sessions for accurate reporting
- `getSessionDir` no longer evicts the session being accessed when at capacity
- Screenshot path traversal rejection fix
- **logger.test.mjs** — Fixed test intercepting `console.log` instead of `console.error` (logger outputs to stderr)
- **integration-scrape.test.mjs** — Mocked SSRF module to allow mock server URLs (127.0.0.1) through validation
- **test_binary_content.mjs** — Same SSRF mock pattern for mock server compatibility
- **THIRD_PARTY_LICENSES.md** — Added missing `undici` to runtime dependencies table (8 of 8 now listed)
- **NOTICE** — Added attributions for undici, turndown, happy-dom, cheerio (all MIT)
- **serve-handlers.mjs** — Tier hint temp files now use `flag: 'wx'` (atomic exclusive create) to prevent symlink race conditions on `/tmp`
- **logger.mjs** — Base `log()` now writes to stderr (`console.error`) instead of stdout, preventing log/JSONL intermixing in crawl mode
- **CONFIGURATION.md** — Fixed unclosed code fence that broke the Environment Variables section
- **README.md** — Fixed runtime dependency count in comparison table (7 → 8)

### Fixed — `fix(security)`: remediate 10 findings from red team security audit
- Post-fetch DNS rebinding check in impit tier (ultralight) (`fetch.mjs`)
- Fresh DNS resolve on cache miss in light tier dispatcher (`fetch.mjs`)
- Awaited `validateUrl()` in light tier dispatcher — first request per hostname previously bypassed DNS pinning because the async validation was not awaited before checking the cache (`fetch.mjs`)
- Rate limit enforced before auth check, was after (`serve.mjs`)
- Config files created with 0o600 owner-only permissions (`admin-commands.mjs`)
- Crawl endpoint: 100s wall-time deadline before `server.requestTimeout` kills the stream (`serve-handlers.mjs`)
- Chromium memory tracking: `activeBrowserCrawls` counter in crawl memory guard (`crawl.mjs`)
- Streaming body reads via `ReadableStream.getReader()` enforcing `MAX_BODY_SIZE` on actual bytes, not spoofed Content-Length (`fetch.mjs`)
- CLI crawl output: strip HTML field from output, matching the `serve-handlers.mjs` XSS strip (`cli-commands.mjs`)
- Release pipeline: `npm audit --audit-level=moderate` gate before publish (`.github/workflows/release.yml`)
- Chromium DNS rebinding residual risk documented (`browser.mjs`)

### Security — `fix(security): P1+P2+P3` Group B remediation (14 findings)
- **Worker thread offloading**: Readability extraction runs in a dedicated worker thread (`readability-worker.mjs`) with 10s hard timeout — kills the thread, not just rejects a promise. `formatOutput` is now `async` (returns `Promise<string>`). `worker.unref()` prevents keeping the event loop alive. (`format.mjs`, `index.d.ts`)
- **Service worker cleanup**: Session-scoped browser contexts unregister service workers after each scrape to prevent persistent SW side-effects. Runs inside `page.evaluate` to avoid `ServiceWorkerRegistration` serialization issues across the Playwright boundary. 3s timeout prevents hostile pages from stalling cleanup. (`browser.mjs`)
- **`console.info` → `console.error`**: Chromium version logging switched to stderr to prevent stdout corruption for CLI JSON output and MCP JSON-RPC. First-launch only. (`browser.mjs`)
- **tierHint key count cap**: `validateTierHint` rejects tier hint files with >1,000 entries to prevent O(n) memory growth per request. (`engine.mjs`)
- **Cookie jar toggle**: `PAGEHAUL_COOKIE_JAR_ENABLE=0` disables the light-tier cookie jar entirely for multi-user server isolation. (`fetch.mjs`)
- **Format validation before fetch**: `scrapeUrl` validates `format` and `tier` arguments before making network calls — fail-fast prevents wasting fetch + browser resources on invalid input. (`scrape.mjs`)
- **Per-domain rate limiter**: LRU eviction (not FIFO) with 100-domain cap prevents unbounded memory growth. `delete` before `set` ensures correct LRU order. (`serve-handlers.mjs`)
- **\0MD: prefix strip**: Null-byte sentinel prefix stripped before `_stripControlChars` runs. (`format.mjs`)
- **Control char regex update**: Added `\x0d` (CR) and `\x85` (NEL) to the strip pattern. (`format.mjs`)
- **DNS rebinding TOCTOU gap documented**: Acceptable residual risk in ultralight tier (impit has no custom resolver API). Documented in `fetch.mjs` and `SECURITY.md` Known Limitations.
- **mXSS regression test**: SEC-204 test updated for async `formatOutput`. (`tests/adversarial/xss-advanced.test.mjs`)
- **Test infrastructure**: `--test-force-exit` added to test runner as defense-in-depth against worker thread preventing process exit. All test callbacks using `formatOutput`/`extractReadable` updated to `async`/`await`. Mock functions return `Promise.resolve()`. (`test-runner.mjs`, 7 test files)

### Fixed — `fix(security,concurrency,perf)`: remediate 13 audit findings
- Semaphore `acquire()` returns a single-use release function instead of a separate acquire/release pair — prevents negative counter on timeout (`serve-helpers.mjs`)
- Browser pool: mutex-protected `close()`, 5s restart cooldown (`browser-pool.mjs`)
- Crawl checkpoint flush interval reduced from 50 to 10 (`crawl.mjs`)
- `_lastRequestTime` capped at `Date.now()` to prevent negative delays (`crawl.mjs`)
- Redirect follow: cancel response body on redirect to prevent socket leak (`fetch.mjs`)
- MCP framing: random nonce `--END-PAGEHAUL-{UUID}--` replaces static `[END PAGEHAUL OUTPUT]` delimiter (`mcp.mjs`)
- Crawl defaults: depth 2, maxPages 50 (was 10/100) (`crawl.mjs`)
- Regex hoist: compile patterns once at module scope instead of per call (`format.mjs`)
- `page.close()` moved to `finally` block for guaranteed cleanup (`browser.mjs`)
- Browser restart cooldown: 5s minimum between close and relaunch (`browser-pool.mjs`)

### Performance
- DOMPurify init deferred to first request — happy-dom `Window` + `DOMPurify` allocation (~30-50MB) no longer blocks module import. (`format.mjs`)
- Rate limiter busy-wait (`setTimeout(50)` poll) replaced with per-instance Promise queue — eliminates unnecessary wakeups. (`retry.mjs`)

### Test
- `wrapBrowserError` classification tests (timeout → BROWSER_TIMEOUT, crash → BROWSER_CRASH, launch → BROWSER_UNAVAILABLE) + circuit breaker trip/reset tests. Tests skip on Node <24.17 (`mock.module` guard). (`tests/browser-error-handling.test.mjs`)
- HTTP crawl streaming NDJSON handler tests — validates NDJSON output, maxPages limit, empty results, and error path. (`tests/crawl-streaming.test.mjs`)
- CLI offline pipeline tests — validates `autoEscalate` throws `TIER_EXCEEDED` when all tiers fail, single-tier throws raw error, no unhandled rejections. (`tests/cli-offline.test.mjs`)
- `_wrapBrowserError` exported from `browser.mjs` (test-only, underscore prefix convention). (`browser.mjs`)

### Security
- SSRF protection validates every URL before any network call (DNS + IP classification)
- Per-hop redirect validation prevents open redirect chains
- CRLF header injection prevention (OWASP HTTP Header Injection)
- openGraph/twitterCard prototype pollution guard
- Timing-safe Bearer token comparison (OWASP Authentication Timing Attack)
- Path validation fail-closed with symlink boundary checks
- IPv6 bracket stripping + Teredo/6to4 blocking
- NUL byte SSRF bypass guard
- Browser-tier SSRF interceptor via `page.route()`
- `cleanHtml` strips `<script>`, `<style>`, and event handlers (defense-in-depth)
- MCP error sanitization — server logs full error; client receives only action + redacted URL
- Error message hardening — stripped internal details from user-facing messages
- ReDoS protection: cap wildcards at 5 in robots.txt pattern compilation (`_patternToRegex`)
- `_regexCache` capped at 200 entries with FIFO eviction to prevent memory-DoS
- DNS-pinned Agent per redirect hop: rebuilds undici dispatcher on each redirect to prevent DNS rebinding (`fetch.mjs`)
- Deep nesting flattening: pre-parse HTML to 50 levels to prevent Readability hangs (`format.mjs`)
- RFC 9309 compliant wildcard matching in `isAllowed` (most-specific rule wins)

---

## Development History

> Internal pre-release versions. Preserved for reference. Version numbering was reset to 0.1.0 for the first public release on npm/GitHub.

### [Internal 1.6.0]

#### Added
- Structured JSON logging, Prometheus /metrics endpoint, deep health check, browser circuit breaker, crawl memory guard, Docker support, E2E smoke tests
- Test file reorganization (1267-line monolith split into 6 per-module test files)

### [Internal 2.0.0]

> **Major version bump.** CLI subcommands replace modal flags (breaking change).

#### Changed (BREAKING)
- CLI subcommand migration — Modal flags replaced by proper subcommands

#### Added
- Env var proxy support, client hints headers, per-domain cookie jar, request throttling, CRLF header injection prevention, openGraph/twitterCard prototype pollution guard, configurable crawl memory limit, npm provenance, security regression test suite, WAF detection, pre-commit hooks, checkpoint v2, dependency-review CI, TypeScript declarations, error code module, benchmark script, URL fuzz tests, MCP tool metadata, HTTP /map endpoint, checkpoints & resume, persistent sessions, proxy strategies, WebRTC leak prevention, canvas fingerprint noise, Google referer header, ad/tracker blocking, CAPTCHA/Turnstile detection, mixed-mode tier routing, per-domain throttling, integration tests, programmatic API, examples directory, CodeQL SAST scanning, Release Please, browser pool integration tests, MCP happy-path tool tests

#### Security
- CRLF header injection prevention, openGraph/twitterCard prototype pollution, env var proxy trust model, screenshot path validation, npm provenance attestation, auth bypass fix, MCP error sanitization, URL redaction, error message hardening, WebRTC IP leak prevention, canvas fingerprint noise, ad/tracker domain blocking, browser-tier SSRF interceptor, cleanHtml script/style stripping, MCP crawl minimum delay guard, timing-safe Bearer token comparison, crawl metrics double-count fix, structured error codes, validatePath fail-closed fix, IPv6 bracket stripping, NUL byte SSRF bypass guard, per-hop SSRF validation, rate limiting on /extract, orphaned semaphore cleanup, MCP 120s timeout, error message redaction in /crawl, crawl depth cap at 10

#### Fixed
- Logger argument swap, stale comments, flaky retry timing test, deterministic rate-limit map pruning, non-HTTP URL error recovery, robotsCache memory leak, macOS sed compatibility, shell safety improvements, macOS RAM detection, isNaN guards, cache path leak, package.json version alignment

#### Changed
- Extracted `scrapeUrl()` into `lib/scrape.mjs`, refactored scrape.mjs, removed fetch.mjs barrel re-exports, parameterized cache and retry, code readability improvements, extracted format functions, URL redaction in browser.mjs errors

#### Removed
- puppeteer-extra dependency, unused test helper, unused imports

#### Docs
- Rewrote ARCHITECTURE.md dependency table, fixed dep count, added Responsible Use section, fixed SECURITY.md placeholder email, added SPDX license headers, added badges, fixed 6 misleading comments, synced CLAUDE.md root doc

### [Internal 1.4.0]

#### Added
- Browser auto-detection (`lib/detect.mjs`), `--browser` flag, Firefox support, startup browser info, lazy detection, installer browser detection/choice menu, installer sudo philosophy, installer detected .env, 22 new tests

#### Changed
- README structure reorganized, README comparison table added, `lib/fetch.mjs` replaced hardcoded CHROMIUM_PATH, `lib/config.mjs` added browser default, `scrape.mjs` added --browser flag, `install.sh` rewritten

#### Fixed
- Flaky network tests (mocked fetchRobotsTxt)

### [Internal 1.3.0]

#### Added
- HTTP server mode (`pagehaul serve`), server CORS, server SSRF protection, QUICKSTART.md, 53 new orchestration tests

#### Changed
- CLI subcommand for serve, README updated, AGENTS.md updated

### [Internal 1.2.0]

#### Added
- UA rotation (40 real UAs), CAPTCHA detection, proxy rotation, custom headers, screenshot capture, browser context isolation, 3 new modules, 48 new tests

#### Changed
- Quality gate updated (CAPTCHA detection), auto-tier escalation, fetchLight UA, Chromium tiers UA, batch mode proxy rotation

### [Internal 1.1.0]

#### Added
- Interactive profile selection, resource warnings, permission handling, missing tool detection, CLI flags (--yes, --dry-run, --help)

#### Changed
- install.sh rewritten, end message updated

### [Internal 1.0.0]

Internal version reset from earlier numbering.

#### Added
- Config file support, proxy support, batch concurrency/progress, verbose/quiet modes, CHROMIUM_PATH warning, JSDoc annotations, 12 new tests

#### Changed
- Version reset (v1.0.0), help text updated, install.sh fail-fast env var

### [Internal 2.3.0]

#### Added
- Module split (6 focused modules from monolith), automated tests (35 unit), "Why" comments, dev container, git repository, main() guard

#### Fixed
- SSRF regex (critical) — `$` anchor removed from `PRIVATE_IP_RE`

#### Changed
- Architecture docs, CLAUDE.md, README project structure

### [Internal 2.2.0]

#### Added
- SSRF Protection, Login Wall Detection, Content Scoring, Quality Gate, Bounded Cache (LRU), Token Budget, Link Footer, Error Classification, Browser Tier Retry

#### Fixed
- Batch mode abort, browser SSRF gap, silent engine failure, IPv6 SSRF coverage, page.content() timeout, dead parameter, relative URLs in link footer, case-insensitive javascript: check

#### Changed
- Error handling (throw instead of process.exit), architecture docs

### [Internal 2.1.0]

#### Added
- `--timeout` option, `--wait-until` option, `puppeteer-core` dependency

#### Fixed
- Puppeteer stealth on Android, auto-tier timeout passing, timeout handling for anti-bot sites

### [Internal 2.0.0 (original)]

#### Added
- 4th tier (ultralight) via `got-scraping`, Markdown output, JSON output, Mozilla Readability, fingerprint coherence (puppeteer-extra), disk cache, rate limiting, retry logic, memory cap, one-line installer, full test matrix, architecture docs

#### Changed
- Tier system (3→4), CLI flags, error handling, Chromium fallback

#### Fixed
- Memory leak, batch mode, cache collisions

### Pre-release

- Original 3-tier scraper (light/balanced/heavy)
- Android platform patch for playwright-core
- Auto-tier detection with content quality assessment
- Batch mode for URL lists
- Shell wrapper and maintenance scripts

[0.1.0]: https://github.com/pagehaul-dev/pagehaul/releases/tag/v0.1.0
