# pagehaul Backward Compatibility Policy

## Scope: What This Policy Covers

**Public API surfaces** — anything documented in README, `--help`, `index.d.ts`, or the MCP `tools/list` response — are covered by this policy. These include:

| Surface | Examples | Stability |
|---------|----------|-----------|
| CLI flags (documented in `--help`) | `--tier`, `--format`, `--proxy`, `--capture-xhr` | Stable within 0.x |
| MCP tool names + required params | `scrape`, `crawl`, `extract`, `map`, `watch`, `bulk_scrape` | Stable |
| MCP `outputSchema` fields | `content`, `tier`, `waf` | Stable |
| HTTP endpoint paths | `/scrape`, `/crawl`, `/extract`, `/map`, `/health`, `/metrics` | Stable |
| HTTP response envelope | `{ ok, error, code }` | Stable |
| Output format keys | JSON: 12 top-level keys; Markdown: H1 + body + Links | Stable |
| scrape.config.json documented keys | `tier`, `format`, `timeout`, etc. (13 keys) | Stable |

**Internal surfaces** — NOT covered by this policy, change at will with no deprecation cycle:

- `_`-prefixed exports and fields (`_truncateJsonFields`, `_setAuthRequired`, `_meta`)
- Undocumented environment variables
- Internal modules and helper functions
- HTML sanitization defense-in-depth layer (`cleanHtml` in cheerio)

## Version Compatibility Guarantees

### Within 0.x (same minor version, e.g., 0.3.1 → 0.3.2)

**Guaranteed stable:**
- **CLI flags:** All documented flags remain functional.
- **MCP tool schemas:** Tool names (`scrape`, `crawl`, `extract`, `map`, `watch`, `bulk_scrape`), required parameters, and the JSON-RPC 2.0 response envelope structure are stable. New optional parameters may be added without notice. Existing parameters are never removed or renamed.
- **HTTP API:** All endpoint paths (`/`, `/health`, `/scrape`, `/crawl`, `/extract`, `/map`, `/metrics`), query parameter names, and response envelope structure (`{ok, error, code}`) are stable. New optional response fields may be added. Existing fields are never removed or renamed.
- **Output format:** JSON keys (`url`, `title`, `description`, `content`, `textContent`, `excerpt`, `htmlLength`, `textLength`, `linkCount`, `links`, `metadata`, `tables`), Markdown structure (H1 title, body, Links section), and HTML sanitization behavior are stable. New optional keys may be added.
- **scrape.config.json:** All documented keys remain functional. Unknown keys are silently ignored (forward compat).

### Across minor versions (0.2 → 0.3)

Breaking changes require:
1. **Deprecation warning** in at least one prior minor version (e.g., deprecate in 0.2.x, remove in 0.3.x)
2. **Migration guide** in CHANGELOG.md with before/after examples
3. **Minimum 1 minor version of overlap** (deprecate → remove cycle). 
Breaking changes include: removing a CLI flag, renaming an MCP tool or parameter, removing an HTTP response field, changing the JSON output structure, removing a config key.

**Deprecation policy (operational mechanics).** pagehaul is pre-1.0 (currently 0.2.x). SemVer applies with its pre-1.0 caveat: while the major version is 0, minor bumps (0.2 → 0.3) may include breaking changes. pagehaul voluntarily holds itself to a stricter rule than semver requires:

- **Deprecated** means: the flag, MCP tool, parameter, HTTP endpoint, response field, or config key still works, but using it prints a stderr warning (`[deprecation] <what> — use <replacement>; removal in 0.(X+1)`) and the change is listed under a `### Deprecated` heading in CHANGELOG.md (Keep a Changelog 1.1.0 format).
- **Minimum notice: one minor version.** A surface deprecated in 0.2.x is removed no earlier than 0.3.0; deprecated in 0.3.x, no earlier than 0.4.0. **Patch releases (0.2.x) never remove anything.**
- Removal ships with a migration note in CHANGELOG.md and, for CLI/MCP/HTTP changes, an update to `docs/UPGRADING.md`.
- Internal surfaces (`_`-prefixed exports, undocumented env vars, internal modules) are not covered and may change without notice — see [COMPATIBILITY.md scope](#scope-what-this-policy-covers).

### MCP Protocol Version

The server returns `protocolVersion: '2026-07-28'` in the `initialize` response. MCP clients negotiate against this string. Changes to protocol behavior require a protocol version bump. The `protocolVersion` field is the compatibility contract — clients use it to negotiate capabilities.

### HTML Output Allowlist

The `cleanHtml` block list is stable within 0.x. Its job is removal, not selection: it strips `<script>`, `<style>`, `<noscript>`, `<iframe>`, `<object>`, `<embed>`, `on*` handlers and `javascript:` URIs, and leaves the rest of the markup intact. Adding a blocked tag is non-breaking; un-blocking one changes what reaches your output and requires a deprecation cycle.

The cheerio `cleanHtml` defense-in-depth layer is internal and may change without notice. It strips `script`, `style`, `noscript`, `iframe`, `object`, `embed`, `meta`, `nav`, `footer`, `header`, `aside`, `.sidebar`, `.ad`, `.cookie-consent` — this is security hardening, not a content contract.

### scrape.config.json Forward Compatibility

Unknown keys are silently ignored (no warning, no error). This is intentional: a user on 0.1 can add a key that 0.2 introduces without the upgrade breaking their config. To detect typos, users can run `pagehaul config --raw` which shows the resolved config including unknown keys.

### 1.0+ (stable)

SemVer strictly enforced. No breaking changes without major version bump. Deprecation cycle: warn in X, remove in X+2 minimum.

## What Is NOT Guaranteed

- **Underscore-prefixed fields and exports** (`_meta`, `_truncateJsonFields`, `_setAuthRequired`, etc.): These are internal implementation details. They may change or be removed without notice. No underscore-prefixed fields appear in any documented API response envelope — this convention is clean and consistent.
- **Exact content formatting:** The text content of scraped pages varies with the page itself. Structure is guaranteed; text is not.
- **Performance characteristics:** Memory usage, timeout defaults, and concurrency limits may change between versions.
- **Security header values:** The specific CSP, HSTS, and other security header values may tighten between versions (more restrictive is never a breaking change).

## Breaking Change Process

1. **Proposal:** Open a GitHub issue labeled `breaking-change` with rationale, affected surface, and migration path
2. **Deprecation:** Add runtime warnings in the current minor version
3. **Documentation:** Update CHANGELOG.md, CONTRIBUTING.md, and any affected docs
4. **CI gate:** Add backward compat tests that fail if the deprecated behavior is removed before the timeline
5. **Removal:** Ship in the next minor version with migration guide

## CI Integration

The compat test suite (`test:compat`) runs in CI on every PR. Tests that check schema stability (tool names, response envelope, output keys) are designed to **fail on intentional breaking changes**, forcing the team to update the compat tests as part of the breaking change PR — creating an explicit record of what changed and why.

## Environment Variables

Environment variables are part of the public contract. Renaming or removing an env var is a breaking change requiring a deprecation cycle.

| Variable | Purpose | Default |
|----------|---------|---------|
| `PAGEHAUL_PORT` | Server listen port | `7717` |
| `PAGEHAUL_HOST` | Server bind address | `127.0.0.1` |
| `PAGEHAUL_API_KEY` | Bearer token for auth | (none) |
| `PAGEHAUL_BROWSER` | Browser selection | `auto` |
| `PAGEHAUL_COOKIE_JAR_ENABLE` | Enable/disable light-tier cookie jar | `1` (enabled) |
| `PAGEHAUL_CACHE_DISABLE` | Disable disk cache (multi-user isolation) | `0` (enabled) |
| `PAGEHAUL_LIVE` | Gate live-network integration tests (not a product mode) | `0` (disabled) |
| `PAGEHAUL_AD_BLOCK_DISABLE` | Disable ad/tracker blocklist | `0` (enabled) |
| `PAGEHAUL_SESSION_SWEEP_ENABLE` | Enable server-side session sweep | `0` (disabled) |
| `PAGEHAUL_SESSION_SWEEP_DISABLE` | Disable CLI session sweep | `0` (enabled) |
| `PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT` | Allow sweep running as root | `0` (disabled) |
| `PAGEHAUL_SESSION_TTL_HOURS` | Session TTL | `24` |
| `PAGEHAUL_SESSION_MAX` | Max session count | `10` |
| `PAGEHAUL_RATE_MAX` | Max requests per window | `30` |
| `PAGEHAUL_DNS_OVER_HTTPS` | Enable DNS-over-HTTPS resolution | `0` (disabled) |
| `PAGEHAUL_2CAPTCHA_KEY` | Inert — accepted, no effect; no CAPTCHA-solving capability ships | (none) |
| `PAGEHAUL_2CAPTCHA_URL` | Inert — accepted, no effect; no CAPTCHA-solving capability ships | `https://2captcha.com` |
| `PAGEHAUL_SSRF_BYPASS` | Bypass SSRF checks (dev/test only) | `0` (disabled) |
| `PAGEHAUL_WARM_POOL_TTL_MS` | Warm-pool TTL in ms (0 disables pooling) | `30000` |
| `PAGEHAUL_LOG_FORMAT` | HTTP server log format (`text`\|`json`) | `text` |
| `PAGEHAUL_TENANT_ID` | Tenant identifier for multi-tenant isolation | `default`/`mcp`/`cli` |
| `PAGEHAUL_DISABLE_DOMAIN_RATE` | Disable per-domain rate limiting | `0` (enabled) |
| `PAGEHAUL_EXTRACT_VALUE_MAX` | Max CSS-extraction field value in bytes | `1048576` |
| `PAGEHAUL_OLLAMA_MODEL` | Ollama model for LLM-judge benchmarking (benchmark-only) | (none) |
| `CHROMIUM_FLAGS` | Extra Chromium launch flags | (none) |
| `PUPPETEER_EXECUTABLE_PATH` | Override Chromium executable path | (none) |
| `PAGEHAUL_BLOCKLIST_FILE` | Path to a hosts-format blocklist file | (none) |
| `PAGEHAUL_WATCH_HASH_DIR` | Watch-mode hash store directory | `~/.pagehaul/watch` |
| `PAGEHAUL_DOMAIN_INTEL_PERSIST` | Persist domain-intel to disk | `0` (disabled) |
| `NO_COLOR` | Disable ANSI color output | (none) |
| `SCRAPER_MAX_TOKENS` | Truncate markdown output to N tokens | (none) |
| `PAGEHAUL_E2E` | Test-only — gates live-network E2E tests; not read by product code | `0` (disabled) |
