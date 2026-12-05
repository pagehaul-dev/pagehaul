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

HTTP tiers use ~92-94MB RAM and require no browser. Browser tiers auto-detect Chromium or Firefox and add ~587-598MB per instance. Zero cloud dependency. See [CROSS-DEVICE.md](CROSS-DEVICE.md) for device-specific notes.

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

## systemd (Linux VPS)

Run pagehaul as a system service with multi-user isolation:

```ini
[Unit]
Description=pagehaul HTTP scrape API
After=network.target

[Service]
Type=simple
ExecStart=/usr/bin/pagehaul serve --host 127.0.0.1 --port 7717
User=pagehaul
StateDirectory=pagehaul
Environment=PAGEHAUL_COOKIE_JAR_ENABLE=0
Environment=PAGEHAUL_CACHE_DISABLE=1
Environment=PAGEHAUL_PORT=7717
Environment=PAGEHAUL_HOST=127.0.0.1
Restart=on-failure
RestartSec=5
# Multi-user isolation: per-user cookie jar and cache are disabled so
# concurrent clients cannot share cookies or cached responses.
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/pagehaul /var/log/pagehaul

[Install]
WantedBy=multi-user.target
```

Install at `/etc/systemd/system/pagehaul.service`, then:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now pagehaul
```

Multi-user isolation is enforced by `PAGEHAUL_COOKIE_JAR_ENABLE=0` (disables the light-tier cookie jar entirely) and `PAGEHAUL_CACHE_DISABLE=1` (disables the disk cache). Without these, concurrent clients sharing the same server process could leak cookies or cached responses across requests.

The server binds to `127.0.0.1` by default — never expose it on `0.0.0.0` without `--host` and `PAGEHAUL_API_KEY` set.
