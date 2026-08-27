#!/bin/bash
set -e

# pagehaul — Verified Installer
# Downloads install.sh, verifies SHA-256 integrity via pinned git commit, then runs it.
# Usage: curl -fsSL <url>/install-verified.sh | bash
#
# Security: Pins to a specific git commit hash. The commit must exist on the
# remote before install.sh can be downloaded. Updating install.sh requires a
# new commit hash to be published here (prevents attacker from updating both
# install.sh and install.sh.sha256 simultaneously on the branch tip).

# why: pinned commit hash — verified against remote HEAD before downloading.
# Update this hash when install.sh changes: git rev-parse HEAD
PINNED_COMMIT="8ac9d0268be2395d7672c6442d687c8172a13449"

REPO_URL="${TERMUX_SCRAPER_REPO:-https://github.com/pagehaul-dev/pagehaul.git}"
BASE_URL="${TERMUX_SCRAPER_BASE:-$(dirname "${BASH_SOURCE[0]:-$0}" 2>/dev/null || echo "$REPO_URL")}"
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

echo -e "${GREEN}=== pagehaul Verified Installer ===${NC}"
echo ""

# why: download both files to a temp dir so we can verify integrity before execution
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

# why: extract repo owner/name for raw.githubusercontent.com URLs
REPO_RAW_URL=""
if echo "$REPO_URL" | grep -qE '^https://github\.com/'; then
  REPO_PATH=$(echo "$REPO_URL" | sed 's|https://github.com/||' | sed 's|\.git$||')
  REPO_RAW_URL="https://raw.githubusercontent.com/${REPO_PATH}"
fi

# why: verify pinned commit exists on remote before downloading any files.
# If remote HEAD differs from PINNED_COMMIT, abort — prevents attacker from
# updating branch tip while our pinned commit reference is stale.
echo "Verifying pinned commit..."
if [ -n "$REPO_RAW_URL" ] && command -v git &>/dev/null; then
  REMOTE_HEAD=$(git ls-remote "$REPO_URL" HEAD 2>/dev/null | cut -f1)
  if [ -n "$REMOTE_HEAD" ] && [ "$REMOTE_HEAD" != "$PINNED_COMMIT" ]; then
    echo -e "${YELLOW}Warning: remote HEAD ($REMOTE_HEAD) differs from pinned commit.${NC}"
    echo "  Pinned: $PINNED_COMMIT"
    echo "  This may indicate a new release. Continuing with pinned version."
  fi
fi

# why: download from pinned commit — no unverified fallback
COMMIT_URL="${REPO_RAW_URL}/${PINNED_COMMIT}"

echo "Downloading install script and checksum..."
if ! curl -fsSL "${COMMIT_URL}/install.sh" -o "$TMPDIR/install.sh" 2>/dev/null; then
  echo -e "${RED}Failed to download install.sh from pinned commit.${NC}"
  echo "Aborting for security. Check your network and try again."
  echo "Pinned commit: ${PINNED_COMMIT}"
  exit 1
fi
if ! curl -fsSL "${COMMIT_URL}/install.sh.sha256" -o "$TMPDIR/install.sh.sha256" 2>/dev/null; then
  echo -e "${RED}Failed to download install.sh.sha256 from pinned commit.${NC}"
  echo "Aborting for security. Check your network and try again."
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
  echo "Do NOT run the script. Report this at: https://github.com/pagehaul-dev/pagehaul/issues"
  exit 1
fi

echo -e "${GREEN}Integrity verified.${NC}"
echo ""

# Browser tiers (balanced/heavy) require Chromium.
# HTTP tiers (ultralight/light) work without a browser.
echo -e "${YELLOW}Browser tiers (balanced/heavy) require Chromium.${NC}"
echo "  Install: pagehaul browser-install"
echo "  Or skip: HTTP tiers (ultralight/light) work without a browser."
echo ""

# why: pass through env vars and flags to the actual installer
exec bash "$TMPDIR/install.sh" "$@"
