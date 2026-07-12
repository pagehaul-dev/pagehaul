#!/bin/bash
# Re-patch playwright-core after npm updates
set -e
FILE="$HOME/scrape/node_modules/playwright-core/lib/coreBundle.js"
if [ ! -f "$FILE" ]; then
  echo "ERROR: coreBundle.js not found at $FILE"
  exit 1
fi
sed -i.bak 's/if (process.platform === "linux")/if (process.platform === "linux" || process.platform === "android")/g' "$FILE" && rm -f "$FILE.bak"
COUNT=$(grep -c 'process.platform === "linux" || process.platform === "android"' "$FILE")
echo "Patched $COUNT occurrences"