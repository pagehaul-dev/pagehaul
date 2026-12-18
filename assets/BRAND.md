# pagehaul — Brand Guide

> Web scraper & crawler with 4-tier auto-escalation.

pagehaul is a lightweight, self-hosted web scraper and crawler for Node.js. It starts with plain HTTP and steps up to a full browser only when a page demands it. The brand should feel the same way: **fast, precise, calm, and technical — never loud.**

---

## 1. Name

- Always written **pagehaul**, lowercase, one word.
- Never "PageHaul", "Pagehaul" or "page-haul", except at the start of a sentence, where "Pagehaul" is acceptable in running prose only (never in the logo, command or package name).
- Command: `npx pagehaul scrape <url>`

## 2. Messaging

| | |
|---|---|
| **Positioning line** (repo description, page title, SEO) | pagehaul: open-source, self-hosted web scraper & crawler with an MCP server |
| **Headline** (cover, hero) | Web scraper & crawler with 4-tier auto-escalation. |
| **Hook** (README first line, `og:description`) | Point it at a URL. Get clean Markdown your agent can actually use. No cloud, no API key, runs on a $5 VPS. |
| **Cover sub-line** | No cloud. No API key. Runs on a $5 VPS. |
| **Feature chips** | Built-in **MCP** · **MIT** open-source · **SSRF-safe** by default · MD, HTML, JSON · Self-**hosted** |
| **Security line** | Security engineering, not security theater. |

**Proof points, in order of priority**
1. **Smart defaults & auto-escalation:** starts with plain HTTP and moves to a headless browser only when a page's content fails a quality gate. Nothing to configure, tune or babysit.
2. **Agent-ready output:** clean Markdown, HTML or JSON for LLM pipelines, with a built-in MCP server.
3. **Secure by default:** the SSRF interceptor is on by default, every MCP tool result is nonce-framed as untrusted external data (prompt-injection defense), and URLs are redacted in logs before they are written. Full threat model in `SECURITY.md`.
4. **Runs anywhere:** a $5 VPS, a laptop or a phone, with no cloud and no API keys.
5. **Scope:** one page, or a whole-site crawl with depth and page limits.

**Voice:** plain, specific, confident. Lead with the outcome, then the proof. Use short fragments and threes ("No cloud. No API key. Runs on a $5 VPS."). No hype words, no exclamation marks. Never imply pagehaul defeats logins, paywalls or encryption.

**Numbers:** dependency and test counts go stale. Keep them out of the cover and use them only in README badges that are updated automatically.

---

## 3. Logo

The mark is a document with a folded corner, shaped like a **P**. Speed-dots trail from its left edge and line up with pill-shaped notches cut into the P: a page being hauled in. The wordmark **pagehaul** is set in Clash Display Bold.

**Always use the supplied files. Never redraw, simplify or recolor the mark.**

| File | Use |
|---|---|
| `logo/pagehaul-logo-light.svg` | Original mark for light backgrounds. Mark `#4C4CE0`, fold `#A5A8FF`. |
| `logo/pagehaul-logo-dark.svg` | Original mark for dark backgrounds. Mark white, fold `#A5A8FF`. |
| `logo/pagehaul-lockup-light.svg` / `.png` | Mark + wordmark, for light backgrounds. Wordmark `#14123A`. |
| `logo/pagehaul-lockup-dark.svg` / `.png` | Mark + wordmark, for dark backgrounds. Wordmark white. |
| `logo/pagehaul-mark-light.png`, `pagehaul-mark-dark.png` | 1024 × 1024 transparent PNG exports of the mark. |
| `logo/pagehaul-app-icon.png` | 512 × 512 app icon (mark on white). |

**Rules**
- Clear space: at least the width of one speed-dot cluster (about ¼ of the mark's width) on every side.
- Light mark on light backgrounds, dark mark on dark backgrounds, never the other way round.
- Optical alignment: the solid body of the P sits on the text margin (x = 80 on the cover) and the speed-dots hang into the margin, so the heavy edge lines up with the headline, sub-line and command below it.
- Don't stretch, rotate, outline, add effects, or place the mark on busy imagery.
- In the animated cover, the mark starts as a solid P and breaks into the speed-dots. The solid P is an animation state only and is never used as a logo.

---

## 4. Color

### Core

| Role | Name | Hex |
|---|---|---|
| Primary | Haul Indigo | `#4C4CE0` |
| Accent / fold | Lilac Fold | `#A5A8FF` |
| Ink (text, wordmark, command box) | Deep Ink | `#14123A` |
| Muted text | Dusk | `#5E5C8A` |
| Canvas | Paper | `#FFFFFF` → `#F9FAFF` → `#EEEEFB` (diagonal) |
| Grid lines | Mist | `#D9DBF4` |

### Surface & depth

| Use | Hex |
|---|---|
| Stage top → bottom (light to deep) | `#696AF6` → `#4B4BDF` → `#382FB0` → `#191261` |
| Pillars (dark faces) | `#262380` → `#181259` → `#030216` |
| Agent orb | `#948EFD` → `#4C4CE0` |
| Footer strip (gradient) | `#14123A` → `#1C1856` → `#2A2488` (left to right) |
| Text and icons on the strip | `#EEEDFF`, `#D7D6FE`, `#B4B2FC` |

### Status (semantic only, never decorative)

| Meaning | Hex |
|---|---|
| Success / allowed | `#01A57B` (light tint `#A7F3D0`) |
| Challenge / blocked page | `#EC6A58` |

### Contrast (WCAG)

| Pair | Ratio |
|---|---|
| Ink `#14123A` on white | 17.8 : 1 |
| Dusk `#5E5C8A` on white | 6.2 : 1 |
| White on Haul Indigo `#4C4CE0` | 6.1 : 1 |
| Strip text `#EEEDFF` on `#14123A` / `#2A2488` | 15.5 : 1 / 10.7 : 1 |
| Strip icons `#B4B2FC` on `#2A2488` | 6.3 : 1 |

## 5. Typography

| Role | Font | Use |
|---|---|---|
| **Primary** | **Clash Display** | Wordmark (Bold), tagline, headlines, labels, feature chips |
| **Secondary (body / UI)** | **Inter** | Documentation, long-form text, UI copy |
| **Mono** | **JetBrains Mono** | Commands, code, terminal output |

- Clash Display is a display face: use it for short lines, not paragraphs.
- Cover specs: headline and sub-line in Clash Display Regular (32 px / 20 px), wordmark in Bold, feature chips Regular 20 px with Semibold emphasis.
- Fallback stacks:
  - Primary: `"Clash Display", "Inter", system-ui, sans-serif`
  - Secondary: `"Inter", system-ui, -apple-system, "Segoe UI", sans-serif`
  - Mono: `"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace`
- **GitHub note:** the README and other Markdown render in GitHub's own system font; custom fonts can't be loaded there. That's fine: this guide only defines the brand fonts. All branded artwork (cover, OG card, logos) has its text outlined to paths, so it looks identical everywhere.
- Licensing: Clash Display is distributed free by Fontshare (Indian Type Foundry); Inter and JetBrains Mono are open source (SIL OFL). Check the Clash Display license terms before embedding it in a website.

- **Typography exploration (not adopted):** an earlier exploration set two versions in an ElevenLabs-style pairing (Inter Display, Inter and Geist Mono; ElevenLabs' own display face, Waldenburg, is licensed). Those files are not shipped. Clash Display stays the brand font.

## 6. Shape, depth & motion

- **Rounded hexagons** are the signature shape (stage, pillars, shield, pipe). Corners are always softly rounded, never sharp.
- **Isometric stage:** a 3D indigo hex platform with four pillars (tiers 1–4). Light comes from the upper left; shadows fall lower right.
- **Negative space** is part of the design: keep generous margins (80 px on the 1280×640 cover) and one idea per area.
- **Motion** is a story, not decoration: an agent asks for a page, the SSRF guard checks it, the request escalates through the tiers, and the result comes back as Markdown, HTML or JSON. The cover loops seamlessly every 19.2 s. With `prefers-reduced-motion` it freezes on the final-stage frame (full logo, MD / HTML / JSON pills, agent success) instead of the solid-P first frame.

## 7. Assets

| File | Size | Purpose |
|---|---|---|
| `cover/pagehaul-cover.svg` | 1280×640 | Animated README cover — light mode (loops every 19.2 s; pauses on resolved hero frame under `prefers-reduced-motion`) |
| `og-card.png` | 1280×640 | GitHub social preview and link-preview image (light mode, under 1 MB). |
| `favicons/favicon.svg` | scalable | Modern browsers. Uses your exact mark, indigo on light and white on dark, switching automatically. |
| `favicons/favicon.ico` | 16 / 32 / 48 | Legacy browsers (indigo mark, transparent) |
| `favicons/favicon-16.png`, `-32.png`, `-48.png` | 16 / 32 / 48 | PNG fallbacks (indigo mark, transparent) |
| `favicons/apple-touch-icon.png` | 180×180 | iOS home screen (mark on white) |
| `favicons/icon-192.png`, `icon-512.png` | 192 / 512 | Web app manifest icons (mark on white) |
| `favicons/icon-maskable-512.png` | 512×512 | Maskable manifest icon with safe-zone padding |
| `favicons/site.webmanifest` | | Web app manifest |
| `logo/…` | | See section 3 |

**HTML head (docs site or landing page)**

```html
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#4C4CE0">
<meta property="og:title" content="pagehaul: open-source, self-hosted web scraper & crawler with an MCP server">
<meta property="og:description" content="Point it at a URL. Get clean Markdown your agent can actually use. No cloud, no API key, runs on a $5 VPS.">
<meta property="og:image" content="https://YOUR-DOMAIN/og-card.png">
<meta name="twitter:card" content="summary_large_image">
```

**README cover**

```md
<p align="center">
  <img src="assets/cover/pagehaul-cover.svg" alt="pagehaul: web scraper & crawler with 4-tier auto-escalation" width="100%">
</p>
```

**README logo that follows GitHub's light/dark theme**

```md
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo/pagehaul-lockup-dark.svg">
  <img src="assets/logo/pagehaul-lockup-light.svg" alt="pagehaul" width="320">
</picture>
```

**GitHub social preview:** Repository → Settings → Social preview → upload `og-card.png`.

Brand assets (name, logo, artwork) are reserved brand assets, not covered by the MIT License — see [TRADEMARKS.md](TRADEMARKS.md).
