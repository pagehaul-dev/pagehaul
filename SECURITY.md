# Security Policy & Considerations — pagehaul

## Supported Versions

| Version | Supported |
|---------|-----------|
| >= 1.4 | ✅ |
| >= 1.0 | ✅ (limited support) |
| < 1.0 | ❌ (archive-only) |

## Reporting a Vulnerability

Email light-0x01@users.noreply.github.com with details. Do NOT post exploitable PoCs publicly or open a GitHub issue for security reports — private disclosure only.

- **Response time**: We aim to acknowledge reports within 48 hours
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

5. **SSRF via query parameters** — An attacker could craft `GET /scrape?url=http://127.0.0.1/admin` to scan internal services. **Mitigated** by `validateUrl()` in `serve.mjs` — all incoming URLs pass through DNS resolution + `net.BlockList` CIDR checking (OWASP May 2025 compliant). Private IPs, localhost, non-HTTP schemes, IPv4-mapped IPv6, and DNS rebinding (5s cache window) are all blocked. Fail-closed: DNS errors default to blocked. **Note:** The DNS rebinding TOCTOU gap (time-of-check-time-of-use between validation and connection) is documented as a known limitation — see Known Limitations §4.
6. **Cross-origin requests** — External websites could call the server via JavaScript. **Mitigated** by CORS headers that only allow `localhost` and `127.0.0.1` origins. External origins receive no CORS headers and are blocked by browser same-origin policy.
7. **Denial of service** — Many concurrent scrape requests could exhaust memory (Chromium ~350MB per instance). **Mitigated** by: no batch mode in server v1 (one URL per request), Node.js heap capped at 512MB via `NODE_OPTIONS` (set by the installer script; for manual installs, add `NODE_OPTIONS='--max-old-space-size=2700'` to your `.env` or shell profile), and rate limiting.
8. **Authentication on non-loopback** — When bound to `127.0.0.1`, no auth is required (localhost-only access). When bound to a non-loopback address (e.g., `--host 0.0.0.0`), `PAGEHAUL_API_KEY` env var must be set — all `/scrape`, `/crawl`, `/extract` endpoints require `Authorization: Bearer <key>`. `/health` remains unauthenticated (for load balancers). **Mitigated** by `checkAuth()` middleware in the request router.
9. **SSRF amplification via /crawl** — An attacker could submit a URL that discovers and crawls internal services. **Mitigated** by: SSRF validation on every discovered link before BFS queue entry, rate limiting (default 1000ms delay), maxPages cap (50), depth cap (10), and `validateUrl()` on the initial input URL.
10. **Content extraction via /extract** — An attacker could extract content from arbitrary URLs including internal services. **Mitigated** by: SSRF validation on the input URL via `validateUrl()`, HTTP-only tiers (no browser, no OOM risk), and rate limiting.

## Mitigations in Place

### Input Sanitization
- URL validation: must start with `http://` or `https://`
- No `eval()` or dynamic code execution from URL parameters
- `--out` path is relative to working directory (no absolute path overwrite without explicit intent)

### Browser Security
- `--no-sandbox` is necessary on Termux (Android doesn't support user namespaces)
- All other security flags are set:
  - `--disable-setuid-sandbox`
  - `--disable-hang-monitor`
  - `--disable-popup-blocking`
  - `--mute-audio` (prevents audio-based exploits)
- No extensions loaded
- No persistent profile (fresh every launch)
- **Firefox alternative**: When Firefox is detected or selected via `--browser`, Chromium sandbox issues are avoided entirely. Firefox uses patchright-core's built-in fingerprinting.
- **Browser auto-detection**: `lib/detect.mjs` scans PATH and macOS `/Applications/` for installed browsers. Results are cached after first call.
- **`--browser` flag**: Explicitly selects browser: `auto|chromium|chrome|firefox|edge`. Default: auto (detect best available). Can also set via `PAGEHAUL_BROWSER` env var.

### Playwright/Puppeteer
- Uses system browser (Chromium, Chrome, Firefox, or Edge — not downloaded by Playwright), reducing supply-chain risk
- `PLAYWRIGHT_BROWSERS_PATH=0` prevents Playwright from downloading untrusted browser binaries
- Android platform patch is minimal (single `process.platform` check override)

### npm Dependencies
- Dependencies are pinned in `package.json`
- Run `npm audit` before each release
- Known deprecations are tracked but not critical:
  - `glob@7` — widely used, no known vulnerability
  - `rimraf` pre-v4 — only used in transitive deps
  - `whatwg-encoding` — only used by jsdom if installed

### Version Pinning Strategy (SEC-068)

Dependencies use two pinning levels based on execution risk:
- **Exact-pin** (no caret/tilde): packages whose code is `exec`'d at runtime — `impit` (0.14.2), `patchright-core` (1.61.1). Supply-chain compromise of these = full process RCE.
- **Caret-pin** (`^`): packages whose code is imported as a library — `cheerio`, `dompurify`, `happy-dom`, `@mozilla/readability`, `turndown`, `playwright-extra`. These run in-memory with no system exec. Caret allows patch updates within semver range.

This is a deliberate tradeoff: exact-pinning what you exec minimizes attack surface; caret-pinning what you import allows security patches without manual intervention.

### Dependency Supply Chain

- **`npm ci` in CI and install script**: Both `.github/workflows/ci.yml` and `install.sh` use `npm ci` (not `npm install`) to install from the lockfile, preventing silent dependency resolution changes.
- **`npm audit` in CI**: Every push runs `npm audit --audit-level=moderate` to catch known vulnerabilities in all dependencies.
- **Installer integrity**: `install-verified.sh` uses git commit pinning — it verifies the remote HEAD matches a pinned commit hash before downloading, and fetches `install.sh` and `install.sh.sha256` from that exact commit via `raw.githubusercontent.com`. `install.sh.sha256` provides an additional SHA-256 checksum layer.
- **Single-maintainer dependency monitoring**: `impit` is maintained by a single developer. Monitored via `npm audit` and checked during dependency update cycles.
- **Manual update workflow**: To update a dependency, run `npm update <pkg>`, then update the pinned commit in `install-verified.sh`, and regenerate the installer checksum: `sha256sum install.sh > install.sh.sha256`. All updates are reviewed before merge.

### patchright-core Supply Chain Risk

patchright-core (v1.61.1) is a build-time AST fork of Playwright — 29 TypeScript patch modules compiled via `ts-morph`. It removes automation signatures, disables `--enable-automation`, injects anti-fingerprinting flags, and traverses closed shadow DOMs. It is **not** a runtime patcher; patches are baked into the published package.

**Risk profile:**

| Factor | Assessment |
|--------|------------|
| Maintainer | Single person (vinyzu / Kaliiiiiiiiii-Vinyzu) |
| Bus factor | 1 |
| Weekly downloads | ~770K |
| Known CVEs | 0 |
| Formal audit | None |
| Reproducible builds | Not documented |

The real risks are **bus factor** (maintainer vanishes → no updates), **patch staleness** (upstream Playwright changes → patches break), and **no independent audit** (supply chain compromise undetectable by CVE databases).

**Mitigations in place:**

1. **Exact pin** (`patchright-core` 1.61.1 in package.json) — prevents silent version drift
2. **Fork** (`github.com/light-0x01/patchright`, tag `v1.61.1-pagehaul`) — if upstream disappears or is compromised, rebuild from fork. See `FORK.md`.
3. **OpenSSF Scorecard** — automated weekly project hygiene scoring. Badges in README. See `.github/workflows/scorecard.yml`.
4. **Socket.dev** — behavioral analysis of npm packages. Catches novel attacks (event-stream style) that CVE databases miss. Auto-monitors once repo is public.
5. **SBOM generation** — CycloneDX format attached to every GitHub release for blast radius assessment. See `.github/workflows/sbom.yml`.
6. **`npm audit` in CI** — catches known vulnerabilities on every push

**Fallback plan (if patchright-core is abandoned or compromised):**

Vanilla `playwright-core` + manual anti-detection flags:

```js
const ANTI_DETECT_FLAGS = [
  '--disable-blink-features=AutomationControlled',
  '--disable-features=AutomationControlled',
];
```

This won't pass Cloudflare/DataDome/Akamai (those require the full patch suite), but keeps 70%+ of scraping targets functional. See `FORK.md` for the complete exit strategy.

### Data Handling
- No telemetry, no analytics, no data collection
- Cache is stored locally in `src/.cache/`
- No network calls beyond the URLs you explicitly provide
- No API keys, no account system, no auth tokens stored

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
3. **No WebView sandboxing** — the scraper is CLI-based, not a sandboxed app. For sandboxed web scraping, use the native Android app version.
4. **DNS rebinding TOCTOU (SEC-067)** — The SSRF validator resolves DNS at time T and verifies the resolved IP against the blocklist, but the HTTP/HTTPS connection happens at time T+δ. This is a classic time-of-check-time-of-use race condition. A DNS record with a short TTL could resolve to a safe public IP during validation, then rotate to an internal IP (e.g., `127.0.0.1`, `10.x.x.x`) before the connection is established.
   The 5-second DNS cache window in `ssrf.mjs` minimizes the TOCTOU gap, and `dnsCacheFlush()` forces a fresh resolution for re-checked URLs. However, the gap cannot be eliminated without either DNS-over-HTTPS with connection-time revalidation or pinning DNS resolution to the TCP connect call itself.
   This is a documented limitation, not a misconfiguration. A proper fix requires a DNS pipeline refactor that passes resolved addresses into the fetch layer — tracked but not prioritized for v1. Exploitability requires the attacker to control a DNS server that the scraper queries, and the window is narrow (5s), making this a low-severity risk in practice.

## Dependency Security

Run these checks before releases:
```bash
cd pagehaul/src
npm audit
npm outdated
grep -c 'version' node_modules/*/package.json | sort -t: -k2 -rn | head -5
```