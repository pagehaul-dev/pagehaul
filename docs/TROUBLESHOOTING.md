# Troubleshooting Guide — pagehaul

## Installation Issues

### `pkg install chromium` fails
```
E: Unable to locate package chromium
```
**Fix:**
```bash
pkg install x11-repo -y  # Enable Chromium repository
pkg install chromium -y
```

### `npm install` hangs or fails
**Causes:** Slow internet, insufficient disk space, or corrupted npm cache.

**Fix:**
```bash
npm cache clean --force
pkg install nodejs -y  # Reinstall Node.js if npm is broken
cd ~/scrape && npm install
```
If it still fails, try without the heavy packages:
```bash
cd ~/scrape
npm install playwright-core cheerio @mozilla/readability turndown
# You lose: TLS-fingerprinted HTTP (ultralight) and stealth (Chromium)
# You keep: content cleanup, Markdown, all tiers except stealth
```

## Runtime Errors

### "Unsupported platform: android"
```
Error: Unsupported platform: android
    at /data/data/.../coreBundle.js:28752:13
```

**Cause:** `npm update playwright-core` overwrote the Android platform patch.

**Fix:** 
```bash
bash ~/scrape/patch-playwright.sh
```

### "Cannot find module 'got-scraping'"
```
SyntaxError: The requested module 'got-scraping' does not provide an export named 'gotScraping'
```

**Fix:** Use the named import correctly:
```javascript
// ✅ Correct
import { gotScraping } from 'got-scraping';
// ❌ Wrong
import gotScraping from 'got-scraping';
```

### "Error: spawn chromium-browser ENOENT"
```
Error: spawn /data/data/com.termux/files/usr/bin/chromium-browser ENOENT
```

**Cause:** Chromium was uninstalled or not installed.

**Fix:**
```bash
pkg install chromium -y
chromium-browser --version  # Verify installation
bash ~/scrape/patch-playwright.sh  # Re-patch
```

### Chromium crashes ("Out of memory")
**Cause:** Too many apps running. Less than ~500MB free RAM.

**Fix:**
- Close background apps
- Use `--tier=ultralight` or `--tier=light` instead
- Restart your phone to clear memory
- Reduce viewport in scrape.mjs: find `DEFAULT_VIEWPORT` and change to `{ width: 800, height: 600 }`

### Scrape returns empty or truncated content
**Cause:** The site detects the scraper and serves minimal content, or the page is an SPA that renders entirely in JavaScript.

**Fix:**
```bash
# Force browser rendering
pagehaul <url> --tier=balanced

# Use Firefox (lighter alternative) on low-RAM devices
pagehaul <url> --tier=balanced --browser=firefox

# If that fails too, use heavy with longer timeout
pagehaul <url> --tier=heavy
```

### Script hangs indefinitely
**Cause:** Network request timeout taking longer than expected.

**Fix:** Kill the process:
```bash
# From another terminal
pkill -f scrape.mjs
pkill -f chromium-browser  # Clean up orphan browsers
pkill -f firefox            # If using Firefox
```

## Maintenance Issues

### "npm update" leaves broken state
**Fix:**
```bash
rm -rf ~/scrape/node_modules ~/scrape/package-lock.json
cd ~/scrape && npm install
bash ~/scrape/patch-playwright.sh  # Re-patch playwright for Termux
```

### Disk space filling up
The cache can grow over time. Clean it:
```bash
rm -rf ~/scrape/.cache
# Or auto-clean via update script
~/scrape/update.sh
```

## Chromium-Specific Issues

### Chromium "--no-sandbox" warning
```
[11054:11054:0613/221500.123456:ERROR:sandbox_linux.cc(377)]...
```

This is expected and harmless on Termux. Android doesn't support the user namespace sandbox. We disable it because enabling it would crash Chromium.

### Browser shows GUI
By default, Chromium on Termux may try to open a display. pagehaul passes `--headless` automatically. If running Chromium directly:
```bash
chromium-browser --headless --no-sandbox --disable-gpu https://example.com
```
Firefox via playwright runs headless by default — no extra flags needed.

## Device-Specific Issues

### Redmi 4 / Low-end devices (<3GB RAM)
- Stick to `ultralight` tier for most pages
- Avoid `heavy` tier entirely
- Close all other apps before using `balanced` tier
- If OOM occurs, edit `scrape.mjs` and reduce `DEFAULT_VIEWPORT` to `{ width: 800, height: 600 }`

### Samsung devices
Some Samsung OneUI versions handle WebView differently. If Chromium behaves oddly:
```bash
# Update WebView
pkg install chromium -y
# Clear Chromium cache
rm -rf ~/scrape/.cache
```

### Android 12+ (Doze mode)
If the phone goes to sleep during a long scrape:
- Keep the screen on: `termux-wake-lock` (requires Termux:API)
- Or use `--tier=ultralight` which completes in <3s (before Doze kicks in)

## Browser Issues

### "No browser found" warning
```
[config] WARNING: No browser found. Balanced/heavy tiers unavailable.
         Install Chromium or set CHROMIUM_PATH in .env
```
**Fix:** Install any supported browser, or set the path explicitly:
```bash
# Install Chromium
sudo apt install chromium-browser -y

# Or install Firefox (lighter alternative)
sudo apt install firefox -y

# Or set the path in .env
echo "CHROMIUM_PATH=/path/to/your/browser" >> .env
```
pagehaul auto-detects Chrome, Chromium, Firefox, and Edge. Use `--browser=firefox` for lighter RAM usage.

### Firefox stealth plugin not available
```
[config] Stealth: unavailable (puppeteer-extra not compatible with Firefox)
```
This is expected — puppeteer-extra stealth plugin is Chromium-only. Firefox uses playwright's built-in fingerprinting instead. For sites requiring stealth, use Chromium.

## Still Stuck?

Open a GitHub issue with:
1. Device model, OS, and browser (`chromium-browser --version` or `firefox --version`)
2. `node --version`
3. The exact command you ran and full error output
4. What you expected to happen