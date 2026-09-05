# Deploy Anywhere — pagehaul

pagehaul runs on anything with Node.js — a $5 VPS, your laptop, or an Android phone.

## Linux VPS

```bash
npm install -g pagehaul
pagehaul serve
```

Fits on a 2.7GB RAM VPS ($5/mo on most providers). The MCP server + HTTP API let AI agents fetch any page.

## Android / Termux

```bash
# Install F-Droid Termux (canonical distribution)
# Then run:
pkg update -y && pkg install -y nodejs
npm install -g pagehaul

# Start scraping
pagehaul scrape https://example.com
```

HTTP tiers use ~70-120MB RAM, auto-detects your installed browser, memory-capped at 512MB. Zero cloud dependency — works offline on cached content. See [CROSS-DEVICE.md](CROSS-DEVICE.md) for device-specific notes.

## Docker

Two variants available:

```bash
# Lite (~80MB) — HTTP-only tiers, no Chromium
docker compose up pagehaul-lite

# Full (~450MB) — all 4 tiers with Chromium
docker compose up pagehaul-full
```

Both images use multi-arch (linux/amd64+arm64), run as non-root `pagehaul` user, and include a `HEALTHCHECK`. The compose file sets a 2G memory limit and `restart: unless-stopped`. See `Dockerfile.lite` and `Dockerfile.full` for build details.

## Release Pipeline Security

The GitHub Actions release workflow (`release.yml`) runs `npm audit --audit-level=moderate` before publishing to npm. Packages with moderate or higher vulnerabilities are blocked from release. Additionally, `npm audit signatures` verifies package integrity.
