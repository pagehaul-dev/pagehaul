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
npm install -g pagehaul  # Reinstall pagehaul
```
If you need to use only HTTP tiers to avoid browser dependencies:
```bash
pagehaul scrape <url> --tier=ultralight
```

## Runtime Errors

### "Unsupported platform: android"
```
Error: Unsupported platform: android
    at /data/data/.../coreBundle.js:28752:13
```

**Cause:** This error no longer occurs with patchright-core, which includes built-in Android platform support. If you see this, update to the latest version:
```bash
npm install -g pagehaul@latest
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
```

### Chromium crashes ("Out of memory")
**Cause:** Too many apps running. Less than ~500MB free RAM.

**Fix:**
- Close background apps
- Use `--tier=ultralight` or `--tier=light` instead
- Restart your phone to clear memory
- Reduce viewport (requires source build: edit `DEFAULT_VIEWPORT` in `src/lib/browser-launch.mjs:104` to `{ width: 800, height: 600 }`)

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
npm cache clean --force
npm install -g pagehaul
```

### Disk space filling up
The cache is an in-memory `Map` with a 5-minute TTL — nothing is written to disk, so there is no cache directory to clean. If disk usage is high, check your browser cache (Chromium/Chrome stores its own data outside pagehaul):
```bash
du -sh ~/.cache/ms-playwright  # Browser binaries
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
- If OOM occurs (requires source build: edit `src/lib/browser-launch.mjs:104` and reduce `DEFAULT_VIEWPORT` to `{ width: 800, height: 600 }`)

### Samsung devices
Some Samsung OneUI versions handle WebView differently. If Chromium behaves oddly:
```bash
# Update WebView
pkg install chromium -y
# Clear Chromium's own cache (pagehaul's cache is in-memory only)
rm -rf ~/.cache/ms-playwright
```

### Android 12+ (Doze mode)
If the phone goes to sleep during a long scrape:
- Keep the screen on: `termux-wake-lock` (requires Termux:API)
- Or use `--tier=ultralight` which completes in <3s (before Doze kicks in)

## Browser Issues

### "No browser found" warning
```
[config] WARNING: No browser found. Balanced/heavy tiers unavailable.
         Install Chromium or set the CHROMIUM_PATH environment variable
```
**Fix:** Install any supported browser, or set the path explicitly:
```bash
# Install Chromium
sudo apt install chromium-browser -y

# Or install Firefox (lighter alternative)
sudo apt install firefox -y

# Or set the path in your shell profile
export CHROMIUM_PATH=/path/to/your/browser
```
pagehaul auto-detects Chrome, Chromium, Firefox, and Edge. Use `--browser=firefox` for lighter RAM usage.

### Firefox fingerprint coherence not available
```
[config] Fingerprint coherence: unavailable (patchright is Chromium-only)
```
This is expected — patchright fingerprint coherence only works with Chromium. Firefox uses patchright-core's built-in fingerprinting instead. For sites requiring fingerprint coherence, use Chromium.

## Error Codes

All errors use the format `[CODE] message. Suggestion: action`.

| Code | Suggestion |
|------|------------|
| `SSRF_BLOCKED` | URL targets a private IP. Use a public URL, or check your network config. |
| `BROWSER_TIMEOUT` | Site is slow or requires JS rendering. Try `--tier=ultralight` first, or increase `--timeout`. |
| `WAF_BLOCKED` | Site returned a WAF/challenge page. pagehaul detects and refuses challenge pages; try --tier=balanced, and only scrape sites you are authorized to access. |
| `BROWSER_CRASH` | Browser process crashed. Retry or use an HTTP tier (`ultralight`/`light`). |
| `BROWSER_UNAVAILABLE` | No browser found. Install Chromium or set the `CHROMIUM_PATH` environment variable. |
| `FETCH_FAILED` | Network error. Check the URL and network connectivity. |
| `UPSTREAM_ERROR` | The server returned an error. Retry later. |
| `EXTRACTION_FAILED` | Content extraction failed. The page may require JavaScript rendering — try a browser tier. |
| `CRAWL_ABORTED` | Crawl hit its limits. Adjust `--crawl-depth` or `--crawl-max-pages`. |
| `MEMORY_LIMIT` | Page too large for available memory. Try `--tier=ultralight` or reduce crawl size. |
| `TIER_EXCEEDED` | Page couldn't be scraped at any tier. Try a simpler page or increase `maxTierIdx`. |
| `INVALID_TIER` | Use one of: `ultralight`, `light`, `balanced`, `heavy`, `auto`. |
| `INVALID_URL` | Provide a valid `http://` or `https://` URL. |
| `PATH_TRAVERSAL` | File path escaped the working directory. Use a path within `cwd` or `~/`. |

## Common Scenarios

### "Nothing is returned" / empty output
1. Check for `SSRF_BLOCKED` — the URL resolves to a private IP.
2. Check network: `pagehaul doctor` verifies connectivity.
3. Try a browser tier: `--tier=balanced` for JS-rendered pages.
4. The page may be empty or return a login wall — try `--format=json` to see metadata.

### Slow performance
1. Use `--tier=ultralight` — completes in <3s for most pages.
2. Reduce `--timeout` (default 15000ms) for faster failures.
3. In batch mode, lower `--concurrency` to reduce resource contention.

### WAF blocked / CAPTCHA detected
1. Try `--tier=heavy` (full Chromium with networkidle wait).
2. Add a proxy: `--proxy=http://proxy:8080` or `--proxy-list=proxies.txt`.
3. If the site allows it, set an explicit referer with `--header="Referer: <url>"`.

### Memory issues / OOM
1. Use `--tier=ultralight` (~92-94MB) instead of browser tiers (~587-598MB).
2. Reduce `--crawl-max-pages` for crawl mode.
3. Close background apps on low-RAM devices.
4. Run `pagehaul doctor` to check available RAM.

### Browser not found
```bash
pagehaul doctor  # Shows detected browsers
# Install Chromium: sudo apt install chromium-browser
# Or install Firefox: sudo apt install firefox
# Or set path: export CHROMIUM_PATH=/path/to/chrome
```

## Still Stuck?

Open a GitHub issue with:
1. Device model, OS, and browser (`chromium-browser --version` or `firefox --version`)
2. `node --version`
3. The exact command you ran and full error output
4. What you expected to happen