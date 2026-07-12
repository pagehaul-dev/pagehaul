#!/bin/bash
set -e

# pagehaul — Verified Installer
# Downloads install.sh, verifies SHA-256 integrity, then runs it.
# Usage: curl -fsSL <url>/install-verified.sh | bash
#
# This is the RECOMMENDED installation method. It verifies that install.sh
# has not been tampered with before execution.

REPO_URL="${TERMUX_SCRAPER_REPO:-https://github.com/light-0x01/pagehaul.git}"
BASE_URL="${TERMUX_SCRAPER_BASE:-$(dirname "${BASH_SOURCE[0]:-$0}" 2>/dev/null || echo "$REPO_URL")}"
RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m'

echo -e "${GREEN}=== pagehaul Verified Installer ===${NC}"
echo ""

# why: download both files to a temp dir so we can verify integrity before execution
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

echo "Downloading install script and checksum..."
if ! curl -fsSL "${BASE_URL}/install.sh" -o "$TMPDIR/install.sh"; then
  echo -e "${RED}Failed to download install.sh${NC}"
  exit 1
fi
if ! curl -fsSL "${BASE_URL}/install.sh.sha256" -o "$TMPDIR/install.sh.sha256"; then
  echo -e "${RED}Failed to download install.sh.sha256${NC}"
  echo "If the checksum file is not yet published, use the unverified install:"
  echo "  curl -fsSL <url>/install.sh | bash"
  exit 1
fi

# why: SHA-256 verification — rejects any tampered script
# why: shasum is the macOS equivalent of sha256sum (BSD coreutils)
echo "Verifying integrity..."
VERIFY_CMD=""
if command -v sha256sum &>/dev/null; then
  VERIFY_CMD="sha256sum -c"
elif command -v shasum &>/dev/null; then
  VERIFY_CMD="shasum -a 256 -c"
else
  echo -e "${RED}Neither sha256sum nor shasum found. Cannot verify integrity.${NC}"
  exit 1
fi
if ! (cd "$TMPDIR" && $VERIFY_CMD install.sh.sha256); then
  echo -e "${RED}Integrity check FAILED — script may have been tampered with.${NC}"
  echo "Do NOT run the script. Report this at: https://github.com/light-0x01/pagehaul/issues"
  exit 1
fi

echo -e "${GREEN}Integrity verified.${NC}"
echo ""

# why: pass through env vars and flags to the actual installer
exec bash "$TMPDIR/install.sh" "$@"
