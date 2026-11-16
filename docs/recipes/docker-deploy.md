# Deploy pagehaul on a VPS with Docker

> Run pagehaul as a self-hosted HTTP service in a container on a $5 VPS.

## Prerequisites

- Docker or Podman installed
- A VPS with 2.7GB+ RAM for the full image — the lite image is HTTP-only and stays under ~110MB

## Lite (HTTP-only, ~80MB image, no browser)

```bash
# Pull or build
docker build -f Dockerfile.lite -t pagehaul:lite .

# Run — PAGEHAUL_HOST is what makes the published port reachable; without it the
# server binds the container's loopback and -p is inert. Exposing it also exposes
# the container beyond this machine, so set PAGEHAUL_API_KEY when you do.
docker run --rm -p 7717:7717 -e PAGEHAUL_HOST=0.0.0.0 pagehaul:lite
```

## Full (all 4 tiers with Chromium, ~450MB image)

```bash
# Build with Chromium support
docker build -f Dockerfile.full -t pagehaul:full .

# Run
docker run --rm -p 7717:7717 -e PAGEHAUL_HOST=0.0.0.0 pagehaul:full
```

## Verify it's running

```bash
curl http://localhost:7717/health
# {"ok":true}

curl "http://localhost:7717/scrape?url=https://example.com"
# JSON envelope — the markdown is in .content
```

**Expected output from `/health`:**

```json
{"ok": true}
```

## Variations

```bash
# CLI usage inside container
docker run --rm pagehaul:lite src/scrape.mjs scrape https://example.com --format=markdown

# Bind to all interfaces (use reverse proxy for TLS)
docker run --rm -p 7717:7717 pagehaul:lite src/serve.mjs --host=0.0.0.0

# Set API key for non-loopback binding
docker run --rm -p 7717:7717 -e PAGEHAUL_HOST=0.0.0.0 -e PAGEHAUL_API_KEY=your-secret pagehaul:lite

# Production with session sweep
docker run --rm -p 7717:7717 -e PAGEHAUL_HOST=0.0.0.0 -e PAGEHAUL_SESSION_SWEEP_ENABLE=1 pagehaul:full
```

## Production note

Bind to `0.0.0.0` only behind a reverse proxy (nginx/caddy) that provides TLS. pagehaul warns when binding to non-loopback addresses.

## Learn more

- [docs/DEPLOY.md](../DEPLOY.md) — full deployment guide
- [docs/ADVANCED-USAGE.md](../ADVANCED-USAGE.md) — advanced options
