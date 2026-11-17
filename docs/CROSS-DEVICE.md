# Cross-Device Compatibility Notes — pagehaul

> **Cross-platform**: pagehaul runs on Linux, macOS, and Android/Termux. This document focuses on Android/Termux-specific constraints. For general usage, see [README.md](../README.md).

## Browser Options for Low-End Devices

On devices with limited RAM (<3GB), use Firefox instead of Chromium for the balanced tier:

```bash
# In your shell or as a CLI flag
PAGEHAUL_BROWSER=firefox
# or
node src/scrape.mjs https://example.com --browser=firefox --tier=balanced
```

Firefox uses ~150-250MB RAM vs Chromium's ~200-350MB. The tradeoff: patchright stealth is Chromium-only — Firefox uses patchright's built-in fingerprinting instead.

pagehaul auto-detects installed browsers. If Chromium is too heavy, install Firefox:
```bash
pkg install firefox -y  # Termux
sudo apt install firefox -y  # Debian/Ubuntu
```

## Tested Devices

| Device | Android | RAM | Chromium | GPU | Status |
|--------|---------|-----|----------|-----|--------|
| Redmi 4 | 14 | 2.7GB | 149.x | Adreno 505 | ✅ Reference |
| Pixel 8 | 15 | 8GB | 149.x | Mali-G715 | ✅ Expected |
| Samsung Galaxy S24 | 14 | 8GB | 149.x | Xclipse 940 | ✅ Expected |
| OnePlus 12 | 14 | 16GB | 149.x | Adreno 750 | ✅ Expected |

## General Compatibility Rules

### Requirements
- **OS**: Android 12+ (API 31+) for Termux. Linux/macOS for desktop.
- **Termux**: Latest from F-Droid (NOT Google Play — Play Store version is outdated)
- **RAM**: Minimum 2GB (ultralight/light), 3GB+ (balanced/heavy)
- **Storage**: 500MB free (mostly Chromium or Firefox)
- **Browser**: Chromium 120+, Chrome, Firefox, or Edge (auto-detected)

### Known Issues by OEM

| OEM | Issue | Workaround |
|-----|-------|------------|
| **Xiaomi/Redmi** | MIUI aggressive RAM management kills background processes | Keep Termux in foreground |
| **Samsung** | OneUI's RAM Plus (virtual RAM) may cause swap thrashing | Disable RAM Plus in Device Care |
| **OnePlus** | OxygenOS kills Termux after 5 min in background | Disable battery optimization for Termux |
| **Pixel** | Stock Android — best compatibility | None needed |
| **Xiaomi Pad** | Tablet UI renders at different viewport | Default viewport handles this |

## Best Practices by Device Class

### Low-end (<3GB RAM)
```bash
# Default config is already optimized. Additional recommendations:
# 1. Never use --tier=heavy
# 2. Reduce viewport in src/lib/browser-launch.mjs:104
const DEFAULT_VIEWPORT = { width: 800, height: 600 };

# 3. Keep Node heap capped (the installer sets NODE_OPTIONS)
# 4. Close all other apps before scraping
```

### Mid-range (3-6GB RAM)
```bash
# Default config works well. Can enable additional features:
# Increase cache TTL for more persistent storage
# Use balanced tier freely
```

### High-end (6GB+ RAM)
```bash
# Can handle everything. Consider:
# Removing --max-old-space-size if you want more throughput
# Increasing CONCURRENCY in batch mode
# Running multiple scrapes simultaneously
```