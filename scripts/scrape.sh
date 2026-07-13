#!/bin/bash
set -euo pipefail
# Scrape wrapper — sources env vars, then runs the scraper
SCRAPE_DIR="$HOME/scrape"

# Source .env
if [ -f "$SCRAPE_DIR/.env" ]; then
  set -a
  source "$SCRAPE_DIR/.env"
  set +a
fi

cd "$SCRAPE_DIR" || { echo "Error: $SCRAPE_DIR not found" >&2; exit 1; }
exec node scrape.mjs "$@"