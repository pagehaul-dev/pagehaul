# Configuration — pagehaul

pagehaul loads `scrape.config.json` from your current directory, or `~/.scrape/config.json` as a global default. CLI flags always override config file values.

```bash
# Copy the example to your project
cp scrape.config.json.example scrape.config.json

# Or set up a global default
mkdir -p ~/.scrape && cp scrape.config.json.example ~/.scrape/config.json
```

| Key           | Default      | Description                                                      |
| ------------- | ------------ | ---------------------------------------------------------------- |
| `tier`        | `"auto"`     | Default tier: `ultralight`, `light`, `balanced`, `heavy`, `auto` |
| `format`      | `"markdown"` | Output format: `markdown`, `html`, `json`, `jsonl` (crawl), `citation` |
| `timeout`     | `null`       | Request timeout in ms (null = 15000 default)                     |
| `waitUntil`   | `null`       | Browser wait strategy: `load`, `domcontentloaded`, `networkidle` |
| `proxy`       | `null`       | Proxy URL: `http://host:port` / `https://host:port` on every tier; `socks5://host:port` only on `ultralight` and the browser tiers (light tier fails closed with `INVALID_PROXY_URL`) |
| `concurrency` | `1`          | Max parallel scrapes in batch mode (capped at 4)                 |
| `tierCap`     | `null`       | Maximum tier for auto mode (e.g., `"balanced"` skips heavy)      |
| `noCache`     | `false`      | Disable in-memory cache                                               |
| `noRateLimit` | `false`      | Disable rate limiting between scrapes                            |
| `verbose`     | `false`      | Verbose output                                                   |
| `quiet`       | `false`      | Suppress non-error output                                        |
| `headers`     | `[]`         | Default headers for all requests                                 |
| `browser`     | `"auto"`     | Browser choice: `auto`, `chromium`, `chrome`, `firefox`, `edge`  |

## Example Configuration

```json
{
  "tier": "auto",
  "format": "markdown",
  "timeout": null,
  "waitUntil": null,
  "proxy": null,
  "concurrency": 1,
  "tierCap": null,
  "noCache": false,
  "noRateLimit": false,
  "verbose": false,
  "quiet": false,
  "headers": [],
  "browser": "auto"
}
```

See [`scrape.config.json.example`](../src/scrape.config.json.example) for all available options.

CLI flags always take precedence:

```bash
pagehaul scrape https://example.com --tier=light --format=json  # overrides config
```

## Environment Variables

All environment variables recognized by pagehaul:

| Variable | Default | Description |
|----------|---------|-------------|
| `PAGEHAUL_PORT` | `7717` | HTTP server listen port |
| `PAGEHAUL_HOST` | `127.0.0.1` | HTTP server bind address |
| `PAGEHAUL_API_KEY` | — | Required for non-loopback binds. Bearer token for auth |
| `PAGEHAUL_BROWSER` | `auto` | Force browser engine: `auto`, `chromium`, `chrome`, `firefox`, `edge` |
| `PAGEHAUL_SESSION_TTL_HOURS` | `24` | Session directory TTL before sweep |
| `PAGEHAUL_SESSION_MAX` | `10` | Max session directories before LRU eviction |
| `PAGEHAUL_SESSION_SWEEP_ENABLE` | `0` | Set to `1` to enable automatic session sweep on server start |
| `PAGEHAUL_SESSION_SWEEP_DISABLE` | — | Set to disable session sweep entirely |
| `PAGEHAUL_SESSION_SWEEP_ALLOW_ROOT` | — | Allow session sweep in root-owned directories |
| `PAGEHAUL_COOKIE_JAR_ENABLE` | `1` | Set to `0` to disable the light-tier cookie jar (recommended for multi-user servers) |
| `PAGEHAUL_SSRF_BYPASS` | — | For development/testing only. Disables SSRF validation. Never use in production. |
| `PAGEHAUL_BLOCKLIST_FILE` | — | Path to a hosts file of ad/tracker domains to block. Ad blocking is **off unless this is set** — pagehaul ships no domain list. |
| `PAGEHAUL_AD_BLOCK_DISABLE` | — | Set to `1` to force ad blocking off, overriding `PAGEHAUL_BLOCKLIST_FILE`. |
| `PAGEHAUL_CACHE_DISABLE` | — | Set to `1` to disable the in-memory cache. Useful for multi-user servers where cached content from one user could leak to another. |
| `PAGEHAUL_DNS_OVER_HTTPS` | — | Set to `1` to enable DNS-over-HTTPS resolution via Cloudflare (1.1.1.1). All resolved addresses pass through SSRF validation. |
| `CHROMIUM_PATH` | auto | Override auto-detected Chromium/Chrome binary path |
| `PUPPETEER_EXECUTABLE_PATH` | — | Alternative Chromium path (Puppeteer compat) |
| `SCRAPER_MAX_TOKENS` | — | Truncate output at ~N tokens (~4 chars/token) |
| `NO_COLOR` | — | Disable ANSI color in CLI output |
| `PROFILE` | `full` | Install profile: `lite` (HTTP-only) or `full` (with browser) |
| `PLAYWRIGHT_BROWSERS_PATH` | — | Playwright browser install location |
| `NODE_OPTIONS` | — | Node.js runtime flags (read by Node, not by pagehaul; e.g., `NODE_OPTIONS=--max-old-space-size=512` exported in your shell) |
| `HTTP_PROXY` | — | HTTP proxy URL (lowercase `http_proxy` also accepted). Precedence: CLI `--proxy` flag > `scrape.config.json` proxy > env var |
| `HTTPS_PROXY` | — | HTTPS proxy URL (lowercase `https_proxy` also accepted) |
| `ALL_PROXY` | — | Proxy for all protocols (lowercase `all_proxy` also accepted) |
| `NO_PROXY` | — | Comma-separated hosts to bypass proxy (lowercase `no_proxy` also accepted) |
| `PAGEHAUL_RATE_MAX` | `30` | HTTP server rate limit — requests per 60s per client IP (range 1–10000; invalid/absent falls back to `30` so a typo never disables limiting) |
| `PAGEHAUL_DISABLE_DOMAIN_RATE` | — | Set to `1` to disable the HTTP server's per-domain rate limiting |
| `PAGEHAUL_WARM_POOL_TTL_MS` | `30000` | Warm browser pool TTL in ms (clamped 0–600000; `0` disables pooling and kills Chromium on return) |
| `PAGEHAUL_WATCH_HASH_DIR` | `~/.pagehaul/watch/` | Directory holding `watch` hash files |
| `PAGEHAUL_TENANT_ID` | `cli` · `mcp` · `default` | Tenant id attached to metrics/logs and domain-intel storage — default varies by entry point (CLI, MCP, server) |
| `PAGEHAUL_DOMAIN_INTEL_PERSIST` | — | Set to `1` (server mode) to persist learned per-domain strategies to `~/.pagehaul/domain-intel.json` across restarts |
| `PAGEHAUL_EXTRACT_VALUE_MAX` | `1048576` | Byte cap per extracted field value (clamped 1KB–10MB; values are truncated past it) |
| `PAGEHAUL_2CAPTCHA_KEY` | — | Will not be wired — API key for a 2captcha-compatible CAPTCHA token service. No on-disk solver ships; the flag is accepted but has no effect. No CAPTCHA-solving capability ships or is planned |
| `PAGEHAUL_2CAPTCHA_URL` | `https://2captcha.com` | Will not be wired — base URL of the CAPTCHA token service (see `PAGEHAUL_2CAPTCHA_KEY`). No CAPTCHA-solving capability ships or is planned |
| `PAGEHAUL_CAPTCHA_KEY` / `PAGEHAUL_CAPTCHA_URL` | — | Will not be wired — no source file reads these names; the `PAGEHAUL_2CAPTCHA_*` pair above is the only CAPTCHA config (also will not be wired). No CAPTCHA-solving capability ships or is planned |
| `PAGEHAUL_LOG_FORMAT` | `text` | HTTP server log format; `jsonl` emits OTLP-style JSON lines |
| `PAGEHAUL_OLLAMA_MODEL` | `llama3.1:8b` | Model for the benchmark-side semantic-fidelity judge — dev/benchmark only, not used by scraping |

## Config File Permissions

`pagehaul init` creates `scrape.config.json` in the current working directory with `0o600` permissions (owner-only read/write). `~/.scrape/config.json` is not auto-created — copy it manually (`cp`), in which case your umask applies. On shared systems, adjust umask if other users need access.
