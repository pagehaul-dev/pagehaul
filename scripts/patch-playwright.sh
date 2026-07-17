#!/bin/bash
# Re-patch playwright-core after npm updates
set -e
FILE="$HOME/scrape/node_modules/playwright-core/lib/coreBundle.js"
if [ ! -f "$FILE" ]; then
  echo "ERROR: coreBundle.js not found at $FILE"
  exit 1
fi

# SEC-057: verify expected hash before patching — prevents silent corruption
EXPECTED_HASH="7c30e35c0841699be635119f1492be1f24272b30c780f43f7b7744b4747174f3"
ACTUAL_HASH=$(sha256sum "$FILE" | cut -d' ' -f1)
if [ "$ACTUAL_HASH" != "$EXPECTED_HASH" ]; then
  echo "WARNING: coreBundle.js hash mismatch (expected: ${EXPECTED_HASH:0:16}... actual: ${ACTUAL_HASH:0:16}...)"
  echo "  This may indicate the file was modified or playwright-core was updated."
  echo "  Skipping patch to avoid corruption. Re-run after verifying the file."
  echo "  To update: EXPECTED_HASH=\$(sha256sum \"$FILE\" | cut -d' ' -f1) and re-run."
  exit 1
fi

sed -i.bak 's/if (process.platform === "linux")/if (process.platform === "linux" || process.platform === "android")/g' "$FILE" && rm -f "$FILE.bak"
COUNT=$(grep -c 'process.platform === "linux" || process.platform === "android"' "$FILE")
echo "Patched $COUNT occurrences"