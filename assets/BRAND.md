# pagehaul — Brand Guide

Web scraper & crawler with 4-tier auto-escalation.

Always written `pagehaul`, lowercase, one word. Command: `npx pagehaul scrape <url>`.

Legal note: Code is MIT-licensed; the `pagehaul` name, wordmark, squircle mark, and cover artwork are governed separately by [`../TRADEMARKS.md`](../TRADEMARKS.md).

## 1. Logo & Lockup Ratio Standards

- **Superellipse Squircle Formula:** `|x/a|^4.2 + |y/b|^4.2 = 1` (160 samples, G2-continuous; rim-free per §5 — zero inner bevel/`sqRim` stroke).
- **Bare Mark Lockup (`logo/pagehaul-lockup-{light,dark}.svg`):**
  - Bare mark height = `1.12×` full wordmark height (`41.0px` vs `36.4px`).
  - Gap (mark → wordmark) = `0.35×` mark height (`14.35px`).
- **Squircle Lockup (`logo/pagehaul-lockup-squircle-{light,dark}.svg`):**
  - Squircle tile = `56×56px` (`n = 4.2`), `75%` optical mark fill (`70.4% W × 61.3% H` actual ink).
  - Gap (squircle → wordmark) = `14.0px`.
- **Squircle + Tail Lockup (`logo/pagehaul-lockup-squircle-tail-{light,dark}.svg`):**
  - Mirror divider: `18px | 1px | 18px`.
  - Tail: `CLI · MCP · SELF-HOSTED` (outlined vector paths, zero live font dependencies).

## 2. Cover Color & Motion System

| Element | Light Theme | Dark Theme | Notes |
| --- | --- | --- | --- |
| Background Sweep | `#F8F9FF → #ECEEFF → #CDD1FE` | `#5355EE → #3C3DCE → #1E1D86 → #100F4C` + key/rim/vignette | Locked sweep |
| Squircle Tile | `#585AE8 → #4545D6 → #2A2AA8` | `#FFFFFF → #E6E9FF` | `5.20–5.32:1` (Dark) |
| Mark Inside Squircle | `#FFFFFF` + `#A5A8FF` fold | `#3B3BC8` + `#A5A8FF` fold | `7.94 / 6.60:1` (Dark) |
| Idle Hoop (`#ring`) | `#8A90FF` outer + `#A7F3D0@0.38` inner glint | `#8A90FF` outer + `#A7F3D0@0.38` inner glint | Decorative accent |
| Rotating Captions | `#14123A` (`13.38:1` AAA) | `#F4F5FF` (`8.85:1` AAA) | Outlined `<path>`, `aria-label` preserved |
| Vertical Rhythm | `x=79.5, y=463.5` | `x=79.5, y=463.5` | Exact `31.5px` top & bottom gap |
| Status Pills | `Quality gate` (`w=146.4`) · `Low score` (`w=134.2`) | Centered scale pivots | Neutral wording |
| Footer Dock | `#14124A` | `#0D0B38` | `18.72:1` bold / `12.05:1` muted |

## 3. Terminology Policy

Never use `stealth`, `403`, `429`, `CAPTCHA`, `paywall`, `WAF`, `anti-bot`, `bypass`, `evade`, `circumvent`, `spoof`, `fingerprint`, `JA3`, or `TLS profile count` in visible marketing copy, `<title>`, `<desc>`, or `aria-label`. Use neutral repo-aligned terms (`plain HTTP`, `quality gate`, `low score`, `4-tier auto-escalation`).

## 4. GitHub README, Social Preview & Org Avatar

- **Animated README Hero (`assets/cover/`):** Use `<picture>` with `prefers-color-scheme: dark`. On `npmjs.com`, relative `./assets/...` paths do not resolve; use absolute `raw.githubusercontent.com/pagehaul-dev/pagehaul/main/assets/...` URLs when cross-posting.

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/cover/pagehaul-cover-dark.svg" />
  <img alt="pagehaul: web scraper and crawler with 4-tier auto-escalation, built-in MCP server, and self-hosted MIT open-source setup" src="./assets/cover/pagehaul-cover-light.svg" width="100%" />
</picture>
```

- **README Footer Logo:** Use the squircle-tail lockup (`assets/logo/pagehaul-lockup-squircle-tail-{dark,light}.svg`, `width="260"`, light fallback for `npmjs.com`, outlined `<path>`, zero font dependency).
- **Social Preview (Drive `active/social/` → GitHub Settings UI):** Canonical lossless master is `pagehaul-social-preview-01-royal-sweep-3360x1680-lossless.png` (`2.625×`, exact `2:1`, `576,126 B` — safely under GitHub's `1 MB` cap and WhatsApp's `~600 KB` limit with `~24 KB` headroom; do not re-export unoptimized).
- **GitHub Org Avatar (Drive `active/avatar/` → GitHub Org Settings UI):** Canonical upload is `pagehaul-org-avatar-crisp-flat-1024.png` (`1024×1024` full-bleed opaque 24-bit `RGB`, flat `#4C4CE0` fill chosen intentionally for crisp small-size legibility and zero gradient banding).

## 5. Squircle Rim Policy (Unified Rim-Free)

- **All Squircle Tiles (covers, lockups, app icons, favicons, PWA icons):** Clean, rim-free flat/gradient fill with **zero** inner bevel (`sqRim`) stroke for crisp vector edges across every size and platform mask.
- **Micro-PNGs (`16/32/48`):** Downsampled in IEC 61966-2-1 linear light with explicit `sRGB` chunks; `apple-touch-icon.png` (`180×180`) and `icon-maskable-512.png` (`512×512`) are opaque full-bleed 24-bit `RGB`.

## 6. Accessibility & Motion

- Animated `cover/*.svg` files include `@media (prefers-reduced-motion: reduce)` fallbacks holding a clean static poster frame.
- On GitHub, `<img alt="...">` carries README accessibility semantics (internal SVG `aria-label` is ignored inside `<img>`).
- Light-theme idle hoop (`#8A90FF` on `#ECEEFF` = `2.43:1`) and dark pearl fold (`#A5A8FF` on `#FFFFFF` = `2.18:1`) are decorative secondary accents only — never use them alone to convey essential status.
