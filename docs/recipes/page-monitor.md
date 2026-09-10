# Monitor a Page for Changes

> Detect changes on a page by comparing the current scrape output with a saved baseline.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- `curl` or a shell script
- A cron job or loop

## Step 1: One-shot change check

```bash
# Save baseline
pagehaul scrape https://example.com/pricing --format=markdown --out=baseline.md

# Later: scrape again and diff
pagehaul scrape https://example.com/pricing --format=markdown --out=current.md
diff baseline.md current.md
```

## Step 2: Automated monitor script

```bash
#!/bin/bash
# monitor.sh — check for page changes every hour
URL="https://example.com/pricing"
STATE="/tmp/pagehaul-monitor-state.md"

pagehaul scrape "$URL" --format=markdown --out=/tmp/current.md

if [ -f "$STATE" ]; then
  if ! diff -q "$STATE" /tmp/current.md > /dev/null 2>&1; then
    echo "[$(date)] CHANGED: $URL"
    # Add your notification here (email, Slack webhook, etc.)
    diff "$STATE" /tmp/current.md
  fi
else
  echo "[$(date)] First run — baseline saved"
fi

cp /tmp/current.md "$STATE"
```

Run via cron: `0 * * * * /path/to/monitor.sh >> /var/log/pagehaul-monitor.log 2>&1`

**Expected output when change detected:**

```text
[Mon Aug 17 14:00:01 UTC 2026] CHANGED: https://example.com/pricing
1c1
< # Pricing — $9/mo
---
> # Pricing — $12/mo
```

## Variations

```bash
# Use JSON for structured change detection
pagehaul scrape https://example.com/pricing --format=json --out=baseline.json
# Then compare specific fields with jq

# Monitor with HTTP server (run pagehaul serve in background, poll via curl)
pagehaul serve &
curl "http://localhost:7717/scrape?url=https://example.com/pricing&format=markdown" > current.md

# Use MCP tool from an agent — the agent can monitor and alert
# Ask Claude: "Scrape this page every hour and tell me if the pricing changes"
```

## Learn more

- [docs/CONFIGURATION.md](../CONFIGURATION.md) — format options
