# pagehaul Brand Guidelines

## Palette

| Role | Light | Dark | Hex |
|------|-------|------|-----|
| Primary | Indigo | White | `#4C4CE0` / `#FFFFFF` |
| Facet | Periwinkle | Periwinkle | `#A5A8FF` |
| Accent (motion only) | Teal | Teal | `#34D8AE` |
| Background | White | Deep navy | `#FFFFFF` / `#0F0B2E` |
| Surface | Mist | Mid navy | `#F9FAFF` / `#1A1247` |
| Ink | Indigo | White | `#4C4CE0` / `#FFFFFF` |

The light-mode cover is indigo on white. Teal is reserved for motion
facets — the hoop and shield accents that activate during the cover
animation — never as a static fill.

## Typography

**Font stack:** `Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`

| Use | Weight | Size | Tracking |
|-----|--------|------|----------|
| Wordmark | 600 | 40px | -1.2px |
| Display / H1 | 700 | 64px | -2px |
| Tagline | 400 | 28px | 0 |
| Body | 400 | 16px | 0 |
| Code | 400 | 14px | 0 |

## Logo

- **Mark only:** `pagehaul-logo-light.svg` / `pagehaul-logo-dark.svg`
- **Wordmark lockup:** `pagehaul-logo-wordmark-light.svg` / `pagehaul-logo-wordmark-dark.svg`
- **Favicon:** `favicon.svg` (512px master, indigo mark on white; export 16/32/180/512 PNG + `.ico`)
- **Clearspace:** 1× mark width on all sides
- **Min size:** 24px (mark), 80px (wordmark)

The mark is the official indigo/periwinkle glyph. Do not redraw or
recolor it; the favicon and OG card reuse the same paths as the logo.

## Cover

- **README cover:** `cover/pagehaul-readme-cover.svg` (1280×640, animated, indigo on white)
- **OG / social card:** `og-card.svg` (1200×630 — static; convert to PNG for GitHub social preview)

## Usage

- Light mode: indigo mark + indigo wordmark on white/mist background
- Dark mode: white mark + periwinkle facet + white text on deep navy
- Teal accent reserved for motion facets (hoop/shield activation), link underlines, and call-to-action highlights — never a static fill
- Never place the mark on a busy background without the navy surface plate