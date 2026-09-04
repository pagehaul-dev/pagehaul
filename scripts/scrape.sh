#!/bin/bash
set -euo pipefail
# Scrape wrapper — sources env vars, then runs the scraper
SCRAPE_DIR="$HOME/scrape"

# Verify Node.js version meets minimum requirement (>=22.12.0)
if command -v node &> /dev/null; then
  NODE_MAJOR=$(node --version | sed 's/^v//' | cut -d. -f1)
  NODE_MINOR=$(node --version | sed 's/^v//' | cut -d. -f2)
  if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
    echo "ERROR: Node.js $(node --version) detected. pagehaul requires Node.js >=22.12.0" >&2
    echo "Upgrade: https://nodejs.org/" >&2
    exit 1
  fi
fi

# Source .env
if [ -f "$SCRAPE_DIR/.env" ]; then
  set -a
  source "$SCRAPE_DIR/.env"
  set +a
fi

cd "$SCRAPE_DIR" || { echo "Error: $SCRAPE_DIR not found" >&2; exit 1; }
exec node scrape.mjs "$@"