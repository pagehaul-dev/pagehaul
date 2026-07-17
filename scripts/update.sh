#!/bin/bash
# Full maintenance: update + re-patch + verify
set -e
SCRAPE_DIR="$HOME/scrape"
cd "$SCRAPE_DIR"

echo "[1/5] Updating playwright-core..."
npm update playwright-core 2>&1 | tail -3

echo "[2/5] Running security audit..."
npm audit --audit-level=moderate 2>&1 || echo "  WARNING: audit found issues — review before proceeding"

echo "[3/5] Re-patching for Android platform..."
bash "$SCRAPE_DIR/patch-playwright.sh"

echo "[4/5] Verifying Chromium..."
CHROMIUM_PATH='/data/data/com.termux/files/usr/bin/chromium-browser'
if [ -x "$CHROMIUM_PATH" ]; then
  VERSION=$("$CHROMIUM_PATH" --version 2>/dev/null)
  echo "  Chromium: $VERSION"
else
  echo "  WARNING: Chromium not found at $CHROMIUM_PATH"
fi

echo "[5/5] Cleaning cache..."
rm -rf "$SCRAPE_DIR/src/.cache"

echo ""
echo "Done. Test with: node ~/scrape/scrape.mjs https://news.ycombinator.com"