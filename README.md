# pagehaul

<!-- LOGO: user will provide SVG (light + dark variants) -->

> **Web scraper that runs on a $5 VPS or Android phone — no cloud API, no account, no data leaves your machine.**

<!-- TAGLINE: user will choose from professional options -->

<p align="center">
  <a href="https://www.npmjs.com/package/pagehaul"><img src="https://img.shields.io/npm/v/pagehaul.svg" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/pagehaul"><img src="https://img.shields.io/npm/dm/pagehaul.svg" alt="npm downloads"></a>
  <a href="https://packagephobia.com/result?p=pagehaul"><img src="https://packagephobia.com/badge?p=pagehaul" alt="install size"></a>
  <a href="https://github.com/light-0x01/pagehaul/stargazers"><img src="https://img.shields.io/github/stars/light-0x01/pagehaul?style=social" alt="GitHub stars"></a>
</p>
<p align="center">
  <a href="https://github.com/light-0x01/pagehaul/actions/workflows/ci.yml"><img src="https://github.com/light-0x01/pagehaul/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://codecov.io/gh/light-0x01/pagehaul"><img src="https://codecov.io/gh/light-0x01/pagehaul/branch/main/graph/badge.svg" alt="code coverage"></a>
  <a href="https://securityscorecards.dev"><img src="https://api.scorecard.dev/projects/github.com/light-0x01/pagehaul/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D20.11.0-brightgreen.svg" alt="Node.js"></a>
</p>
<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License: MIT"></a>
</p>

---

## Install

```bash
# zero-install — no global install needed
npx pagehaul scrape https://example.com

# or install globally
npm install -g pagehaul
```

## Quick Start

```bash
# scrape any page — auto-detects the lightest tier that works
pagehaul scrape https://example.com

# structured extraction
pagehaul extract https://example.com --extract='title=h1|text, links=a|href'

# crawl with depth limit
pagehaul crawl https://example.com --crawl-depth=2 --crawl-max-pages=10
```

---

## Features

| | |
|---|---|
| **4-tier auto-escalation** | Picks the lightest fetch method that works — HTTP → enhanced HTTP → headless browser → full browser. No manual tier selection. |
| **7 dependencies, ~50MB RAM** | Runs on a $5 VPS, a laptop, or Android/Termux with 2.7GB total RAM. |
| **Built-in MCP server** | JSON-RPC 2.0 over stdio — one config line and your AI agent gets scrape/crawl/extract/map tools. No bridge, no plugin. |
| **Proxy rotation** | File-based proxy lists with round-robin. HTTP and SOCKS5. Zero config. |

---

## How Auto-Tier Works

```
ultralight ──→ light ──→ balanced ──→ heavy
   HTTP          HTTP      headless     full browser
 ~30-50MB      ~10MB     ~200-350MB   ~300-450MB
   <300ms       <200ms     8-15s        15-45s
```

`auto` mode starts at ultralight and escalates only when the quality gate fails. Most pages (~70%) resolve at the HTTP tier — no browser needed.

| Tier | RAM | Latency | Best For |
|------|-----|---------|----------|
| `ultralight` | ~30-50MB | <300ms | 70% of pages — static + many JS-heavy |
| `light` | ~10MB | <200ms | Simple static HTML |
| `balanced` | ~200-350MB | 8-15s | JS-rendered pages, Cloudflare sites |
| `heavy` | ~300-450MB | 15-45s | Complex SPAs, auth pages |

---

## For AI Agents

**MCP (recommended)** — one line in your MCP config:

```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "node",
      "args": ["/path/to/pagehaul/src/lib/mcp.mjs"]
    }
  }
}
```

| MCP Tool | Description | Key Parameters |
|----------|-------------|----------------|
| `scrape` | Fetch a URL, return Markdown/HTML/JSON | `url`, `tier`, `format`, `selector` |
| `crawl` | BFS crawl from a seed URL (JSONL output) | `url`, `depth`, `maxPages`, `delay`, `tier`, `format` |
| `extract` | Extract structured data via CSS selectors | `url`, `extract` (field=selector\|attr) |
| `map` | Discover URLs from sitemap.xml | `url` |

**HTTP server** — for custom integrations:

```bash
pagehaul serve &
curl "http://localhost:7717/scrape?url=https://example.com"
```

---

## Comparison

| Feature | pagehaul | Firecrawl | Crawl4AI | Crawlee |
|---------|----------|-----------|----------|---------|
| **Runtime** | Node.js | Cloud / self-host | Python | Node.js |
| **Min RAM** | 2.7 GB (includes OS) | Cloud / 4 GB self-host | ~500 MB | ~1 GB |
| **Dependencies** | 7 npm | 50+ npm (self-host) | 10+ pip | 14+ npm |
| **MCP server** | Built-in | Cloud only | — | — |
| **SSRF protection** | Full (DNS + CIDR) | — | — | — |
| **Tier selection** | 4-tier auto | — | — | — |
| **Anti-detection** | patchright-core | Cloud browser | Playwright | Playwright |
| **Offline capable** | Yes | No | Yes | Yes |
| **Runs on phone** | Termux | No | No | No |
| **License** | MIT | AGPL-3.0 (core) | Apache-2.0 | Apache-2.0 |
| **Price** | Free forever | Freemium (1K credits) | Free | Free |

**Key difference:** pagehaul is the only scraper with MCP server + SSRF protection + 4-tier auto-escalation that runs on a $5 VPS or Android phone — no cloud API required, no account needed, no data leaves your machine.

---

## Security

pagehaul is designed for untrusted URLs. Every request passes through SSRF protection before any network call:

- **DNS + IP classification** — blocks private IPs, link-local, cloud metadata endpoints (169.254.169.254)
- **Per-hop redirect validation** — re-validates every redirect hop (no open redirect chains)
- **Timing-safe auth** — Bearer token comparison uses `crypto.timingSafeEqual`
- **Input validation** — all URLs, paths, and extract specs validated at system boundaries
- **URL redaction** — credentials and tokens stripped from all logs and error messages
- **No eval** — zero dynamic code execution anywhere in the codebase

See [SECURITY.md](SECURITY.md) for the full threat model.

---

## CLI Reference

```bash
pagehaul scrape <url>                              # Scrape (auto tier, markdown)
pagehaul crawl <url>                               # BFS crawl (JSONL output)
pagehaul extract <url> --extract='field=selector|attr'  # Structured extraction
pagehaul serve                                     # HTTP server on :7717
pagehaul doctor                                    # Environment diagnostics
pagehaul config                                    # Show resolved configuration
pagehaul init                                      # Create default config file
pagehaul completion <shell>                        # Shell completions (bash/zsh/fish)
```

### Common Flags

| Flag | Description |
|------|-------------|
| `--tier=<tier>` | `ultralight`, `light`, `balanced`, `heavy`, `auto` (default: `auto`) |
| `--format=<fmt>` | `markdown` (default), `html`, `json` |
| `--browser=<br>` | `auto`, `chromium`, `chrome`, `firefox`, `edge` |
| `--proxy=<url>` | HTTP/SOCKS5 proxy |
| `--proxy-list=<file>` | Rotate proxies from file (one per line) |
| `--batch=<file>` | Process URLs from file |
| `--out=<file>` | Write output to file |
| `--timeout=<ms>` | Request timeout (default: 15000) |
| `--verbose` | Show tier escalation and timing |
| `--screenshot` | Save full-page PNG (browser tiers) |

Full options: `pagehaul --help` | See [CONFIGURATION.md](docs/CONFIGURATION.md) for config file options.

---

<details>
<summary><strong>Benchmarks</strong></summary>

Measured on a 2-core VPS (2GB RAM), median of 3 runs with mock server:

| Tier | RAM | Latency | Best For |
|------|-----|---------|----------|
| `ultralight` | ~30-50MB | <300ms | 70% of pages |
| `light` | ~10MB | <200ms | Simple static HTML |
| `balanced` | ~200-350MB | 8-15s | JS-rendered pages |
| `heavy` | ~300-450MB | 15-45s | Complex SPAs |

Browser tier RAM includes Node.js only — Chromium subprocess adds ~200-350MB.

`auto` mode escalates ultralight → heavy, stops at first tier that passes the quality gate.

</details>

---

## Documentation

| Doc | Description |
|-----|-------------|
| [QUICKSTART.md](QUICKSTART.md) | First scrape in 30 seconds |
| [docs/API.md](docs/API.md) | Programmatic API reference (16 exports) |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | Config file options and precedence |
| [docs/PROXY.md](docs/PROXY.md) | Proxy setup and rotation |
| [docs/BROWSERS.md](docs/BROWSERS.md) | Browser detection and selection |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Deploy on VPS, laptop, or Android |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Error codes and common issues |
| [SECURITY.md](SECURITY.md) | Threat model and mitigations |
| [TESTING.md](TESTING.md) | Test matrix and procedures |

---

## Docker

```bash
# HTTP-only (~80MB image) — ultralight + light tiers
docker run --rm -p 7718:7717 pagehaul/scrape:lite

# Full (~450MB image) — all 4 tiers with Chromium
docker run --rm -p 7717:7717 pagehaul/scrape:full
```

Or use docker compose: `docker compose up pagehaul-lite`

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for dev setup, PR checklist, and architecture overview.

## License

MIT — see [LICENSE](LICENSE) for full terms.

This tool fetches URLs you provide. Users are responsible for complying with website terms and applicable laws.

---

<details>
<summary><strong>Cloud — Coming Soon</strong></summary>

**The power of pagehaul, zero setup.**

Proxy rotation, JavaScript rendering, and structured data extraction — all via a simple API. No browser install, no proxy config, no maintenance.

> The CLI will always be free and open source (MIT). The cloud API is an optional hosted service.

[Join the Waitlist →](https://pagehaul.dev/cloud)

</details>

<details>
<summary><strong>Sponsors</strong></summary>

Sponsor pagehaul to keep it free, MIT, and maintained. [Sponsor on GitHub →](https://github.com/sponsors/light-0x01)

</details>
