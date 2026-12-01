# Browser Support — pagehaul

pagehaul auto-detects installed browsers at startup:

```bash
[config] Browser: Google Chrome (/usr/bin/google-chrome-stable) 🟡
[config] Fingerprint coherence: available (patchright)
[config] Tiers: ultralight ⚡ | light 🟢 | balanced 🟡 | heavy 🔴
```

## Supported Browsers

- 🟡 Chromium (recommended — fingerprint-coherence support)
- 🟡 Google Chrome (fingerprint-coherence support)
- 🟢 Firefox (lighter alternative, not separately measured)
- 🟡 Microsoft Edge

## Choose a Specific Browser

```bash
pagehaul scrape https://example.com --browser=firefox
```

## No Browser Found

```
[config] WARNING: No browser found. Balanced/heavy tiers unavailable.
         Install Chromium or set the CHROMIUM_PATH environment variable
```

**Fix:**
```bash
# Linux
sudo apt install chromium-browser -y

# macOS
brew install --cask chromium

# Termux
pkg install chromium -y

# Or set path explicitly
export CHROMIUM_PATH=/path/to/chrome
```
