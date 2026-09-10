# Deploy pagehaul on a VPS with Docker

> Run pagehaul as a self-hosted HTTP service in a container on a $5 VPS.

## Prerequisites

- Docker or Podman installed
- A VPS with 2.7GB+ RAM

## Lite (HTTP-only, ~80MB image, no browser)

```bash
# Pull or build
docker build -f Dockerfile.lite -t pagehaul:lite .

# Run — binds to localhost only (secure default)
docker run --rm -p 7717:7717 pagehaul:lite
```

## Full (all 4 tiers with Chromium, ~450MB image)

```bash
# Build with Chromium support
docker build -f Dockerfile.full -t pagehaul:full .

# Run
docker run --rm -p 7717:7717 pagehaul:full
```

## Verify it's running

```bash
curl http://localhost:7717/health
# {"ok":true}

curl "http://localhost:7717/scrape?url=https://example.com"
# Clean Markdown output
```

**Expected output from `/health`:**

```json
{"ok": true}
```

## Variations

```bash
# CLI usage inside container
docker run --rm pagehaul:lite node src/scrape.mjs scrape https://example.com --format=markdown

# Bind to all interfaces (use reverse proxy for TLS)
docker run --rm -p 7717:7717 pagehaul:lite node src/serve.mjs --host=0.0.0.0

# Set API key for non-loopback binding
docker run --rm -p 7717:7717 -e PAGEHAUL_API_KEY=your-secret pagehaul:lite

# Production with session sweep
docker run --rm -p 7717:7717 -e PAGEHAUL_SESSION_SWEEP_ENABLE=1 pagehaul:full
```

## Production note

Bind to `0.0.0.0` only behind a reverse proxy (nginx/caddy) that provides TLS. pagehaul warns when binding to non-loopback addresses.

## Learn more

- [docs/DEPLOY.md](../DEPLOY.md) — full deployment guide
- [docs/ADVANCED-USAGE.md](../ADVANCED-USAGE.md) — advanced options
