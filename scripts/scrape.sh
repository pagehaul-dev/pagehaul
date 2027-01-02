#!/bin/bash
set -euo pipefail
# Scrape wrapper — reads env vars, then runs the scraper
SCRAPE_DIR="$HOME/scrape"

# Verify Node.js version meets minimum requirement (>=24.0.0)
if command -v node &> /dev/null; then
  NODE_MAJOR=$(node --version | sed 's/^v//' | cut -d. -f1)
  if [ "$NODE_MAJOR" -lt 24 ]; then
    echo "ERROR: Node.js $(node --version) detected. pagehaul requires Node.js >=24.0.0" >&2
    echo "Upgrade: https://nodejs.org/" >&2
    exit 1
  fi
fi

# Load .env with a literal parser: values are taken verbatim — no expansion,
# no command substitution — so a value containing $(), backticks, or ; is data,
# not code. Malformed lines are skipped with a warning rather than aborting.
if [ -f "$SCRAPE_DIR/.env" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}" # strip CRLF
    if [[ "$line" =~ ^[[:space:]]*(#|$) ]]; then continue; fi # blank/comment
    line="${line#export }" # strip optional leading export
    key="${line%%=*}" # split on the first '='
    val="${line#*=}"
    if [[ "$key" == "$line" ]]; then
      echo "WARNING: skipping malformed .env line (no '='): $line" >&2
      continue
    fi
    if ! [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      echo "WARNING: skipping .env line with invalid key: $key" >&2
      continue
    fi
    # strip matching outer quotes literally (no expansion)
    if [[ "$val" == \"*\" && "$val" == *\" ]]; then
      val="${val:1:${#val}-2}"
    elif [[ "$val" == \'*\' && "$val" == *\' ]]; then
      val="${val:1:${#val}-2}"
    elif [[ "$val" =~ [[:space:]]# ]]; then
      # unquoted inline comment only after whitespace; '#' inside a value stays
      val="${val%%[[:space:]]#*}"
    fi
    export "${key}=${val}"
  done < "$SCRAPE_DIR/.env"
fi

cd "$SCRAPE_DIR" || { echo "Error: $SCRAPE_DIR not found" >&2; exit 1; }
exec node scrape.mjs "$@"