# Security Policy & Considerations — pagehaul

## Supported Versions

| Version | Supported          |
|---------|--------------------|
| 0.2.x   | ✅                 |

## Reporting a Vulnerability

Email pandabuild@users.noreply.github.com with details. Do NOT post exploitable PoCs publicly or open a GitHub issue for security reports — private disclosure only.

- **Response time**: We aim to acknowledge reports within 48 hours (best effort — single-maintainer project)
- **Disclosure policy**: We follow a coordinated 90-day disclosure policy

---

## Threat Model

This scraper runs CLI commands on your Linux, macOS, or Android/Termux device. The threats are:

1. **Malicious URL injection** — A crafted URL could exploit the shell wrapper
2. **Remote code execution via WebSocket** — (N/A, no WebSocket)
3. **Data exfiltration via scraped content being sent to malicious servers** — (scraper fetches URLs you provide; only your input dictates destinations)
4. **Chromium browser process escaping sandbox** — Chromium runs in headless mode with sandbox disabled (`--no-sandbox` due to Termux constraints). This is a known limitation.

### HTTP Server Mode Threats

When running `scrape serve`, an HTTP server listens on port 7717 (configurable). Additional threats:

5. **SSRF via query parameters** — An attacker could craft `GET /scrape?url=http://127.0.0.1/admin` to scan internal services. **Mitigated** by `validateUrl()` in `serve.mjs` — all incoming URLs pass through DNS resolution + `net.BlockList` CIDR checking (OWASP May 2025 compliant). Private IPs, localhost, non-HTTP schemes, IPv4-mapped IPv6, and DNS rebinding (5s cache window) are all blocked. Fail-closed: DNS errors default to blocked. Additionally, DNS lookups are deduplicated per-hostname via an in-flight mutex to prevent TOCTOU race conditions (MED-1), and blocked entries are retained in the LRU cache under pressure to prevent cache eviction bypasses (GAP-9).
6. **Cross-origin requests** — External websites could call the server via JavaScript. **Mitigated** by CORS headers that only allow `localhost` and `127.0.0.1` origins. External origins receive no CORS headers and are blocked by browser same-origin policy.
7. **Denial of service** — Many concurrent scrape requests could exhaust memory (Chromium ~350MB per instance). **Mitigated** by: no batch mode in server v1 (one URL per request), Node.js heap capped at 512MB via `NODE_OPTIONS` (set by the installer script; for manual installs, add `NODE_OPTIONS='--max-old-space-size=2700'` to your `.env` or shell profile), rate limiting, and Readability parse timeout (enforced via `formatOutput()` timeout wrapper — returns null on slow parses, triggering cheerio fallback) (GAP-5).
8. **Authentication on non-loopback** — When bound to `127.0.0.1`, no auth is required (localhost-only access). When bound to a non-loopback address (e.g., `--host 0.0.0.0`), `PAGEHAUL_API_KEY` env var must be set — all `/scrape`, `/crawl`, `/extract` endpoints require `Authorization: Bearer <key>`. `/health` remains unauthenticated (for load balancers). **Mitigated** by `checkAuth()` middleware in the request router.
9. **SSRF amplification via /crawl** — An attacker could submit a URL that discovers and crawls internal services. **Mitigated** by: SSRF validation on every discovered link before BFS queue entry, rate limiting (default 1000ms delay), maxPages cap (50), depth cap (10), and `validateUrl()` on the initial input URL.
10. **Content extraction via /extract** — An attacker could extract content from arbitrary URLs including internal services. **Mitigated** by: SSRF validation on the input URL via `validateUrl()`, HTTP-only tiers (no browser, no OOM risk), and rate limiting.
11. **SSRF via /map sitemap** — An attacker could submit a sitemap URL returning `<loc>` values pointing to internal services. **Mitigated** by: per-URL SSRF validation on all `<loc>` values returned by `fetchSitemap()` before inclusion in results (HIGH-2). Matches MCP handler behavior.

## Mitigations in Place

### Input Sanitization
- URL validation: must start with `http://` or `https://`
- No `eval()` or dynamic code execution from URL parameters
- `--out` path is relative to working directory (no absolute path overwrite without explicit intent)
- **Path traversal prevention**: All file-reading CLI flags (`--batch`, `--proxy-list`, `--checkpoint-path`, `--tier-hint`) pass through `validatePath()` which resolves symlinks and rejects escape from `cwd/` or `~/` (MED-7)
- **Checkpoint symlink TOCTOU**: `saveCheckpoint` uses `fs.openSync('wx')` to atomically create the temp file — fails if the path is a symlink, preventing TOCTOU attacks where an attacker replaces the temp path with a symlink between creation and write
- **Config file validation**: Tier/tierCap validated against allowlist (`ultralight/light/balanced/heavy`), proxy URLs validated via `new URL()`, concurrency validated as integer 1-32, browser path must be absolute — invalid values silently fall back to defaults (GAP-6)
- **CSS selector length cap**: Extract selectors capped at 200 characters to prevent ReDoS on adversarial selectors (MED-6)

### HTML Sanitization (Defense-in-Depth)
- **DOMPurify** is the primary HTML sanitizer — blocks `<script>`, `<iframe>`, `<embed>`, `<object>`, `<svg>`, `on*` handlers, and dangerous URI schemes (`javascript:`, `data:`, `vbscript:`)
- **cheerio** is the defense-in-depth layer — strips `<script>`, `<style>`, `<noscript>`, `<iframe>`, `<object>`, `<embed>` tags, `on*` attributes, and dangerous URI schemes from all URI-bearing attributes (`href`, `src`, `formaction`, `xlink:href`)
- **URI scheme checks** use `decodeURIComponent()` before regex matching — catches percent-encoded bypasses like `javascript%3a` (CRIT-1)
- **Markdown injection prevention**: YAML front matter escapes control characters (NUL, BEL, ESC); markdown link footer escapes brackets `[]` to prevent `[injected](phishing.com)` injection (MED-11, GAP-8)
- **Raw HTML stripping**: HTTP `/crawl` results strip the `html` field to match MCP behavior — only formatted output (markdown/HTML/JSON) passes through DOMPurify + cheerio sanitization (HIGH-4)
- **mXSS regression tests**: 7 mutation-based XSS test cases cover DOM parser/serializer divergence vectors — SVG/MathML namespace confusion, HTML comment abuse, encoding tricks (null bytes, tabs, newlines in `javascript:` URIs), DOM clobbering, base64-encoded `data:text/html`, and nested encoding bypass. Verified with cheerio DOM parsing (not raw string matching) to distinguish inert entity-encoded payloads from active attribute injection. (`tests/format.test.mjs`)

### Browser Security
- `--no-sandbox` is necessary on Termux (Android doesn't support user namespaces)
- All other security flags are set:
  - `--disable-setuid-sandbox`
  - `--disable-hang-monitor`
  - `--disable-popup-blocking`
  - `--mute-audio` (prevents audio-based exploits)
  - `--disable-webrtc` — **always enabled by default** to prevent WebRTC ICE candidate IP leaks (MED-2). Internal IP addresses are never exposed to remote pages.
- No extensions loaded
- No persistent profile (fresh every launch)
- **WebSocket SSRF interception**: `page.routeWebSocket()` intercepts WebSocket upgrade requests in browser tiers — malicious pages cannot use `ws://` to reach internal services (HIGH-1)
- **Firefox alternative**: When Firefox is detected or selected via `--browser`, Chromium sandbox issues are avoided entirely. Firefox uses playwright's built-in fingerprinting.
- **Browser auto-detection**: `lib/detect.mjs` scans PATH and macOS `/Applications/` for installed browsers. Results are cached after first call.
- **`--browser` flag**: Explicitly selects browser: `auto|chromium|chrome|firefox|edge`. Default: auto (detect best available). Can also set via `PAGEHAUL_BROWSER` env var.
- **Browser pool context timeout**: Borrowed contexts auto-close after 120s if not returned, preventing memory exhaustion from leaked contexts on consumer crash (GAP-7)

### Playwright/Puppeteer
- Uses system browser (Chromium, Chrome, Firefox, or Edge — not downloaded by Playwright), reducing supply-chain risk
- `PLAYWRIGHT_BROWSERS_PATH=0` prevents Playwright from downloading untrusted browser binaries
- Android platform patch is minimal (single `process.platform` check override)

### npm Dependencies
- Dependencies are pinned in `package.json`
- Run `npm audit` before each release
- **Lifecycle script isolation**: `npm ci --ignore-scripts` prevents postinstall hooks from executing supply-chain payloads. `npm rebuild --ignore-scripts=false` is NOT used (MED-8) — pagehaul has no native addons requiring rebuild.
- **patchright-core supply chain**: `patchright-core` is a Playwright fork (Apache-2.0) with built-in stealth — no external monkey-patching. Exact-pinned at 1.61.1. Replaced both `playwright-core` and `rebrowser-patches` (dead project, Chromium 136).
- Known deprecations are tracked but not critical:
  - `glob@7` — widely used, no known vulnerability
  - `rimraf` pre-v4 — only used in transitive deps

### Version Pinning Strategy

Dependencies use two pinning levels based on execution risk:
- **Exact-pin** (no caret/tilde): packages whose code is `exec`'d at runtime — `impit` (0.14.3), `patchright-core` (1.61.1). Supply-chain compromise of these = full process RCE.
- **Caret-pin** (`^`): packages whose code is imported as a library — `cheerio`, `dompurify`, `happy-dom`, `@mozilla/readability`, `turndown`. These run in-memory with no system exec. Caret allows patch updates within semver range.

This is a deliberate tradeoff: exact-pinning what you exec minimizes attack surface; caret-pinning what you import allows security patches without manual intervention.

### Dependency Supply Chain

- **`npm ci` in CI and install script**: Both `.github/workflows/ci.yml` and `install.sh` use `npm ci` (not `npm install`) to install from the lockfile, preventing silent dependency resolution changes.
- **`npm audit` in CI**: Every push runs `npm audit --audit-level=moderate` to catch known vulnerabilities in all dependencies.
- **Installer integrity**: `install-verified.sh` uses git commit pinning — it verifies the remote HEAD matches a pinned commit hash before downloading, and fetches `install.sh` and `install.sh.sha256` from that exact commit via `raw.githubusercontent.com`. `install.sh.sha256` provides an additional SHA-256 checksum layer.
- **Single-maintainer dependency monitoring**: `impit` is maintained by a single developer. These are monitored via `npm audit` and checked during dependency update cycles.
- **Manual update workflow**: To update a dependency, run `npm update <pkg>`, then update the pinned commit in `install-verified.sh`, and regenerate the installer checksum: `sha256sum install.sh > install.sh.sha256`. All updates are reviewed before merge.

### Data Handling
- No telemetry, no analytics, no data collection
- Cache is stored locally in `src/.cache/`
- No network calls beyond the URLs you explicitly provide
- No API keys, no account system, no auth tokens stored

### Server Hardening
- **In-flight dedup failure isolation**: When a deduplicated request fails, the dedup key is deleted so subsequent waiters retry independently instead of sharing the rejection (GAP-3)
- **Extract cache key isolation**: Extract cache keys include the extract spec string — different extraction specs for the same URL produce separate cache entries, preventing stale cross-contamination (MED-4)
- **Crawl memory guard**: Without checkpointing enabled, crawl results are not accumulated in memory — the generator yields and discards sequentially, preventing unbounded array growth (HIGH-3)
- **Crawl queue growth ceiling**: BFS queue capped at 60,000 entries — prevents unbounded memory growth on link-heavy sites even when `visited` set hasn't reached its 50K ceiling
- **Rate limit off-by-one fix**: Rate limit check now validates `hits.length >= RATE_MAX` before recording the hit — prevents the previous behavior where 31 requests could slip through a 30-request limit (push-before-check allowed one extra)

## LAN / TLS Access via Reverse Proxy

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

## Known Limitations (Will Not Fix)

1. **Browser runs without sandbox on Termux** — this is an Android/Termux limitation with Chromium. Firefox via playwright does not have this issue. Do not run this scraper on untrusted or shared devices.
2. **npm dependencies** — we rely on third-party packages. Each has its own attack surface.
3. **No WebView sandboxing** — the scraper is CLI-based, not a sandboxed app. On Termux, Chromium runs with `--no-sandbox` due to Android's lack of user namespace support.
4. **DNS rebinding TOCTOU (time-of-check-time-of-use)** — DNS resolution validates the target IP at time T, but the TCP connection is established at time T+δ. The DNS cache TTL is 5 seconds (`DNS_CACHE_TTL` in `ssrf.mjs`), meaning a malicious DNS record could point to a safe IP during validation, then switch to an internal IP before the connection is established. Mitigation: the 5-second TTL minimizes the window. No perfect fix exists without DNS-over-HTTPS or connection-time revalidation (both require DNS pipeline refactoring). This is documented, not patched — a fix is tracked in the competitive roadmap.
5. **Crawl memory without checkpointing** — Without `--checkpoint`, the BFS queue (up to 60K entries) and visited set (up to 50K entries) accumulate in memory for the entire crawl lifetime. The `maxMemoryMB` RSS guard defaults to 400MB hard-stop, but queue/visited growth precedes RSS growth. For large crawls on memory-constrained devices (<1GB free), enable `--checkpoint` to flush results periodically
6. **DNS rebinding in impit tier (Tier 0)** — The impit library performs its own DNS resolution internally, bypassing the DNS rebinding mitigation used by Tier 1 (native fetch). Between `validateUrl()` and impit's actual TCP connection, an attacker-controlled DNS server can switch the hostname's A record from a public IP to `127.0.0.1`. Mitigation: (1) browser tiers (2/3) have the Playwright SSRF interceptor as a second validation layer, (2) Tier 1 validates DNS via `validateUrl` before connecting — the custom undici Agent connect override was removed for undici 7.x compatibility, so Tier 1 relies on standard Agent DNS resolution after SSRF validation. Practical risk is LOW — requires attacker-controlled DNS + impit tier selected + target has exploitable localhost service.

## Dependency Security

Run these checks before releases:
```bash
cd pagehaul/src
npm audit
npm outdated
grep -c 'version' node_modules/*/package.json | sort -t: -k2 -rn | head -5
```