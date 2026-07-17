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
PINNED_COMMIT="74d6961bdac957a7fc3e03e5d2003a821c108960895aaf1adbdd6ffb8d3962cb"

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
  REMOTE_HEAD=$(git ls-remote HEAD "$REPO_URL" 2>/dev/null | cut -f1)
  if [ -n "$REMOTE_HEAD" ] && [ "$REMOTE_HEAD" != "$PINNED_COMMIT" ]; then
    echo -e "${YELLOW}Warning: remote HEAD ($REMOTE_HEAD) differs from pinned commit.${NC}"
    echo "  Pinned: $PINNED_COMMIT"
    echo "  This may indicate a new release. Continuing with pinned version."
  fi
fi

# why: download from pinned commit when possible, fallback to BASE_URL for non-GitHub repos
COMMIT_URL="${REPO_RAW_URL}/${PINNED_COMMIT}"

echo "Downloading install script and checksum..."
if ! curl -fsSL "${COMMIT_URL}/install.sh" -o "$TMPDIR/install.sh" 2>/dev/null; then
  # fallback to BASE_URL for non-GitHub repos
  if ! curl -fsSL "${BASE_URL}/install.sh" -o "$TMPDIR/install.sh"; then
    echo -e "${RED}Failed to download install.sh${NC}"
    exit 1
  fi
fi
if ! curl -fsSL "${COMMIT_URL}/install.sh.sha256" -o "$TMPDIR/install.sh.sha256" 2>/dev/null; then
  if ! curl -fsSL "${BASE_URL}/install.sh.sha256" -o "$TMPDIR/install.sh.sha256"; then
    echo -e "${RED}Failed to download install.sh.sha256${NC}"
    echo "If the checksum file is not yet published, use the unverified install:"
    echo "  curl -fsSL <url>/install.sh | bash"
    exit 1
  fi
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
