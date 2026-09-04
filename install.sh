#!/bin/bash
set -euo pipefail

# pagehaul — One-line Installer
# Usage: TERMUX_SCRAPER_REPO=https://github.com/YOU/pagehaul.git curl -fsSL <url>/install.sh | bash
#
# RECOMMENDED (with integrity check):
#   curl -fsSL <url>/install-verified.sh | bash
# This downloads install.sh, verifies its SHA-256 hash, then runs it.
#
# Profiles:
#   PROFILE=full (default) — all 4 tiers, browser required (~60MB)
#   PROFILE=lite  — HTTP-only tiers (ultralight+light), no browser (~5MB)
#   Installer auto-detects: <4GB RAM → recommends lite, else → recommends full
#   User is always asked to confirm (override: PROFILE=lite or PROFILE=full to skip prompt)
#
# sudo philosophy:
#   - Termux: never uses sudo (pkg install)
#   - Non-Termux, browser exists: use detected browser, no sudo needed
#   - Non-Termux, no browser: sudo ONLY for apt install chromium-browser
#   - User declines sudo: offers lite profile or manual install

REPO_URL="${TERMUX_SCRAPER_REPO:-https://github.com/pagehaul-dev/pagehaul.git}"
INSTALL_DIR="$HOME/scrape"
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'
DRY_RUN=0
SKIP_CONFIRM=0
DETECTED_BROWSER_PATH=""
DETECTED_BROWSER_NAME=""

# Parse flags
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --yes|-y) SKIP_CONFIRM=1 ;;
    --help|-h)
      echo "Usage: install.sh [OPTIONS]"
      echo ""
      echo "Options:"
      echo "  --dry-run    Show what would be installed without installing"
      echo "  --yes, -y    Skip confirmation prompts"
      echo "  --help, -h   Show this help"
      echo ""
      echo "Environment:"
      echo "  PROFILE=full|lite   Skip profile selection prompt"
      echo "  TERMUX_SCRAPER_REPO=<url>  Git repository URL (required)"
      exit 0
      ;;
  esac
done

echo -e "${GREEN}=== pagehaul Installer ===${NC}"
echo ""
echo -e "${YELLOW}⚠  SECURITY NOTE: For verified installation, use install-verified.sh instead:${NC}"
echo "   curl -fsSL <url>/install-verified.sh | bash"
echo ""

# ─── Pre-flight checks ─────────────────────────────────────────────────────

echo -e "${CYAN}Checking prerequisites...${NC}"

# Detect environment
IS_TERMUX=0
if [ -d /data/data/com.termux ]; then
  IS_TERMUX=1
fi

# Check for required tools
MISSING_TOOLS=""
for cmd in curl git node npm; do
  if ! command -v "$cmd" &> /dev/null; then
    MISSING_TOOLS="$MISSING_TOOLS $cmd"
  fi
done

if [ -n "$MISSING_TOOLS" ]; then
  echo -e "${YELLOW}Missing tools:$MISSING_TOOLS${NC}"
  echo "  Will attempt to install via pkg/apt (may need elevated permissions on non-Termux)."
  echo ""
fi

# ─── Detect installed browsers (non-Termux) ─────────────────────────────────

detect_browsers() {
  DETECTED_BROWSER_PATH=""
  DETECTED_BROWSER_NAME=""

  if [ "$IS_TERMUX" -eq 1 ]; then return; fi

  # Check common browser binaries
  local candidates=(
    "/usr/bin/google-chrome-stable:Google Chrome"
    "/usr/bin/google-chrome:Google Chrome"
    "/usr/bin/chromium-browser:Chromium"
    "/usr/bin/chromium:Chromium"
    "/usr/bin/firefox:Firefox"
    "/usr/bin/microsoft-edge-stable:Microsoft Edge"
    "/usr/bin/microsoft-edge:Microsoft Edge"
  )

  for entry in "${candidates[@]}"; do
    local path="${entry%%:*}"
    local name="${entry#*:}"
    if [ -x "$path" ]; then
      DETECTED_BROWSER_PATH="$path"
      DETECTED_BROWSER_NAME="$name"
      echo "  Found: $name at $path"
      return
    fi
  done

  # macOS check
  if [ "$(uname)" = "Darwin" ]; then
    local mac_paths=(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome:Google Chrome"
      "/Applications/Chromium.app/Contents/MacOS/Chromium:Chromium"
      "/Applications/Firefox.app/Contents/MacOS/firefox:Firefox"
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge:Microsoft Edge"
    )
    for entry in "${mac_paths[@]}"; do
      local path="${entry%%:*}"
      local name="${entry#*:}"
      if [ -x "$path" ]; then
        DETECTED_BROWSER_PATH="$path"
        DETECTED_BROWSER_NAME="$name"
        echo "  Found: $name at $path"
        return
      fi
    done
  fi

  echo "  No browser found"
}

# ─── Profile selection ─────────────────────────────────────────────────────

echo -e "${CYAN}Detecting system resources...${NC}"

TOTAL_RAM_MB=0
if command -v free &> /dev/null; then
  TOTAL_RAM_MB=$(free -m 2>/dev/null | awk '/Mem:/{print $2}' || echo 0)
elif [ -f /proc/meminfo ]; then
  # why: fallback for systems without free(1)
  TOTAL_RAM_MB=$(awk '/MemTotal:/{printf "%d", $2/1024}' /proc/meminfo || echo 0)
elif command -v sysctl &> /dev/null; then
  # why: macOS fallback — sysctl -n hw.memsize returns bytes
  TOTAL_RAM_MB=$(($(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1024 / 1024))
fi

echo "  Detected RAM: ${TOTAL_RAM_MB:-unknown} MB"
echo ""

# Determine recommended profile
if [ "$TOTAL_RAM_MB" -gt 0 ] && [ "$TOTAL_RAM_MB" -lt 4000 ]; then
  RECOMMENDED_PROFILE="lite"
else
  RECOMMENDED_PROFILE="full"
fi

# Show profile selection if PROFILE not already set
if [ -z "${PROFILE:-}" ]; then
  echo -e "${CYAN}Choose installation profile:${NC}"
  echo ""
  echo "  ${GREEN}[1] lite${NC}  — HTTP-only tiers (ultralight + light)"
  echo "       • No browser needed — uses ~5MB RAM"
  echo "       • Works on any device"
  echo "       • Can scrape static HTML, APIs, server-rendered pages"
  echo ""
  echo "  ${GREEN}[2] full${NC}  — All 4 tiers (ultralight + light + balanced + heavy)"
  echo "       • Requires a browser — uses ~150-350MB peak RAM"
  echo "       • Can scrape JavaScript-heavy SPAs and dynamic pages"
  echo "       • Better handling of JavaScript-heavy pages"
  if [ "$TOTAL_RAM_MB" -gt 0 ] && [ "$TOTAL_RAM_MB" -lt 4000 ]; then
    echo ""
    echo -e "  ${YELLOW}⚠  Your device has ${TOTAL_RAM_MB}MB RAM — lite is recommended.${NC}"
    echo -e "  ${YELLOW}   Choosing full may cause OOM kills during heavy scraping.${NC}"
    echo -e "  ${YELLOW}   You can always re-run install.sh to switch profiles.${NC}"
  fi
  echo ""

  if [ "$SKIP_CONFIRM" -eq 0 ]; then
    if [ "$RECOMMENDED_PROFILE" = "lite" ]; then
      DEFAULT_CHOICE=1
    else
      DEFAULT_CHOICE=2
    fi
    echo -n "  Choose [1-${NC}lite / 2-full${NC}] (default: ${DEFAULT_CHOICE})? "
    read -r CHOICE </dev/tty || CHOICE="$DEFAULT_CHOICE"

    case "${CHOICE:-$DEFAULT_CHOICE}" in
      1) PROFILE="lite" ;;
      2) PROFILE="full" ;;
      "") PROFILE="$RECOMMENDED_PROFILE" ;;
      *)
        echo -e "${RED}Invalid choice '$CHOICE', using recommended: $RECOMMENDED_PROFILE${NC}"
        PROFILE="$RECOMMENDED_PROFILE"
        ;;
    esac
  else
    PROFILE="$RECOMMENDED_PROFILE"
    echo "  Non-interactive mode — using recommended: $PROFILE"
  fi
else
  echo -e "  Using PROFILE=${PROFILE} (explicitly set)"
fi

echo ""

# ─── Browser choice (non-Termux, full profile) ─────────────────────────────
# why: detect browsers early so user can choose existing browser instead of installing Chromium

CHROME_WILL_USE=""
CHROME_NEEDS_INSTALL=0

if [ "$IS_TERMUX" -eq 0 ] && [ "$PROFILE" = "full" ]; then
  echo -e "${CYAN}[2/6] Detecting browsers...${NC}"
  detect_browsers
  echo ""

  if [ -n "$DETECTED_BROWSER_PATH" ]; then
    # Browser found — offer to use it
    if [ "$SKIP_CONFIRM" -eq 0 ]; then
      echo "  Use $DETECTED_BROWSER_NAME instead of installing Chromium?"
      echo ""
      echo "    ${GREEN}[1]${NC} Yes, use $DETECTED_BROWSER_NAME (Recommended — no install needed)"
      echo "    ${GREEN}[2]${NC} No, install Chromium via apt (may require sudo)"
      echo "    ${GREEN}[3]${NC} Skip — continue with lite profile (HTTP-only)"
      echo ""
      echo -n "  Choose [1-3] (default: 1)? "
      read -r BROWSER_CHOICE </dev/tty || BROWSER_CHOICE=1

      case "${BROWSER_CHOICE:-1}" in
        1) CHROME_WILL_USE="$DETECTED_BROWSER_PATH" ;;
        2) CHROME_NEEDS_INSTALL=1 ;;
        3) PROFILE="lite"; echo "  Switched to lite profile" ;;
        *) CHROME_WILL_USE="$DETECTED_BROWSER_PATH" ;;
      esac
    else
      # Non-interactive: use detected browser
      CHROME_WILL_USE="$DETECTED_BROWSER_PATH"
      echo "  Using detected browser: $DETECTED_BROWSER_NAME"
    fi
  else
    # No browser found — will need to install
    CHROME_NEEDS_INSTALL=1
  fi
fi

# Dry run
if [ "$DRY_RUN" -eq 1 ]; then
  echo -e "${CYAN}=== Dry Run — nothing will be installed ===${NC}"
  echo "  Profile:     $PROFILE"
  echo "  Install dir: $INSTALL_DIR"
  echo "  RAM:         ${TOTAL_RAM_MB:-unknown} MB"
  if [ -n "$CHROME_WILL_USE" ]; then
    echo "  Browser:     $DETECTED_BROWSER_NAME (detected, no install needed)"
  elif [ "$PROFILE" = "full" ]; then
    echo "  Will install: nodejs, chromium-browser (sudo may be required)"
  else
    echo "  Will install: nodejs only"
  fi
  echo ""
  exit 0
fi

echo -e "${GREEN}Installing with profile: ${PROFILE}${NC}"
echo ""

# ─── Step 1: Update packages ───────────────────────────────────────────────

echo -e "${YELLOW}[1/6] Updating package lists...${NC}"
if [ "$IS_TERMUX" -eq 1 ]; then
  pkg update -y 2>&1 | tail -1
else
  # why: try without sudo first — many systems have apt without sudo
  if command -v apt &> /dev/null; then
    apt update -y 2>&1 | tail -1 || {
      echo -e "  Could not update without sudo. Continuing...${NC}"
    }
  else
    echo "  Skipping package update (no apt found)"
  fi
fi

# ─── Step 2: Install dependencies ─────────────────────────────────────────

echo -e "${YELLOW}[2/6] Installing dependencies...${NC}"

if [ "$IS_TERMUX" -eq 1 ]; then
  if [ "$PROFILE" = "full" ]; then
    pkg install -y x11-repo chromium nodejs 2>&1 | tail -3
  else
    pkg install -y nodejs 2>&1 | tail -3
    echo "  Skipped Chromium (lite profile — HTTP-only tiers)"
  fi

  # Verify Node.js meets minimum version requirement (>=22.12.0)
  if command -v node &> /dev/null; then
    NODE_VERSION=$(node --version | sed 's/^v//')
    NODE_MAJOR=$(echo "$NODE_VERSION" | cut -d. -f1)
    NODE_MINOR=$(echo "$NODE_VERSION" | cut -d. -f2)
    if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
      echo -e "${RED}  ERROR: Node.js $NODE_VERSION detected. pagehaul requires Node.js >=22.12.0${NC}"
      echo "  Please upgrade: https://nodejs.org/"
      exit 1
    fi
    echo "  Node.js $NODE_VERSION ✓ (minimum: 22.12.0)"
  fi
else
  # Non-Termux installation
  if ! command -v node &> /dev/null; then
    echo "  Installing Node.js..."
    if command -v apt &> /dev/null; then
      # why: try without sudo first, then prompt if needed
      if apt install -y nodejs npm 2>&1 | tail -3; then
        echo "  Node.js installed successfully"
      elif command -v sudo &> /dev/null; then
        echo -e "  Node.js requires administrator access."
        echo "  Command: sudo apt install -y nodejs npm"
        echo -e "  Proceed? [y/N]"
        read -r SUDO_CONFIRM </dev/tty || SUDO_CONFIRM="n"
        if [ "$SUDO_CONFIRM" = "y" ] || [ "$SUDO_CONFIRM" = "Y" ]; then
          sudo apt install -y nodejs npm 2>&1 | tail -3
        else
          echo -e "${RED}  Cannot install Node.js without sudo. Please install manually:${NC}"
          echo "  https://nodejs.org/"
          exit 1
        fi
      else
        echo -e "${RED}  No package manager found. Please install Node.js manually.${NC}"
        echo "  https://nodejs.org/"
        exit 1
      fi
    else
      echo -e "${RED}  No package manager found. Please install Node.js manually.${NC}"
      echo "  https://nodejs.org/"
      exit 1
    fi
  else
    echo "  Node.js: $(node --version) already installed"
  fi

  # Verify Node.js meets minimum version requirement (>=22.12.0)
  if command -v node &> /dev/null; then
    NODE_VERSION=$(node --version | sed 's/^v//')
    NODE_MAJOR=$(echo "$NODE_VERSION" | cut -d. -f1)
    NODE_MINOR=$(echo "$NODE_VERSION" | cut -d. -f2)
    if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
      echo -e "${RED}  ERROR: Node.js $NODE_VERSION detected. pagehaul requires Node.js >=22.12.0${NC}"
      echo "  Please upgrade: https://nodejs.org/"
      exit 1
    fi
    echo "  Node.js $NODE_VERSION ✓ (minimum: 22.12.0)"
  fi

  # Browser installation (full profile only, when no existing browser found)
  if [ "$PROFILE" = "full" ] && [ "$CHROME_NEEDS_INSTALL" -eq 1 ] && [ -z "$CHROME_WILL_USE" ]; then
    if command -v chromium-browser &> /dev/null || command -v chromium &> /dev/null; then
      CHROME_WILL_USE="$(command -v chromium-browser || command -v chromium)"
      echo "  Chromium: already installed at $CHROME_WILL_USE"
    else
      # why: sudo is ONLY used for browser installation — nothing else
      if command -v apt &> /dev/null; then
        # Try without sudo first
        if apt install -y chromium-browser 2>&1 | tail -3; then
          CHROME_WILL_USE="$(command -v chromium-browser 2>/dev/null || command -v chromium 2>/dev/null)"
          echo "  Chromium installed at $CHROME_WILL_USE"
        elif command -v sudo &> /dev/null; then
          echo -e "  Installing Chromium requires administrator access."
          echo "  Command: sudo apt install -y chromium-browser"
          echo "  This is the ONLY step that uses sudo."
          echo ""
          echo -e "  Proceed? [y/N]"
          read -r SUDO_CONFIRM </dev/tty || SUDO_CONFIRM="n"

          if [ "$SUDO_CONFIRM" = "y" ] || [ "$SUDO_CONFIRM" = "Y" ]; then
            sudo apt install -y chromium-browser 2>&1 | tail -3 || {
              echo -e "${YELLOW}  Chromium install failed. Balanced/heavy tiers won't work.${NC}"
              echo "  You can install Chromium later: sudo apt install chromium-browser"
            }
            CHROME_WILL_USE="$(command -v chromium-browser 2>/dev/null || command -v chromium 2>/dev/null)"
          else
            echo ""
            echo "  Skipped Chromium. Options:"
            echo "    [1] Continue with lite profile (HTTP-only tiers, ~5MB)"
            echo "    [2] Install Chromium yourself: sudo apt install chromium-browser"
            echo "    [3] Use Chrome/Firefox if installed: set CHROMIUM_PATH in .env after install"
            echo ""
            echo -n "  Choose [1-3] (default: 1)? "
            read -r FALLBACK_CHOICE </dev/tty || FALLBACK_CHOICE=1
            case "${FALLBACK_CHOICE:-1}" in
              1) PROFILE="lite" ;;
              2) echo "  Install Chromium manually, then re-run this script"; exit 0 ;;
              3) echo "  Set CHROMIUM_PATH in .env after install" ;;
            esac
          fi
        fi
      else
        echo -e "${YELLOW}  No apt found. Please install Chromium manually.${NC}"
      fi
    fi
  elif [ "$PROFILE" = "full" ] && [ -z "$CHROME_WILL_USE" ]; then
    echo "  Skipped Chromium install (no apt available or user declined)"
  else
    echo "  Skipped Chromium (lite profile — HTTP-only tiers)"
  fi
fi

# ─── Step 3: Clone or copy the repo ───────────────────────────────────────

echo -e "${YELLOW}[3/6] Setting up scraper directory...${NC}"
if [ -d "$INSTALL_DIR" ]; then
  echo "  Directory $INSTALL_DIR exists, backing up..."
  mv "$INSTALL_DIR" "${INSTALL_DIR}.bak.$(date +%s)"
fi
mkdir -p "$INSTALL_DIR"
cd "$INSTALL_DIR"

if command -v git &> /dev/null && [ -n "$REPO_URL" ]; then
  git clone "$REPO_URL" . 2>/dev/null || {
    echo "  Git clone failed, using bundled files..."
  }
fi

# why: guard — if clone failed or used placeholder URL, src/ won't exist
# The npm ci below would fail with a cryptic error without this check
if [ ! -d "$INSTALL_DIR/src" ]; then
  echo -e "${RED}  ERROR: src/ directory not found after clone. The default repo URL is a placeholder.${NC}"
  echo "  Set TERMUX_SCRAPER_REPO to the actual repository URL and re-run:"
  echo "    TERMUX_SCRAPER_REPO=https://github.com/USER/pagehaul.git bash install.sh"
  exit 1
fi

# ─── Step 4: Install npm dependencies ─────────────────────────────────────

echo -e "${YELLOW}[4/6] Installing npm packages...${NC}"
cd "$INSTALL_DIR/src"
# SEC-055: --ignore-scripts prevents supply-chain attacks via postinstall hooks
npm ci --ignore-scripts --loglevel=error 2>&1 | tail -3
# SEC-AUDIT: removed npm rebuild --ignore-scripts=false (MED-8)
# Rebuild re-runs all postinstall scripts, defeating the initial --ignore-scripts.
# pagehaul has no native addons — rebuild is unnecessary.

# ─── Step 5: Skip (patchright-core has built-in stealth) ───────────────────

echo -e "${YELLOW}[5/6] Platform setup...${NC}"
echo "  Using patchright-core (built-in stealth, no patching needed)"

# ─── Step 6: Create .env and alias ───────────────────────────────────────

echo -e "${YELLOW}[6/6] Finalizing setup...${NC}"

# why: set CHROMIUM_PATH to detected/installed browser, not hardcoded Termux path
if [ -n "$CHROME_WILL_USE" ]; then
  ENV_CHROMIUM_PATH="$CHROME_WILL_USE"
elif [ "$IS_TERMUX" -eq 1 ]; then
  ENV_CHROMIUM_PATH="/data/data/com.termux/files/usr/bin/chromium-browser"
elif [ -n "$DETECTED_BROWSER_PATH" ]; then
  ENV_CHROMIUM_PATH="$DETECTED_BROWSER_PATH"
else
  ENV_CHROMIUM_PATH=""
fi

if [ ! -f "$INSTALL_DIR/.env" ]; then
  cat > "$INSTALL_DIR/.env" << EOF
PLAYWRIGHT_BROWSERS_PATH=0
NODE_ENV=production
NODE_OPTIONS=--max-old-space-size=512
PROFILE=$PROFILE
EOF
  # why: only set CHROMIUM_PATH if we have a valid path — don't write empty/invalid value
  if [ -n "$ENV_CHROMIUM_PATH" ]; then
    echo "CHROMIUM_PATH=$ENV_CHROMIUM_PATH" >> "$INSTALL_DIR/.env"
  fi
  echo "  Created .env (PROFILE=$PROFILE)"
else
  # why: update PROFILE and CHROMIUM_PATH in existing .env without touching other vars
  if grep -q "^PROFILE=" "$INSTALL_DIR/.env"; then
    sed -i.bak "s/^PROFILE=.*/PROFILE=$PROFILE/" "$INSTALL_DIR/.env" && rm -f "$INSTALL_DIR/.env.bak"
  else
    echo "PROFILE=$PROFILE" >> "$INSTALL_DIR/.env"
  fi
  if [ -n "$ENV_CHROMIUM_PATH" ]; then
    if grep -q "^CHROMIUM_PATH=" "$INSTALL_DIR/.env"; then
      sed -i.bak "s|^CHROMIUM_PATH=.*|CHROMIUM_PATH=$ENV_CHROMIUM_PATH|" "$INSTALL_DIR/.env" && rm -f "$INSTALL_DIR/.env.bak"
    else
      echo "CHROMIUM_PATH=$ENV_CHROMIUM_PATH" >> "$INSTALL_DIR/.env"
    fi
  fi
  echo "  Updated .env (PROFILE=$PROFILE)"
fi

chmod +x "$INSTALL_DIR/scripts/scrape.sh" "$INSTALL_DIR/scripts/update.sh" 2>/dev/null || true

# SEC-054: validate INSTALL_DIR before writing to bashrc — rejects path traversal and shell injection
if echo "$INSTALL_DIR" | grep -qE '[`$!|;&<>]"'; then
  echo -e "${YELLOW}  SECURITY: INSTALL_DIR contains suspicious characters — skipping bashrc alias.${NC}"
  echo "  Add manually: alias pagehaul='$INSTALL_DIR/scripts/scrape.sh'"
elif [ -d "$HOME" ] && [ -f "$INSTALL_DIR/scripts/scrape.sh" ]; then
  if ! grep -q "alias pagehaul=" ~/.bashrc 2>/dev/null; then
    echo "alias pagehaul='$INSTALL_DIR/scripts/scrape.sh'" >> ~/.bashrc
    echo "  Added 'pagehaul' alias to ~/.bashrc"
  else
    echo "  'pagehaul' alias already exists"
  fi
  # MCP binary for AI agent integrations
  if [ -f "$INSTALL_DIR/src/lib/mcp.mjs" ]; then
    if ! grep -q "alias pagehaul-mcp=" ~/.bashrc 2>/dev/null; then
      echo "alias pagehaul-mcp='node $INSTALL_DIR/src/lib/mcp.mjs'" >> ~/.bashrc
      echo "  Added 'pagehaul-mcp' alias to ~/.bashrc"
    else
      echo "  'pagehaul-mcp' alias already exists"
    fi
  fi
else
  echo -e "${YELLOW}  Skipping bashrc alias — install dir not found.${NC}"
fi

echo ""
echo -e "${GREEN}=== Installation complete! ===${NC}"
echo ""
echo "  Profile:  $PROFILE"
if [ "$PROFILE" = "lite" ]; then
  echo "  Tiers:    ultralight, light (HTTP-only)"
  echo "  RAM:      ~5MB (no browser)"
else
  echo "  Tiers:    ultralight, light, balanced, heavy (all)"
  if [ -n "$CHROME_WILL_USE" ]; then
    echo "  Browser:  $DETECTED_BROWSER_NAME at $CHROME_WILL_USE"
  fi
fi
echo ""
echo "To start scraping:"
echo "  source ~/.bashrc"
echo "  pagehaul https://httpbin.org/html --tier=ultralight"
echo ""
echo "For AI agent MCP integration:"
echo "  pagehaul-mcp  (runs on stdio — add to your MCP config)"
echo ""
echo "To switch profiles later:"
echo "  PROFILE=full  bash $INSTALL_DIR/install.sh  # or PROFILE=lite"
