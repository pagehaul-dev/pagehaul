# pagehaul

[![npm version](https://img.shields.io/npm/v/pagehaul.svg)](https://www.npmjs.com/package/pagehaul)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20.11.0-brightgreen.svg)](https://nodejs.org)
[![CI](https://github.com/light-0x01/pagehaul/actions/workflows/ci.yml/badge.svg)](https://github.com/light-0x01/pagehaul/actions/workflows/ci.yml)

> **Web scraper that runs on a $5 VPS or Android phone — no cloud API, no account, no data leaves your machine.**

7 runtime dependencies. ~10-50MB idle RAM. 4-tier auto-escalation from HTTP to browser, as needed. Built-in MCP server for AI agents.

---

## Quick Start

```bash
# Install
npm install -g pagehaul

# Scrape a page (auto-detect tier, Markdown output)
pagehaul scrape https://example.com

# Start HTTP server for AI agents
pagehaul serve
```

Or try without installing: `npx pagehaul scrape https://example.com`

---

## For AI Agents

**MCP (recommended)** — one line in your MCP config, your agent gets scrape/crawl/extract/map tools:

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

**HTTP server** — for custom integrations:

```bash
pagehaul serve &
curl "http://localhost:7717/scrape?url=https://example.com"
```

**Terminal call** — for scripts and automation:

```bash
pagehaul scrape https://example.com --tier=auto --format=markdown
```

| MCP Tool    | Description                                    | Key Parameters                                        |
| ----------- | ---------------------------------------------- | ----------------------------------------------------- |
| `scrape`    | Fetch a URL and return Markdown, HTML, or JSON | `url`, `tier`, `format`, `selector`                   |
| `crawl`     | BFS crawl from a seed URL (JSONL output)       | `url`, `depth`, `maxPages`, `delay`, `tier`, `format` |
| `extract`   | Extract structured data via CSS selectors      | `url`, `extract` (field=selector\|attr)               |
| `map`       | Discover URLs from sitemap.xml                 | `url`                                                 |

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

## Benchmarks

Measured on a 2-core VPS (2GB RAM), median of 3 runs with mock server:

| Tier            | RAM        | Latency     | Best For                              |
| --------------- | ---------- | ----------- | ------------------------------------- |
| ⚡ `ultralight` | ~30-50MB   | <300ms      | 70% of pages — static + many JS-heavy |
| 🟢 `light`      | ~10MB      | <200ms      | Simple static HTML                    |
| 🟡 `balanced`   | ~200-350MB | 8-15s       | JS-rendered pages, Cloudflare sites   |
| 🔴 `heavy`      | ~300-450MB | 15-45s      | Complex SPAs, auth pages              |

`auto` mode escalates ultralight → heavy, stops at first tier that passes the quality gate.

---

## Comparison

| Feature              | pagehaul              | Firecrawl             | Crawl4AI             | Crawlee               |
| -------------------- | --------------------- | --------------------- | -------------------- | --------------------- |
| **Runtime**          | Node.js               | Cloud / self-host     | Python               | Node.js               |
| **Min RAM**          | 2.7 GB (includes OS)  | Cloud / 4 GB self-host| ~500 MB              | ~1 GB                 |
| **Dependencies**     | 7 npm                 | 50+ npm (self-host)   | 10+ pip              | 14+ npm (`@crawlee/*`)|
| **MCP server**       | ✅ Built-in           | ✅ Cloud only         | ❌                   | ❌                    |
| **SSRF protection**  | ✅ Full (DNS + CIDR)  | ❌                    | ❌                   | ❌                    |
| **Tier selection**   | ✅ 4-tier auto        | ❌                    | ❌                   | ❌                    |
| **Anti-detection**   | ✅ patchright-core    | ✅ Cloud browser      | ✅ Playwright        | ✅ Playwright         |
| **Offline capable**  | ✅                    | ❌                    | ✅                   | ✅                    |
| **Runs on phone**    | ✅ Termux             | ❌                    | ❌                   | ❌                    |
| **License**          | MIT                   | AGPL-3.0 (core)       | Apache-2.0           | Apache-2.0            |
| **Price**            | Free forever          | Freemium (1K credits) | Free                 | Free                  |

**Key difference:** pagehaul is the only scraper with MCP server + SSRF protection + 4-tier auto-escalation that runs on a $5 VPS or Android phone — no cloud API required, no account needed, no data leaves your machine.

---

## CLI Reference

```bash
pagehaul scrape <url>               # Scrape (auto tier, markdown output)
pagehaul crawl <url>                # BFS crawl (JSONL output)
pagehaul extract <url> --extract='field=selector|attr'  # Structured extraction
pagehaul serve                      # HTTP server on :7717
pagehaul doctor                     # Environment diagnostics
pagehaul config                     # Show resolved configuration
pagehaul init                       # Create default config file
pagehaul completion <shell>         # Generate shell completions (bash/zsh/fish)
```

### Common Flags

| Flag | Description |
|------|-------------|
| `--tier=<tier>` | `ultralight`, `light`, `balanced`, `heavy`, `auto` (default: `auto`) |
| `--format=<fmt>` | `markdown` (default), `html`, `json` |
| `--browser=<br>` | `auto`, `chromium`, `chrome`, `firefox`, `edge` |
| `--proxy=<url>` | HTTP/SOCKS5 proxy |
| `--batch=<file>` | Process URLs from file |
| `--out=<file>` | Write output to file |
| `--timeout=<ms>` | Request timeout (default: 15000) |
| `--verbose` | Show tier escalation and timing |
| `--screenshot` | Save full-page PNG (browser tiers) |

Full options: `pagehaul --help` | See [CONFIGURATION.md](docs/CONFIGURATION.md) for config file options.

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

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for dev setup, PR checklist, and architecture overview.

---

## License

MIT — see [LICENSE](LICENSE) for full terms.

This tool fetches URLs you provide. Users are responsible for complying with website terms and applicable laws.

---

## Why pagehaul

| | pagehaul |
|---|---|
| **Minimum RAM** | 2.7 GB (includes OS) |
| **Dependencies** | 7 npm packages |
| **License** | MIT |
| **Agent integration** | MCP server + HTTP API |
| **Deploy targets** | Linux, macOS, Termux/Android |

- **7 runtime dependencies** — installs in seconds
- **~10-50MB idle** — HTTP tiers handle most pages, no browser needed
- **Runs anywhere** — $5 VPS, laptop, or Termux/Android
- **Clean Markdown output** — LLM-ready Markdown vs raw HTML
- **MIT license** — no copyleft restrictions
- **Private** — no API keys, no subscriptions, no data leaves your machine

---

<details>
<summary><strong>☁️ Pagehaul Cloud — Coming Soon</strong></summary>

**The power of pagehaul, zero setup.**

Proxy rotation, JavaScript rendering, and structured data extraction — all via a simple API. No browser install, no proxy config, no maintenance.

> The CLI will always be free and open source (MIT). The cloud API is an optional hosted service.

[Join the Waitlist →](https://pagehaul.dev/cloud)

</details>

<details>
<summary><strong>Sponsors</strong></summary>

Sponsor pagehaul to keep it free, MIT, and maintained. [Sponsor on GitHub →](https://github.com/sponsors/light-0x01)

</details>

## Links

- **GitHub Issues**: [Report bugs](https://github.com/light-0x01/pagehaul/issues)
- **Discussions**: [Ask questions](https://github.com/light-0x01/pagehaul/discussions)
- [Contributing](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
