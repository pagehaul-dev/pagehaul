# Security Remediation Plan — 2026-07-17

**Audit method**: 6 red-team agents × 3 validation councils
**Consensus**: 15 confirmed actionable findings, 19 false positives rejected, 8 duplicates merged
**Baseline**: 418 tests passing, 0 failures

---

## TIER 1: Fix Before Release (4 tasks)

### SEC-040: Fix Verified Installer Hash Chain
- **Finding**: REDSUP-001 + REDSUP-002
- **Severity**: CRITICAL
- **Files**: `install-verified.sh`, `install.sh.sha256`
- **Problem**: `install-verified.sh` downloads both `install.sh` and `install.sh.sha256` from the same repo. Attacker who compromises the repo updates both files → verification passes. Additionally, the committed hash is stale (doesn't match current `install.sh`).
- **Fix**:
  1. Update `install.sh.sha256` to match current `install.sh` hash
  2. Change verification to pin to a git commit hash instead of file hash
  3. Verify `git ls-remote HEAD` against a hardcoded commit before downloading
- **Test**: Manual verification that `install-verified.sh` passes with current `install.sh`
- **Risk**: LOW — installer script only, no runtime code change
- **Effort**: 30 min

### SEC-041: Pin rebrowser-patches Integrity
- **Finding**: REDBRW-001 + REDSUP-003
- **Severity**: HIGH
- **Files**: `src/lib/browser.mjs`, `src/lib/browser-pool.mjs`
- **Problem**: `execFileSync` runs rebrowser-patches patcher.js at runtime with no integrity check. Supply chain compromise = full process RCE.
- **Fix**:
  1. Add a known-safe version allowlist: `const SAFE_VERSIONS = ['1.0.19']`
  2. Before `execFileSync`, verify `require('rebrowser-patches/package.json').version` is in allowlist
  3. If version not in allowlist, skip patching and log warning
  4. Add same check in `browser-pool.mjs`
- **Test**: Unit test that mock version check rejects unknown versions
- **Risk**: LOW — adds guard, doesn't change existing behavior for pinned version
- **Effort**: 30 min

### SEC-042: Non-loopback Auth Requirement
- **Finding**: REDLOG-001
- **Severity**: HIGH
- **Files**: `src/serve.mjs`
- **Problem**: When bound to non-loopback (0.0.0.0), server has no authentication. Anyone on the network can use it as an SSRF proxy.
- **Fix**:
  1. When `host !== '127.0.0.1'`, require `PAGEHAUL_API_KEY` env var
  2. If not set, log error and exit (don't start server)
  3. All `/scrape`, `/crawl`, `/extract` endpoints check `Authorization: Bearer <key>` header
  4. `/health` remains unauthenticated (needed for health checks)
  5. Add middleware: `const checkAuth = (req, res, next) => { if (!apiKey || req.headers.authorization === `Bearer ${apiKey}`) return next(); res.writeHead(401); res.end() }`
- **Test**: Unit tests for auth middleware (valid key, missing key, wrong key)
- **Risk**: LOW — additive, no change for localhost users
- **Effort**: 1h

### SEC-043: Update Documentation for install-verified.sh
- **Finding**: REDSUP-004
- **Severity**: MEDIUM (documented HIGH)
- **Files**: `README.md`, `install.sh`
- **Problem**: Primary install method is `curl | bash`. Verified installer exists but isn't the documented default.
- **Fix**:
  1. Make `install-verified.sh` the documented install method in README
  2. Add warning in `install.sh` directing users to verified path
  3. Update SECURITY.md with installation security guidance
- **Test**: N/A — documentation only
- **Risk**: NONE
- **Effort**: 20 min

---

## TIER 2: Fix This Sprint (7 tasks)

### SEC-044: MCP Crawl Memory Cap
- **Finding**: REDDOS-001
- **Severity**: HIGH
- **Files**: `src/lib/mcp.mjs`
- **Problem**: MCP crawl accumulates all results with full HTML in memory. 50 pages × 50MB DOM cap = 2.5GB on 2.7GB device.
- **Fix**:
  1. Strip `html` field from MCP crawl results (agents need markdown, not raw HTML)
  2. Keep only `title`, `markdown`, `url`, `depth`, `links` in MCP response
  3. Add cumulative memory check: if `JSON.stringify(results).length > 10_000_000` (10MB), stop accumulating and return partial results with a `truncated: true` flag
- **Test**: Unit test that verifies MCP crawl response doesn't include `html` field. Unit test for memory cap truncation.
- **Risk**: LOW — changes MCP response shape (removes html field), but MCP clients don't use raw HTML
- **Effort**: 45 min

### SEC-045: Crawl Concurrency Guard
- **Finding**: REDDOS-002
- **Severity**: HIGH
- **Files**: `src/serve.mjs`
- **Problem**: `/crawl` endpoint bypasses the concurrency semaphore that protects `/scrape`. Multiple concurrent crawls can exhaust memory.
- **Fix**:
  1. Add a separate crawl semaphore: `const MAX_CONCURRENT_CRAWLS = 3`
  2. Wrap `handleCrawl` with `acquire`/`release` using this semaphore
  3. If all slots taken, return 503 with `Retry-After: 10`
- **Test**: Unit test that verifies 4th concurrent crawl returns 503
- **Risk**: LOW — adds queuing, doesn't change crawl behavior
- **Effort**: 30 min

### SEC-046: DNS Rebinding TOCTOU Mitigation
- **Finding**: REDNET-001 + REDNET-002
- **Severity**: HIGH
- **Files**: `src/lib/ssrf.mjs`, `src/lib/fetch.mjs`
- **Problem**: DNS cache TTL (5s) creates TOCTOU window. Chromium uses independent resolver.
- **Fix**:
  1. In `resolveAndCheck()`, return resolved IPs alongside the validation result
  2. In `_fetchUltraLightImpl` and `_fetchLightImpl`, connect to validated IP directly with Host header override
  3. This is the standard anti-DNS-rebinding pattern (used by Google Chrome, curl with --resolve)
  4. For browser tiers: add `--host-resolver-rules` Chromium flag to force DNS through Node's validated path
- **Test**: Unit test that verifies fetch uses validated IP, not re-resolved DNS. Integration test with mock DNS server.
- **Risk**: MEDIUM — changes fetch architecture. Host header override must work with HTTPS SNI. May need fallback for HTTPS.
- **Effort**: 2h

### SEC-047: Proxy Fallback Restriction
- **Finding**: REDNET-003
- **Severity**: MEDIUM
- **Files**: `src/lib/fetch.mjs`
- **Problem**: Proxy fallback retries without proxy on any failure, bypassing proxy-level network segmentation.
- **Fix**:
  1. In `_withProxyFallback`, only retry without proxy for connection-level errors: `ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`
  2. Do NOT fall back for HTTP errors (407 auth, 403 blocked, etc.)
  3. Log warning when proxy fallback triggers: `[PROXY_FALLBACK] ${url} — proxy unreachable, direct connection`
- **Test**: Unit test that verifies 407 from proxy does NOT trigger fallback. Unit test that ECONNREFUSED does trigger fallback.
- **Risk**: LOW — restricts behavior to be more secure
- **Effort**: 30 min

### SEC-048: HTTP Server Timeouts
- **Finding**: REDDOS-005
- **Severity**: MEDIUM
- **Files**: `src/serve.mjs`
- **Problem**: No `headersTimeout` or `requestTimeout` on HTTP server. Slow clients can hold connections indefinitely (Slowloris).
- **Fix**:
  1. After `server.listen()`, set `server.headersTimeout = 15_000` (15s to send headers)
  2. Set `server.requestTimeout = 120_000` (120s matches crawl timeout)
  3. Skip `keepAliveTimeout` — Node.js default (5s) is fine
- **Test**: Unit test that verifies timeout properties are set on server
- **Risk**: LOW — adds standard security hardening. 15s header timeout is generous.
- **Effort**: 10 min

### SEC-049: Expand CODEOWNERS
- **Finding**: REDSUP-005
- **Severity**: MEDIUM
- **Files**: `.github/CODEOWNERS`
- **Problem**: Missing required review for install scripts, dependency files, CI workflows, serve.mjs, proxy.mjs.
- **Fix**:
  ```
  install.sh                  @light-0x01
  install-verified.sh         @light-0x01
  src/package.json            @light-0x01
  src/package-lock.json       @light-0x01
  scripts/                    @light-0x01
  .github/workflows/          @light-0x01
  src/lib/detect.mjs          @light-0x01
  src/lib/proxy.mjs           @light-0x01
  src/serve.mjs               @light-0x01
  ```
- **Test**: N/A — config file
- **Risk**: NONE
- **Effort**: 5 min

### SEC-050: Auto-enable WebRTC Blocking with Proxy
- **Finding**: REDBRW-003
- **Severity**: MEDIUM
- **Files**: `src/lib/browser.mjs`
- **Problem**: WebRTC IP leak when proxy configured but --block-webrtc not passed.
- **Fix**:
  1. In launch flag construction: `if (blockWebrtc || proxy) launchFlags = [...launchFlags, ...WEBRTC_FLAGS]`
  2. Log when auto-enabling: `[BROWSER] Auto-enabling WebRTC blocking (proxy configured)`
- **Test**: Unit test that verifies WEBRTC_FLAGS present when proxy is set without blockWebrtc
- **Risk**: LOW — additive behavior change, documented
- **Effort**: 5 min

---

## TIER 3: Fix This Month (12 tasks)

### SEC-051: MCP Error Sanitization
- **Finding**: REDINJ-002
- **Fix**: Sanitize `err.message` in `_mcpError` with `.replace(/[\r\n\x00]/g, '_')`
- **Effort**: 5 min

### SEC-052: tierHint Prototype Guard
- **Finding**: REDINJ-003
- **Fix**: Add `if (['__proto__','constructor','prototype'].includes(domain)) continue;` in tierHint iteration in `mcp.mjs`, `serve.mjs`, `crawl.mjs`
- **Effort**: 15 min

### SEC-053: CSS Selector Length Limit
- **Finding**: REDINJ-004
- **Fix**: Add `if (selector.length > 500) throw new Error('Selector too long')` in `formatOutput` selector path
- **Effort**: 5 min

### SEC-054: install.sh bashrc Validation
- **Finding**: REDSUP-010
- **Fix**: Write alias to `~/.pagehaul.rc`, source from bashrc. Validate content before writing.
- **Effort**: 20 min

### SEC-055: Explicit --ignore-scripts in install.sh
- **Finding**: REDSUP-006
- **Fix**: Change `npm ci` to `npm ci --ignore-scripts` in `install.sh`
- **Effort**: 2 min

### SEC-056: Full npm audit in CI
- **Finding**: REDSUP-008
- **Fix**: Add `npm audit --audit-level=low` (without --omit=dev) as CI step
- **Effort**: 5 min

### SEC-057: patch-playwright.sh Content Hash Check
- **Finding**: REDSUP-009
- **Fix**: Add sha256 verification of coreBundle.js before sed patching
- **Effort**: 15 min

### SEC-058: Dependabot Reviewers Config
- **Finding**: REDSUP-007
- **Fix**: Add `reviewers: ["light-0x01"]` to `.github/dependabot.yml`
- **Effort**: 5 min

### SEC-059: npm audit in update.sh
- **Finding**: REDSUP-011
- **Fix**: Add `npm audit --audit-level=moderate` after `npm update` in `scripts/update.sh`
- **Effort**: 5 min

### SEC-060: Null Crash Guard in Metadata
- **Finding**: REDINJ-005
- **Fix**: Optional chaining in `format.mjs`: `$(el).attr('property')?.replace(...)`
- **Effort**: 5 min

### SEC-061: DNS Failure Cache TTL Reduction
- **Finding**: REDNET-004
- **Fix**: Change `DNS_FAIL_TTL = 2_000` to `DNS_FAIL_TTL = 500` in `ssrf.mjs`
- **Effort**: 2 min

### SEC-062: /extract Concurrency Guard
- **Finding**: REDNET-005
- **Fix**: Add semaphore to `handleExtract` (use scrape semaphore, not crawl)
- **Effort**: 10 min

---

## TIER 4: Backlog (6 tasks)

| ID | Finding | Fix | Effort |
|---|---|---|---|
| SEC-063 | Proxy username in process list (REDSUP-013) | Strip userinfo entirely from proxy URL | 5 min |
| SEC-064 | tierHint temp file permissions (REDBRW-007) | Set `mode: 0o600` on writeFileSync | 2 min |
| SEC-065 | Shutdown race (REDBRW-009) | Document 5s force-exit as intentional | 5 min |
| SEC-066 | robots.txt default documentation (REDLOG-008) | Add warning log when crawl runs without checkRobots | 10 min |
| SEC-067 | provenance=true inert (REDSUP-012) | Add id-token: write to publish workflow OR remove from .npmrc | 5 min |
| SEC-068 | Inconsistent version pinning (REDSUP-014) | Pin all runtime deps to exact versions or document semver strategy | 15 min |

---

## EXECUTION ORDER

```
Phase A (Day 1): Tier 1 — SEC-040, SEC-041, SEC-042, SEC-043
  → Run full test suite after each task
  → Commit individually with descriptive messages

Phase B (Day 2): Tier 2 — SEC-044 through SEC-050
  → SEC-046 (DNS rebinding) is highest complexity — start first
  → Run full test suite after each task

Phase C (Days 3-5): Tier 3 — SEC-051 through SEC-062
  → Most are 5-min fixes — batch commit where related
  → Run full test suite daily

Phase D (Ongoing): Tier 4 — SEC-063 through SEC-068
  → Background tasks, no urgency
```

## VERIFICATION

After all Tier 1 + Tier 2 fixes:
```bash
cd src && npm test                              # All 418+ tests must pass
cd src && npx eslint src/lib/ src/serve.mjs     # No lint errors
cd src && npx prettier --check '**/*.mjs'       # Format clean
node src/scrape.mjs https://httpbin.org/html --tier=ultralight  # Smoke test
```

After all tiers complete:
```bash
# Re-run the original 6-agent security audit to verify fixes
# Expected: 0 CRITICAL, 0 HIGH, reduced MEDIUM/LOW
```

## RISK ASSESSMENT

| Change | Risk | Mitigation |
|---|---|---|
| SEC-042 (auth requirement) | Could break existing non-loopback users | Only triggers when host ≠ 127.0.0.1 AND PAGEHAUL_API_KEY not set. Users must set the env var. |
| SEC-046 (DNS pinning) | HTTPS SNI compatibility | Test with popular HTTPS sites. Fallback to non-pinned for HTTPS if SNI breaks. |
| SEC-047 (proxy fallback restriction) | Could break legitimate proxy usage | Only changes behavior for proxy auth failures (407). Connection failures still fall back. |
| SEC-044 (MCP html strip) | MCP clients expecting html field | html field was never in MCP schema definition. Remove from response shape. |

## COUNCIL REVIEW LOG

- **Security Council**: Rejected 19/30 findings as false positives. Downgraded REDINJ-001 (checkpoint path traversal) to rejected — self-attack only.
- **Architecture Council**: Verified code paths for all 30 findings. Found 3 misleading findings (REDLOG-001 defaults to 127.0.0.1, REDLOG-002 is atomic, REDBRW-005 mutex prevents loop).
- **Risk Council**: Assessed all 30 findings for business impact. Reassessed to 0 CRITICAL, 1 HIGH, 6 MEDIUM, 23 LOW. Launch readiness: READY.
- **RedNET (SSRF)**: Found 7 new findings (3 HIGH, 2 MEDIUM, 2 LOW). DNS rebinding TOCTOU is the root cause for most SSRF concerns.
- **RedSUP (Supply Chain)**: Found 14 new findings (2 CRITICAL, 3 HIGH, 6 MEDIUM, 3 LOW). Broken installer hash chain is the most urgent fix.
