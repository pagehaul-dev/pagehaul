<!-- GENERATED from SECURITY.md — do not edit. Edit the root file, then run: node scripts/sync-shipped-docs.mjs -->
# Security Policy & Considerations — pagehaul

<a href="https://github.com/pagehaul-dev/pagehaul/security/policy"><img src="https://img.shields.io/badge/Security-Policy-blue?style=flat" alt="Security Policy"></a>
<a href="https://github.com/pagehaul-dev/pagehaul/security/advisories/new"><img src="https://img.shields.io/badge/Disclosure-Private-red?style=flat" alt="Private Disclosure"></a>

**SSRF protection in plain English:** SSRF (Server-Side Request Forgery) lets attackers trick your server into making requests to internal services — databases, cloud metadata endpoints, admin panels. pagehaul blocks every URL through DNS resolution + CIDR blocking + per-hop redirect validation before any request is made. This is the control that prevents the class of bug seen in CVE-2026-33626 (an SSRF in LMDeploy's vision module) from reaching an internal target.

## ✅ Supported Versions

| Version | Supported          |
|---------|--------------------|
| 0.1.x   | :x:                |
| 0.2.x   | ✅                 |

## 🛡️ Reporting a Vulnerability

Report privately via [GitHub Security Advisories](https://github.com/pagehaul-dev/pagehaul/security/advisories/new). Do NOT post exploitable PoCs publicly or open a GitHub issue for security reports — private disclosure only.

- **Response time**: We aim to acknowledge reports as soon as possible (best effort — single-maintainer project)
- **Disclosure policy**: We follow a coordinated 90-day disclosure policy
- **Incident response**: See `docs/INCIDENT-CHECKLIST.md` for an incident response checklist
- **CVE process**: GitHub is the CVE Numbering Authority (CNA) for pagehaul. File reports as private GitHub Security Advisories at github.com/pagehaul-dev/pagehaul/security/advisories/new — GHSA advisories are the CVE mechanism for this project. Do not post exploitable PoCs publicly.

---

## 📋 Reporting Abuse or Takedown

If you believe pagehaul is being used to violate your rights (copyright, CFAA, GDPR, or website terms), report privately via [GitHub Security Advisories](https://github.com/pagehaul-dev/pagehaul/security/advisories/new). We take reports seriously and will respond as soon as we can (best effort — single-maintainer project).

- **DMCA takedown notices**: Include the URL(s) in question, proof of ownership, and a statement of good-faith belief. Valid notices are handled per the DMCA.
- **Acceptable use**: pagehaul ships with robots.txt compliance, SSRF protection, and rate limiting enabled by default. Operators are responsible for lawful use. The maintainers do not support bypassing these defaults; scraping without authorization is out of scope.

---

## ⚠️ Threat Model

This scraper runs CLI commands on your Linux, macOS, or Android/Termux device. The threats are:

1. **Malicious URL injection** — A crafted URL could exploit the shell wrapper
2. **Remote code execution via WebSocket** — (N/A, no WebSocket)
3. **Data exfiltration via scraped content being sent to malicious servers** — (scraper fetches URLs you provide; only your input dictates destinations)
4. **Chromium browser process escaping sandbox** — Chromium runs in headless mode with sandbox disabled (`--no-sandbox` due to Termux constraints). This is a known limitation.
5. **Supply chain compromise via HTTP smuggling** — Attacker-controlled pages served during scraping can exploit HTTP response smuggling in undici <7.29.1. **Mitigated** by upgrading to undici@7.29.1 (Sep 2026).
6. **happy-dom RCE CVEs (VM context escape)** — happy-dom <21.0.4 has RCE CVEs via VM context escape. **Mitigated** by upgrading to happy-dom@21.0.4 (2026-12-07), fixing GHSA-834v-8h66-3h79, GHSA-c8p4-j97h-3vg8, GHSA-5fpq-26gf-qwcr. Cheerio cleanHtml is the primary sanitizer (DOMPurify removed 2026-11-11).

### HTTP Server Mode Threats

When running `pagehaul serve`, an HTTP server listens on port 7717 (configurable). Additional threats:

5. **SSRF via query parameters** — An attacker could craft `GET /scrape?url=http://127.0.0.1/admin` to scan internal services. **Mitigated** by `validateUrl()` in `serve.mjs` — all incoming URLs pass through DNS resolution + `net.BlockList` CIDR checking (OWASP May 2025 compliant). Private IPs, localhost, non-HTTP schemes, IPv4-mapped IPv6, and DNS rebinding (5s cache window) are all blocked. IPv6 transition and tunnelling prefixes are blocked alongside them, because each embeds a full IPv4 address in the low 32 bits and would otherwise tunnel a private target past an IPv4-only check: NAT64 well-known `64:ff9b::/96` (RFC 6052), NAT64 local-use `64:ff9b:1::/48` (RFC 8215), 6to4 `2002::/16` (RFC 3056), and Teredo `2001::/32` (RFC 4380). Fail-closed: DNS errors default to blocked. Additionally, DNS lookups are deduplicated per-hostname via an in-flight mutex to prevent TOCTOU race conditions (MED-1), and blocked entries are retained in the LRU cache under pressure to prevent cache eviction bypasses (GAP-9). See **DNS Rebinding Defenses** in Mitigations for tier-specific defense details.
6. **Cross-origin requests** — External websites could call the server via JavaScript. **Mitigated** by CORS headers that only allow `localhost` and `127.0.0.1` origins. External origins receive no CORS headers and are blocked by browser same-origin policy.
7. **Denial of service** — Many concurrent scrape requests could exhaust memory (Chromium ~350MB per instance). **Mitigated** by: no batch mode in server v1 (one URL per request), rate limiting, Readability parse timeout enforced via `formatOutput()` timeout wrapper (returns null on slow parses, triggering cheerio fallback), and a 128MB `resourceLimits` cap on the Readability worker thread. Chromium itself runs with `--js-flags=--max-old-space-size=256`. No Node.js heap cap is applied by default — operators may set `NODE_OPTIONS` themselves.
8. **Authentication on non-loopback** — When bound to `127.0.0.1`, no auth is required (localhost-only access). When bound to a non-loopback address (e.g., `--host 0.0.0.0`), `PAGEHAUL_API_KEY` env var must be set — all `/scrape`, `/crawl`, `/extract`, `/map` endpoints require `Authorization: Bearer <key>`. `/health` remains unauthenticated (for load balancers). **Mitigated** by `checkAuth()` middleware in the request router.
9. **SSRF amplification via /crawl** — An attacker could submit a URL that discovers and crawls internal services. **Mitigated** by: SSRF validation on every discovered link before BFS queue entry, rate limiting (default 1000ms delay), maxPages cap (50), depth cap (10), and `validateUrl()` on the initial input URL.
10. **Content extraction via /extract** — An attacker could extract content from arbitrary URLs including internal services. **Mitigated** by: SSRF validation on the input URL via `validateUrl()`, HTTP-only tiers (no browser, no OOM risk), and rate limiting.
11. **SSRF via LLM endpoint** — A crafted `PAGEHAUL_LLM_URL` pointing to an internal service could exfiltrate scraped data. **Mitigated** by: `assertUrlSafe` validates the outbound LLM endpoint URL before any fetch attempt (same DNS resolution + CIDR blocking as `validateUrl`). Placed outside try/catch for fail-closed behavior.
11. **SSRF via /map sitemap** — An attacker could submit a sitemap URL returning `<loc>` values pointing to internal services. **Mitigated** by: per-URL SSRF validation on all `<loc>` values returned by `fetchSitemap()` before inclusion in results (HIGH-2). Matches MCP handler behavior.

## 🔒 Mitigations in Place

### Input Sanitization
- URL validation: must start with `http://` or `https://`
- No `eval()` or dynamic code execution from URL parameters
- `--out` path is relative to working directory (no absolute path overwrite without explicit intent)
- **Path traversal prevention**: All file-reading CLI flags (`--batch`, `--proxy-list`, `--checkpoint-path`, `--tier-hint`) pass through `validatePath()` which resolves symlinks and rejects escape from `cwd/` or `~/` (MED-7)
- **Checkpoint symlink TOCTOU**: `saveCheckpoint` uses `fs.openSync('wx')` to atomically create the temp file — fails if the path is a symlink, preventing TOCTOU attacks where an attacker replaces the temp path with a symlink between creation and write
- **Tier hint atomic write**: `handleCrawl` writes tier hint temp files with `flag: 'wx'` (exclusive create) — fails if the path already exists, closing the symlink-race window on `/tmp`
- **Config file validation**: Tier/tierCap validated against allowlist (`ultralight/light/balanced/heavy`), proxy URLs validated via `new URL()`, concurrency validated as integer 1-32, browser path must be absolute — invalid values silently fall back to defaults (GAP-6)
- **CSS selector length cap**: Extract selectors capped at 200 characters to prevent ReDoS on adversarial selectors (MED-6)
- **CRLF header injection prevention**: `validateHeader()` in `ssrf.mjs` validates all `--header` CLI input. Header names must match RFC 7230 token charset (`[!-~]+`) — rejects control characters, spaces, and non-ASCII. Header values must not contain CR (`\r`) or LF (`\n`). Prevents HTTP header injection attacks where a crafted `--header "X-Inj: val\r\nEvil: true"` could inject arbitrary headers into upstream requests.
- **Checkpoint serialization caps**: Checkpoint files cap results at 200 (most recent), visited at 10K entries (prevents 20MB+ JSON from 50K+ visited URLs), and reject files >10MB on load via `statSync` before `readFileSync` (prevents OOM on corrupted checkpoints)
- **Streaming robots.txt body read**: `fetchRobotsTxt` uses streaming `response.body` with a 50MB byte cap (via `ReadableStream`) instead of `res.text()` — prevents OOM on adversarial robots.txt or HTML error pages served as `text/plain`
- **Format validation before fetch**: `scrapeUrl` validates `format` and `tier` arguments before making any network calls — fail-fast prevents wasting fetch + browser resources on invalid input
- **Readability worker thread with hard timeout**: Readability extraction runs in a dedicated worker thread (`readability-worker.mjs`) with a 10-second hard timeout. On timeout, the thread is killed (not just a promise rejection), preventing adversarial HTML from hanging the main thread. `formatOutput` is now async. Worker is lazily initialized and `unref()`ed so it doesn't keep the event loop alive
- **tierHint key count cap**: `validateTierHint` rejects tier hint files with >1,000 entries to prevent O(n) memory growth per request
- **Private content detection (defense-in-depth)**: `detect-private.mjs` is a 3-layer scanner that runs on every commit (via pre-commit hook) and every push (via pre-push hook at blob level). Layer 1 blocks local workspace paths (agent/editor state, session files, audit plans). Layer 2 scans for secrets (API keys, tokens, PEM headers, high-entropy strings). Layer 3 verifies staged content is clean before commit. Pre-push hook scans committed blobs (not just the working tree) to prevent TOCTOU bypasses via `git add -f`. Combined with `.gitignore` (layer 0) and npm `files` field (layer 4), this provides 5-layer isolation between public OSS output and local workspace internals.

### HTML Sanitization (Defense-in-Depth)
- **cheerio** is the primary HTML sanitizer — strips `<script>`, `<style>`, `<noscript>`, `<iframe>`, `<object>`, `<embed>` tags, `on*` attributes, and dangerous URI schemes from all URI-bearing attributes (`href`, `src`, `formaction`, `xlink:href`). Required because DOMPurify under the happy-dom backend does NOT strip `<script>` tags, `on*` handlers, or `javascript:` URIs (measured 2026-10-05 against dompurify 3.4.13/3.4.16).
- **Cheerio mXSS protection** — Cheerio cleanHtml strips form elements (`form`, `input`, `select`, `option`, `button`, `label`, `fieldset`, `legend`) via post-pass to prevent mXSS and DOM clobbering under happy-dom, where cheerio guarantees tag removal even when DOM re-serialization could lose structure. See `_sanitizeFragment` in `extract.mjs`.
- **URI scheme checks** use `decodeURIComponent()` before regex matching — catches percent-encoded bypasses like `javascript%3a` (CRIT-1)
- **Markdown injection prevention**: YAML front matter escapes control characters (NUL, BEL, ESC); markdown link footer escapes brackets `[]` to prevent `[injected](phishing.com)` injection (MED-11, GAP-8)
- **Raw HTML stripping**: HTTP `/crawl` results strip the `html` field to match MCP behavior — only formatted output (markdown/HTML/JSON) passes through cheerio `cleanHtml` sanitization (HIGH-4)
- **mXSS regression tests**: 7 mutation-based XSS test cases cover DOM parser/serializer divergence vectors — SVG/MathML namespace confusion, HTML comment abuse, encoding tricks (null bytes, tabs, newlines in `javascript:` URIs), DOM clobbering, base64-encoded `data:text/html`, and nested encoding bypass. Verified with cheerio DOM parsing (not raw string matching) to distinguish inert entity-encoded payloads from active attribute injection. (`src/tests/format.test.mjs`)
- **openGraph/twitterCard prototype pollution guard**: `extractMetadataFrom$` in `format.mjs` filters `__proto__`, `constructor`, and `prototype` keys from `<meta property="og:*">` and `<meta name="twitter:*">` extraction via `Object.hasOwn(Object.prototype, prop)`. Prevents pollution of `Object.prototype` through adversarial HTML metadata — a page with `<meta property="og:constructor" content="evil">` would otherwise set `Object.prototype.constructor` if cheerio's attribute mapping assigned directly

### Browser Security
- Full STRIDE threat model for the browser tier (CDP, warm pool, route interception, sandbox constraints): [docs/SECURITY-THREAT-MODEL.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/SECURITY-THREAT-MODEL.md)
- `--no-sandbox` is necessary on Termux (Android doesn't support user namespaces)
- All other security flags are set:
  - `--disable-setuid-sandbox`
  - `--disable-hang-monitor`
  - `--disable-popup-blocking`
  - `--mute-audio` (prevents audio-based exploits)
  - `--disable-webrtc` — **always enabled by default** to prevent WebRTC ICE candidate IP leaks (MED-2). Internal IP addresses are never exposed to remote pages.
  - `--disable-service-worker` — **always enabled by default** (Sep 2026). Service Workers intercept at application layer before Playwright's `context.route()`, bypassing the SSRF interceptor in session mode. Disabling eliminates this entire class of bypass.
- No extensions loaded
- No persistent profile (fresh every launch)
- **CDP connection trust boundary**: When `--cdp-endpoint` connects to an existing Chrome/Chromium instance, pagehaul trusts the remote browser for page navigation but does NOT relax SSRF protections — `validateUrl` still runs on every URL before route interceptor entry. The operator must ensure the remote browser is on a trusted network. CDP connections over untrusted networks expose the browser's full DevTools Protocol (screenshot, evaluate JS, read cookies) — this is inherent to CDP, not a pagehaul-specific risk. pagehaul does not send any credentials or session data over the CDP connection.
- **CDP endpoint validation**: `connectCdp` validates the endpoint URL with both a `ws://` prefix check and a full `new URL()` parse. Rejects endpoints containing userinfo (`parsed.username` or `parsed.password`) — prevents `ws://localhost:9222@evil.com:9223` bypass where the attacker uses `@` to embed a different host while passing the prefix check.
- **Browser scheme whitelist**: `extractFromContext` blocks non-HTTP schemes (`file://`, `data:`, `blob:`, `javascript:`) via fast string prefix check before SSRF validation — pagehaul is an HTTP-only scraper; non-HTTP schemes are never legitimate
- **validateUrl replaces validateFinalUrl**: All 4 browser-tier SSRF checks use `validateUrl` (checkProtocol: true) instead of `validateFinalUrl` (checkProtocol: false) — blocks `file://` URLs that bypass IP-based SSRF checks
- **Challenge handling**: CAPTCHA/Turnstile/WAF challenge pages are detected and refused, not solved. The OSS build ships no solver (`recoverable: false`); escalation retries through the next tier, and every fetch still passes `validateUrl` SSRF checks before any network call.
- **Circuit breaker error classification**: Browser circuit breaker only trips on infrastructure errors (timeout, crash, OOM, AbortError via `raceSignal?.aborted` or `err.name === 'AbortError'`) — content errors (DOM too large, SSRF block, "Response too large") indicate the page loaded but isn't usable, not that the browser engine is broken. Bare `/Target closed/i` regex intentionally omitted — memory-pressure kills produce this error too and must trip the circuit breaker, not be misclassified as intentional aborts
- **Firefox alternative**: When Firefox is detected or selected via `--browser`, Chromium sandbox issues are avoided entirely. Firefox uses playwright's built-in fingerprinting.
- **Browser auto-detection**: `lib/detect.mjs` scans PATH and macOS `/Applications/` for installed browsers. Results are cached after first call.
- **`--browser` flag**: Explicitly selects browser: `auto|chromium|chrome|firefox|edge`. Default: auto (detect best available). Can also set via `PAGEHAUL_BROWSER` env var.
- **Browser pool context timeout**: Borrowed contexts auto-close after 120s if not returned, preventing memory exhaustion from leaked contexts on consumer crash (GAP-7)
- **Chromium version staleness**: pagehaul logs the detected Chromium version at first launch (stderr only, to avoid corrupting CLI JSON/MCP JSON-RPC output). Operators should periodically verify Chromium version with `chromium --version` and update patchright-core if >90 days old — older versions may have known CVEs.
- **Warm-pool liveness probe**: `_getWarmBrowser` in `browser.mjs` calls `browser.contexts()` before handing out a pooled browser. Dead or zombie browsers (e.g., after tmpdir cleanup) fail this call and are relaunched instead of being passed to a scrape that would crash. Prevents silent crash cascades from stale warm-pool entries. (Sep 2026, F31)

### Session Trust Boundaries

pagehaul has two distinct cookie/state stores — do not conflate them:

#### Light-tier fetch jar (ultralight/light tiers)

In-memory `_cookieJar` Map shared across ALL HTTP requests in the process.
Enables session persistence (e.g., Cloudflare `__cf_bm`).

| State | Behavior | Toggle |
|-------|----------|--------|
| Cookies | 30-min TTL, domain-scoped, cross-user shared | `PAGEHAUL_COOKIE_JAR_ENABLE=0` disables entirely (recommended for multi-user servers) |
| Redirect continuity | Cookies feed `followRedirects` within a single scrape | Disabled by toggle (same-domain redirect cookie loss) |

**Risk:** In multi-user server mode, User A's cookies may be sent with User B's
requests to the same domain. Toggle off (`=0`) for isolation.

#### Browser session store (balanced/heavy tiers)

Chromium context persists state across `page.close()` in session mode.
Isolated per session ID — different sessions don't share state.

| State | Behavior | Toggle |
|-------|----------|--------|
| Cookies | Session lifetime (default 24h, `PAGEHAUL_SESSION_TTL_HOURS`) | No toggle — by design for SPA scraping |
| localStorage | Session lifetime | No toggle |
| Service Workers | Unregistered after each scrape (session-gated, runs inside `page.evaluate` with 3s timeout) | Automatic |
| Cache API | Session lifetime (SW-owned; orphaned if SW unregistered) | No toggle |

**For multi-user servers:** Each MCP client or HTTP request creates its own session.
Sessions are isolated by session ID. However, if two requests share a session ID
(e.g., same MCP server instance), they share browser state.

### Playwright/Puppeteer
- Uses system browser (Chromium, Chrome, Firefox, or Edge — not downloaded by Playwright), reducing supply-chain risk
- `PLAYWRIGHT_BROWSERS_PATH=0` prevents Playwright from downloading untrusted browser binaries
- Android platform patch is minimal (single `process.platform` check override)

### npm Dependencies
- Dependencies are pinned in `package.json`
- Run `npm audit` before each release
- **Lifecycle script isolation**: `npm ci --ignore-scripts` prevents postinstall hooks from executing supply-chain payloads. `npm rebuild --ignore-scripts=false` is NOT used (MED-8) — pagehaul has no native addons requiring rebuild.
- **patchright-core supply chain**: Patchright is a Playwright fork (Apache-2.0) with built-in Chromium fingerprint coherence — no external monkey-patching or runtime patcher script. Exact-pinned at 1.61.1 to prevent silent behavioral changes.
- Known deprecations are tracked but not critical:
  - `glob@7` — widely used, no known vulnerability
  - `rimraf` pre-v4 — only used in transitive deps

### Version Pinning Strategy

Dependencies use two pinning levels based on execution risk:
- **Exact-pin** (no caret/tilde): `impit` (0.14.9) — exec'd at runtime, supply-chain compromise = full process RCE. `patchright-core` (1.61.1) — Playwright fork with built-in fingerprint coherence, exact-pinned to prevent silent behavioral changes. `happy-dom` (21.0.4) — pinned for sanitizer compatibility stability (migration from jsdom). happy-dom upgraded 20.14.0 → 21.0.4 (2026-12-07) to fix GHSA-834v-8h66-3h79 (CWE-94, via import-alias resolution on untrusted HTML), GHSA-c8p4-j97h-3vg8 (SSRF via iframe/link stylesheet fetch at parse), GHSA-5fpq-26gf-qwcr.
- **Caret-pin** (`^`): packages whose code is imported as a library — `cheerio`, `@mozilla/readability`, `turndown`. These run in-memory with no system exec. Caret allows patch updates within semver range.

This is a deliberate tradeoff: exact-pinning what you exec minimizes attack surface; caret-pinning what you import allows security patches without manual intervention.

### Dependency Supply Chain

- **`npm ci` in CI**: `.github/workflows/ci.yml` uses `npm ci` (not `npm install`) to install from the lockfile, preventing silent dependency resolution changes.
- **`npm audit` in CI**: Every push runs `npm audit --audit-level=moderate` to catch known vulnerabilities in all dependencies.
- **npm integrity**: Published package uses npm's built-in `integrity: sha512-...` verification. Enable `--provenance` on publish for Sigstore-backed supply chain attestation.
- **Single-maintainer dependency monitoring**: `impit` is maintained by a single developer. This is monitored via `npm audit` and checked during dependency update cycles.
- **Manual update workflow**: To update a dependency, run `npm update <pkg>` and review the diff. All updates are reviewed before merge.

### Data Handling
- No outbound telemetry. Local OTLP JSONL logs + in-memory histograms only. Session/checkpoint/watch-hash data at rest is unencrypted on disk (~/.pagehaul/).
- Cache is in-memory only (`Map` in `src/lib/cache.mjs`); cleared on process exit
- No network calls beyond the URLs you explicitly provide
- No API keys, no account system, no auth tokens stored
- **GDPR data-subject rights (GAP-2)**: pagehaul collects no user accounts and stores no PII beyond URLs and scraped content held in session/checkpoint/watch files on the operator's host. Rights to access, rectify, or erase user data are the operator's responsibility — pagehaul provides no data-subject request tooling, no data export format beyond the scrape output itself, and no automated deletion-by-subject capability. **Accepted risk for v0.2.0**: single-maintainer OSS, self-hosted deployment model; the operator controls all data at rest. Remediation tracked for v1.0: document a GDPR erasure procedure (session/checkpoint/watch file deletion) and a data-subject request intake path.
- **Session data at rest**: Persistent browser sessions (`--session`) store cookies, localStorage, and cache in `~/.pagehaul/sessions/<name>/`. Directories use 0o700 permissions (owner-only). TTL-based sweep deletes sessions older than `PAGEHAUL_SESSION_TTL_HOURS` (default 24h). LRU eviction caps total sessions at `PAGEHAUL_SESSION_MAX` (default 10). `session-sweep` and `session-list` CLI commands provide manual management. Sessions held by active Chromium instances are protected from deletion via an in-use registry.
- **Checkpoint data at rest**: Crawl checkpoints (`--checkpoint`) store visited URLs, frontier, and scraped results in JSON files under `cwd/` or `~/.pagehaul/checkpoints/`. Files use 0o600 permissions.
- **Encryption at rest (GAP-1)**: **Not implemented**. Session files, checkpoint files, and watch-mode hash files (`~/.pagehaul/watch/`) may contain URLs with secrets in query strings (API keys, tokens, credentials). These are written to disk unencrypted. Files are protected by filesystem permissions (0o600/0o700) and located in user-owned directories (`~/.pagehaul/`, cwd, tmp). **Accepted risk for v0.2.0**: threat model assumes trusted host infrastructure. Remediation tracked for v1.0: AES-GCM encryption with key from env/keyring (HIGH-1, CSO 2026-11-02).

### Server Hardening
- **Config file permissions**: Config files (`scrape.config.json`, `~/.scrape/config.json`) are created with `0o600` (owner-only read/write) permissions. On shared systems, adjust umask if other users need access.
- **In-flight dedup failure isolation**: When a deduplicated request fails, the dedup key is deleted so subsequent waiters retry independently instead of sharing the rejection (GAP-3)
- **Extract cache key isolation**: Extract cache keys include the extract spec string — different extraction specs for the same URL produce separate cache entries, preventing stale cross-contamination (MED-4)
- **Crawl memory guard**: Without checkpointing enabled, crawl results are not accumulated in memory — the generator yields and discards sequentially, preventing unbounded array growth (HIGH-3)
- **Crawl queue growth ceiling**: BFS queue capped at 60,000 entries — prevents unbounded memory growth on link-heavy sites even when `visited` set hasn't reached its 50K ceiling
- **Rate limit off-by-one fix**: Rate limit check now validates `hits.length >= RATE_MAX` before recording the hit — prevents the previous behavior where 31 requests could slip through a 30-request limit (push-before-check allowed one extra)
- **/metrics behind auth gate**: `/metrics` endpoint is now behind `checkAuth()` on ALL binds (not just non-loopback) — Prometheus scrapers need auth proxy; unauthenticated RSS data enables targeted DoS
- **CORS Authorization header**: `Access-Control-Allow-Headers` includes `Authorization` — browser clients need to send Bearer tokens in preflight-allowed headers
- **Health endpoint RSS stripped**: Deep health response reports `memory.ok` (boolean) only — numeric RSS bytes stripped to prevent memory-monitoring-based targeted DoS from unauthenticated callers
- **HSTS is the reverse proxy's job, not the app's**: pagehaul never terminates TLS — it serves plain HTTP and warns on a non-loopback bind. It does **not** emit `Strict-Transport-Security`; browsers ignore HSTS delivered over plain HTTP, so the header only carries meaning at the TLS terminator. Set it in your reverse proxy, alongside TLS itself. *(Corrected 2026-10-05: this entry previously claimed pagehaul sent the header on non-loopback responses. It never has — no source file contains the string. Verified against the code, which is authoritative.)*
- **Proxy silent fallback (opt-in only)**: When a proxy connection fails with infrastructure errors (`ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, `ECONNRESET`), the fetch retries without proxy **only when the caller passes `proxyFallback: true`** — otherwise the proxy error is thrown exactly as it arrived (`src/lib/fetch-transport.mjs`). The opt-in retry exposes the server's real IP to the target; no CLI/HTTP/MCP surface sets it. HTTP 4xx/5xx errors do NOT trigger fallback (they indicate the proxy connected successfully). Operators using proxies for IP anonymity should ensure proxy health monitoring is in place


### DNS Rebinding Defenses

pagehaul defends against DNS rebinding attacks across all tiers with tier-specific strategies:

- **Impit tier (Tier 0)**: Post-fetch URL validation via `validateFinalUrl()` catches DNS rebinding after connection. impit has no custom resolver API — this is defense-in-depth with a known residual TOCTOU gap (5s DNS cache TTL). DNS failures now throw `DNS_LOOKUP_FAILED` (fail-closed) instead of returning `false`.
- **Light tier (Tier 1)**: Pinned DNS connections via undici custom `Agent` with `dnsGetAddresses()`. Cache miss triggers fresh resolution via `await validateUrl()` — ensures DNS cache is populated before `dnsGetAddresses()` check, preventing fallback to Node's unvalidated default resolver.
- **Chromium tier (Tier 2/3)**: Route interceptor validates every URL before Chromium connects. Residual risk documented in `browser.mjs` — Chromium resolves DNS independently. `--host-resolver-rules` could eliminate TOCTOU if patchright exposes custom resolver API.
- **DNS_LOOKUP_FAILED**: `validateUrl()` now throws `PagehaulError(DNS_LOOKUP_FAILED, ...)` for DNS resolution failures instead of returning `false`. All callers wrap `validateUrl`/`validateFinalUrl` in try/catch and treat DNS failures as SSRF-blocked. This is fail-closed: a DNS failure means we cannot verify the target IP, so the request is rejected.
- **SSRF bypass NODE_ENV tightening**: `PAGEHAUL_SSRF_BYPASS=1` is now blocked when `NODE_ENV` is `production` or any custom value. Only unset `NODE_ENV` (local dev) or `development`/`test` allows the bypass. Prevents accidental bypass in staging or custom environments. Placement critical: bypass check must be outside `validateUrl`'s try/catch — the throw for blocked envs is swallowed by the fail-closed catch if placed inside.

### Streaming Body Enforcement
- Both HTTP tiers (ultralight and light) use `ReadableStream.getReader()` to enforce `MAX_BODY_SIZE` on actual bytes received
- `Content-Length` header is checked first but can be spoofed — streaming read is the real enforcement
- Malicious servers streaming 100MB+ while declaring `Content-Length: 100` are caught mid-stream

### Fingerprint Coherence & Session Handling (Tier 1 Only)
- **Client hints headers**: Tier 1 (light) sends `sec-ch-ua`, `sec-ch-ua-mobile`, `sec-ch-ua-platform`, `sec-fetch-dest`, `sec-fetch-mode`, `sec-fetch-site`, and `sec-fetch-user` headers. Values are derived from the active User-Agent string to match what real Chrome sends — anti-bot systems check header consistency
- **Per-domain cookie jar**: In-memory Map with 30-minute TTL and 5,000 domain cap. Tier 1 stores `Set-Cookie` headers from responses and replays them on subsequent requests to the same domain. Enables session persistence for sites that set cookies on first visit (e.g., Cloudflare `__cf_bm`). No cross-domain cookie leakage — keys are hostname-scoped
- **Cookie jar cross-session leakage**: In CLI mode, cookies from a crawl to `example.com` are reused on the next scrape of the same domain. In server mode, concurrent users share one cookie jar — User A's cookies may be sent with User B's requests to the same domain. Cookies are domain-scoped only (no Path/Secure/HttpOnly/SameSite semantics). This is acceptable for browser-session consistency (cookies mimic a real browser session), but operators in multi-user server mode should be aware
- **Request throttling**: 200–800ms randomized delay between Tier 1 requests to the same domain. First request per domain is instantaneous (no prior timestamp). Prevents aggressive crawling patterns that trigger rate-limiting or IP bans

### Environment Variable Trust Model
- **Proxy env vars are trusted inputs**: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and `NO_PROXY` are read from the process environment. An attacker who controls the environment (shared hosting, CI runner, container with write access to env) can redirect all HTTP traffic through a proxy they control — including intercepting scraped content, modifying responses, or logging all URLs and headers
- **Mitigation**: The `--proxy` CLI flag always takes precedence over env vars. `NO_PROXY` bypass is host-only (no wildcard `*` except the literal `*` value which bypasses all). Proxy credentials in URLs are stripped from logs via `redactUrl()`. Env var proxy is documented as a convenience feature for personal/workstation use — production deployments should use the `--proxy` flag or config file
- **DNS leak prevention**: Cookie jar and throttle state are held in-process memory only — never written to disk, never sent to third parties. `clearCookieJar()` resets both cookie and throttle state (used in tests)

### MCP Content Framing
- **Prompt injection defense**: All MCP tool responses are wrapped with `[BEGIN-{nonce}] UNTRUSTED EXTERNAL DATA` / `--END-${nonce}--` nonce-delimited framing. The nonce (`crypto.randomUUID()` per response) prevents malicious page content from injecting fake end-delimiters to escape the untrusted-data boundary
- **JSON field truncation**: Title capped at 500 chars, description at 1000 chars in MCP responses to prevent oversized payloads
- **Hostile JSON-RPC defense**: Non-object messages (null, arrays, strings) after `JSON.parse` are rejected with `-32600 Invalid Request` (JSON-RPC 2.0 spec). `Object.hasOwn` is used for tool dispatch to prevent `__proto__`/`constructor` prototype pollution via tool names. `handleRequest` is wrapped in try/catch — unhandled exceptions return `-32603 Internal error` instead of crashing the server. All error responses include `msg?.id ?? null` per JSON-RPC 2.0 spec.
- **Agent system prompt requirement**: MCP consumers MUST configure their LLM agent to treat pagehaul output as untrusted data, not instructions. The content framing is defense-in-depth; it labels data correctly but cannot prevent an LLM from following embedded instructions in scraped content. See STRIDE analysis for details

### Output Sanitization
- **Control character stripping**: All output formats (HTML/JSON/Markdown) strip ANSI escape sequences (CSI, OSC, DCS, APC, PM, SS2/SS3), Unicode invisible characters (ZWJ, ZWNJ, bidi overrides, BOM), control chars (0x00-0x1F), DEL (`\x7f`), C1 controls (0x80-0x9F), CR (`\x0d`), and NEL (`\x85`) at the `formatOutput()` return point
- **Data URI blocking**: All `data:` URIs are stripped from HTML output (defense-in-depth for SVG/script payloads that cheerio cleanHtml may miss)
- **500KB HTML size gate**: Input HTML truncated at 500KB before processing to prevent memory amplification
- **1MB Readability cap**: Readability input capped at 1MB to prevent DoS via adversarial HTML
- **CLI error control char sanitization**: `formatCliError()` in `cli-utils.mjs` and `sanitizeForLog()` in `logger.mjs` both strip ANSI escape sequences (comprehensive: CSI/OSC/DCS/APC/PM/SS2/SS3), control characters (`\x00-\x1f`), DEL (`\x7f`), and C1 controls (`\x80-\x9f`) from error messages — prevents terminal injection via adversarial upstream servers
- **JSON link array cap**: `formatJson` caps extracted links at 5,000 entries (returns early from `$('a[href]').each`) — prevents unbounded memory allocation on pages with 50K+ anchor tags
- **Single-cheerio DOM optimization**: `cleanHtmlFrom$`, `extractMetadataFrom$`, `formatJson`, and `formatMarkdown` share a single `cheerio.load()` call via the `$` parameter instead of each calling `cheerio.load()` independently — 5x memory reduction on large pages (one DOM tree vs. 4-5 separate trees)
- **XHR body sanitization**: `--capture-xhr --format=json` strips control chars (`\x00-\x08`, `\x0b-\x0c`, `\x0e-\x1f`, `\x7f-\x9f`) and ANSI escape sequences (CSI/OSC/DCS/APC/PM/SS2/SS3) from each XHR response body before re-insertion into JSON output. Without this, page-controlled XHR content could reintroduce characters that `formatOutput` had sanitized.
- **Challenge page refusal**: `assessFinalOutput` in `tier-decision.mjs` refuses challenge/WAF-blocked pages at every tier instead of returning them as content. The acceptance layer now runs on the visible converted payload (post-Readability/cheerio), not raw HTML — eliminates script-interior false positives (MediaWiki `wgConfirmEdit` config blobs). Rule 5: payloads with headers/whitespace but zero prose characters are refused at every tier. Cookie-gate and client-challenge pages trigger a single bounded browser-tier retry (≤3s wait) before refusal. (Sep 2026, T15/T16)

### Browser SSRF & mXSS
- **Context-level SSRF routing**: `_setupSsrfRoute` uses `context.route()` (not `page.route()`) to cover all pages including popups spawned via `window.open()` or `target=_blank` links. WebSocket connections are blocked at context level via `context.routeWebSocket('**', (ws) => ws.abort('blockedbyclient'))` with defensive feature detection and error handling — covers all pages including pre-existing CDP pages that `context.on('page')` would miss (FL-03).
- **MathML/SVG foreign-content stripping**: cheerio post-pass removes all MathML elements (`math`, `mtext`, `mtable`, etc.), SVG elements (`svg`, `foreignObject`), and dangerous raw-text elements (`textarea`, `xmp`, `plaintext`) that happy-dom cannot sanitize on its own. Prevents mXSS bypass where MathML nesting mutates content to produce `javascript:` URIs.
- **Cheerio form-element stripping**: Form elements (`form`, `input`, `select`, `option`, `button`, `label`, `fieldset`, `legend`) stripped by cheerio post-pass despite being non-output tags — happy-dom backend edge cases can allow non-allowed tags to survive if cheerio's tag-based stripping were skipped.
- **WebTransport disabled**: `--disable-features=...,WebTransport` prevents Chromium from using QUIC-based WebTransport which evades both `page.route()` and `routeWebSocket` interception.

### Supply Chain
- **Container image pinning**: Base images pinned to SHA256 digests (not mutable tags)
- **Package distribution**: Published exclusively via npm — integrity verified via npm registry checksums and `npm audit signatures`. Enable `--provenance` on publish for Sigstore attestation.
- **SLSA provenance**: Release workflow uses `npm publish --provenance` with `id-token: write` permission — generates Sigstore-signed build provenance attestations for every published package. Consumers can verify the package was built by the pagehaul CI pipeline
- **Package signature verification**: Release workflow runs `npm audit signatures` before publish — verifies all dependency signatures match the npm registry, catching compromised or tampered packages in the dependency tree

### DNS Cache Window
- **5-second cache window**: DNS results are cached for 5 seconds to balance security (fast rebinding detection) against performance (avoiding repeated lookups). This is a documented trade-off — shorter windows increase security but degrade crawl performance.

### DNS-over-HTTPS (DoH) Isolation
- **DoH bypasses local DNS**: When `PAGEHAUL_DNS_OVER_HTTPS=1`, all DNS resolution goes through Cloudflare's 1.1.1.1 DoH endpoint. This prevents local DNS manipulation (e.g., by a compromised router or malicious local DNS server) from bypassing SSRF protections via DNS rebinding.
- **All DoH-resolved IPs pass through SSRF validation**: `resolveViaDoH()` returns resolved IPs to `validateUrl()` which applies the same CIDR blocking and private-IP checks as standard DNS. DoH does not weaken SSRF — it strengthens it by removing the local DNS resolver as an attack surface.
- **Fallback behavior**: If the DoH endpoint is unreachable, resolution falls back to standard DNS with a logged warning. The fallback does NOT bypass SSRF validation — it only changes the resolver used.
- **Privacy trade-off**: DoH queries go to Cloudflare instead of the local resolver. This shifts DNS query visibility from the local network to Cloudflare. Operators who need DNS query privacy should weigh this against the local DNS manipulation threat.

## 🌐 LAN / TLS Access via Reverse Proxy

The server binds to `127.0.0.1` by default. To expose it on a LAN with TLS, use a reverse proxy — **not** `--host 0.0.0.0`:

### Nginx

```nginx
server {
    listen 443 ssl;
    server_name scrape.local;

    ssl_certificate     /etc/ssl/scrape.crt;
    ssl_certificate_key /etc/ssl/scrape.key;

    location / {
        proxy_pass http://127.0.0.1:7717;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 60s;
    }
}
```

### Caddy (automatic TLS on LAN)

```
scrape.local {
    tls internal
    reverse_proxy 127.0.0.1:7717
}
```

**Why reverse proxy instead of `--host 0.0.0.0`:**
- TLS termination at the proxy, not the Node.js process
- Access control (IP allowlists, basic auth) at the proxy layer
- Rate limiting and request filtering before hitting the scraper
- No changes to pagehaul configuration required

### DNS-Rebinding Pinning: Scope and Residual Unpinned Surface

IP pinning (validate-and-pin via undici custom `Agent` lookup) covers the **undici/light tier only** — every request made by `_fetchLightImpl`. The remaining fetch paths are documented, accepted residuals:

| Path | Status | Note |
|------|--------|------|
| undici light tier (`_fetchLightImpl`) | **Pinned** | `resolveAndPin` + custom Agent `lookup` consume the validated IP |
| `impit` tier-0 fetches | Unpinned | impit v0.14.9 has no custom-resolver API; post-fetch `validateFinalUrl` is defense-in-depth only (fires after connect) |
| Browser-tier Chromium DNS | Unpinned | Mitigated in-flight by `context.route()` re-validation; Chromium resolves DNS per-context |
| robots.txt / sitemap.xml fetchers (`robots.mjs`) | Unpinned | `redirect: 'manual'` + per-hop `validateRedirectUrl` on every hop, but connections are not IP-pinned |
| Proxy path | Unpinned by design | ProxyAgent handles DNS at the proxy — pinning the direct IP would bypass the proxy |
| XHR capture | Rides browser path | Covered by the Chromium mitigation |

Publish does not require closing these; it requires that this table stays accurate. See the 2026-09-09 publish-gate record (F13).

## 🚧 Known Limitations (Will Not Fix)

1. **Browser runs without sandbox on Termux** — this is an Android/Termux limitation with Chromium. Firefox via playwright does not have this issue. Do not run this scraper on untrusted or shared devices.
2. **npm dependencies** — we rely on third-party packages. Each has its own attack surface. Supply chain upgrades (Sep 2026): undici 7.19.0 → 7.29.1 (16 HIGH CVEs fixed), happy-dom 20.11.1 → 20.14.0 (2 RCE CVEs fixed).
3. **No WebView sandboxing** — the scraper is CLI-based, not a sandboxed app. On Termux, Chromium runs with `--no-sandbox` due to Android's lack of user namespace support.
4. **DNS rebinding TOCTOU (time-of-check-time-of-use)** — DNS resolution validates the target IP at time T, but the TCP connection is established at time T+δ. The DNS cache TTL is 5 seconds (`DNS_CACHE_TTL` in `ssrf.mjs`), meaning a malicious DNS record could point to a safe IP during validation, then switch to an internal IP before the connection is established. Mitigation: the 5-second TTL minimizes the window. No perfect fix exists without DNS-over-HTTPS or connection-time revalidation (both require DNS pipeline refactoring). This is documented, not patched — a fix is tracked in the competitive roadmap.
5. **Crawl memory without checkpointing** — Without `--checkpoint`, the BFS queue (up to 60K entries) and visited set (up to 50K entries) accumulate in memory for the entire crawl lifetime. Browser-tier admission uses `canAdmitBrowser()` with 90%/95% RSS hysteresis (pressure at 90%, critical at 95%, recover at 85%) — queues are sized independently. For large crawls on memory-constrained devices (<1GB free), enable `--checkpoint` to flush results periodically
6. **DNS rebinding in impit tier (Tier 0)** — The impit library performs its own DNS resolution internally, bypassing the DNS rebinding mitigation used by Tier 1 (undici). Between `validateUrl()` and impit's actual TCP connection, an attacker-controlled DNS server can switch the hostname's A record from a public IP to `127.0.0.1`. Mitigation: (1) browser tiers (2/3) have the Playwright SSRF interceptor as a second validation layer, (2) Tier 1 pins the validated IP into the undici Agent's custom `lookup` (`resolveAndPin`, F13) so the connection consumes the same IP that was validated. Practical risk is LOW — requires attacker-controlled DNS + impit tier selected + target has exploitable localhost service. Full residual-unpinned surface is enumerated in the table above.
7. **No wall-clock deadline on /scrape and /extract** (Group B audit) — `/crawl` has a 100s deadline, but `/scrape` and `/extract` chain worst-case tier timeouts without a hard cap. Two concurrent attacker requests can hold both semaphore slots for extended periods. Fix tracked internally.
8. **~~_sanitizeFragment lacks DOMPurify~~** — **RESOLVED**. `_sanitizeFragment` now uses cheerio as primary sanitizer with cheerio mXSS protection as defense-in-depth (corruption guard for happy-dom backend). Applied to all `|html` extraction fields in `extractStructured`.
9. **~~Sitemap stdout unsanitized~~** — **RESOLVED**. `pagehaul map` now strips comprehensive ANSI sequences (CSI/OSC/DCS/APC/PM/SS2/SS3) and control chars (`\x00-\x1f`, `\x7f-\x9f`) from sitemap URLs before stdout write.
10. **Crawl cheerio parses full 50MB HTML** (Group B audit) — `_extractLinks` parses untruncated HTML; 50MB pages cause 250-500MB DOM spike. Fix planned (Task 5).
11. **DNS rebinding:** `validateUrl` resolves and checks IPs, but the HTTP client re-resolves independently. A DNS-rebinding attacker could serve a safe IP to validation and a private IP at connect. The 5-second DNS cache narrows the window. This is standard for scraper tools and acceptable for self-hosted deployments behind a firewall.

### Aug 26 Group B Audit Fixes Applied

11. **`_truncateJsonFields` TypeError on non-string fields** — Non-string `title`/`description` in JSON-LD structured data caused `.slice()` TypeError, returning an error response for that request. Fixed with `typeof === 'string'` guard (`src/lib/mcp.mjs`).
12. **Proxy-list path validation bypass** — `loadProxyList` silently fell back to raw `readFileSync` when `validatePath` rejected the path, defeating path traversal protection. Fixed to throw `PATH_TRAVERSAL` error. Comma-separated proxy lists (URLs with `/`) correctly skip path validation (`src/lib/proxy.mjs`).
13. **Missing `CRAWL_MAX_BYTES` cap for HTTP/CLI crawl paths** — MCP mode had a 10MB total output cap, but HTTP/CLI crawl paths had none. Added `MAX_CRAWL_BYTES = 10MB` accumulator that counts all yielded pages (`src/lib/crawl.mjs`).
14. **Proxy fallback exposes real IP** (documented, no code change) — `_withProxyFallback` retries without proxy only when the caller opts in with `proxyFallback: true`; without that opt-in a proxy failure is thrown as-is. Exposing the real IP is an accepted trade-off of the opt-in path: proxy failure = target ban risk anyway. Documented in code (`src/lib/fetch.mjs`).
15. **SSRF bypass env var scope** (documented, no code change) — `PAGEHAUL_SSRF_BYPASS=1` disables SSRF validation. Warning already fires at module load time. Strict `=== '1'` check means `=true` or `=1` (number) do NOT trigger bypass (`src/lib/ssrf.mjs`).

## 🔐 Dependency Security

Run these checks before releases:
```bash
cd pagehaul/src
npm audit
npm outdated
grep -c 'version' node_modules/*/package.json | sort -t: -k2 -rn | head -5
```

---

## 🛑 Guardrail Residual Risk

The private-content guard (`scripts/detect-private.mjs`, pre-commit + pre-push hooks) scans staged and committed files for sensitive paths, secret patterns, high-entropy strings, and concrete local-user paths (e.g. `/home/<username>/...`). It is a net, not a seal — it does **not** catch:

- **Obfuscation** — base64, hex, ROT13, or otherwise encoded secrets pass through as inert text; the guard runs no decoder.
- **Split strings** — a secret assembled at runtime from fragments (`"sk-" + "live_" + "..."`) never appears whole in any scanned line.
- **Prose descriptions** — a credential spelled out in prose ("my API key is sk-...") matches no pattern and is not flagged.
- **Commit metadata** — author name, committer email, and timestamps live outside file content and are never scanned.
- **Untracked, gitignored files** — the scanner only sees tracked files and the staging area; a secret in an untracked, gitignored file is invisible to both hooks.
- **`git push --no-verify`** — the raw-terminal flag skips the pre-push hook entirely; nothing in the guard can stop it.

**Docs policy (one line):** dev-tree path examples in docs and commit messages use `~/projects/pagehaul` or `/home/<username>/...` — never a real username, host name, or concrete local path.