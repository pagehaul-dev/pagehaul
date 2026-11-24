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

HTTP tiers use ~70-120MB RAM and require no browser. Browser tiers auto-detect Chromium or Firefox and add ~150-450MB per instance. Zero cloud dependency. See [CROSS-DEVICE.md](CROSS-DEVICE.md) for device-specific notes.

## Docker

Two hardened variants available:

```bash
# Lite (~60MB distroless) — HTTP-only tiers, no Chromium, multi-arch
docker compose up pagehaul-lite

# Full (~450MB) — all 4 tiers with Chromium, multi-arch
docker compose up pagehaul-full
```

**Hardening (both images):**
- Digest-pinned base images for reproducible builds (Renovate-annotated)
- Read-only root filesystem with bounded tmpfs (`/home/pagehaul/.pagehaul/sessions:128M`, `/tmp/pagehaul:256M`)
- Non-root user (`nonroot` for lite, `pagehaul` for full)
- `--no-sandbox` mandatory for Chromium in containers
- Multi-arch builds (linux/amd64, linux/arm64) — catches arm64 bugs on $5 VPS

Both images include a `HEALTHCHECK`. The compose file sets a 2G memory limit and `restart: unless-stopped`. See `Dockerfile.lite` and `Dockerfile.full` for build details.

## Release Pipeline Security

The GitHub Actions release workflow (`release.yml`) runs `npm audit --audit-level=moderate` before publishing to npm. Packages with moderate or higher vulnerabilities are blocked from release. Additionally, `npm audit signatures` verifies package integrity.
