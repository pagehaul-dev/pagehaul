# OSS Launch & README Research — pagehaul "Show HN" Playbook

Research compiled for pagehaul's upcoming Hacker News "Show HN" launch.

---

## 1. Successful "Show HN" Posts for Dev Tools

### Title Patterns That Work

**Formula:** `Show HN: [Specific pain point] – [What you built]` (≤12 words)

| Pattern | Example | Points |
|---------|---------|--------|
| Pain + solution | "I built a tool to un-dumb Claude Code's CLI output" | 69 |
| Pain + solution (longer) | "A CLI that writes its own integration code" | 15 |
| Category description (weak) | "Open-source CLI to see your AI coding token usage" | 3 |

**What separates high-engagement from low:**
- **Name the exact frustration**, not the category. "Claude Code replaced useful output with 'Read 3 files'" (specific pain) beats "see your token usage" (generic benefit).
- **First person signals maker**, not marketer. "I built…" reads as a peer sharing work. "Open-source CLI to…" reads like a press release.
- **No branding in title.** HN skips anything that reads like an ad.
- **No asking for upvotes.** Instant community punishment.

**Recommended pagehaul title options:**
- `Show HN: Web scraper that runs on a $5 VPS or Android phone`
- `Show HN: 7-dependency web scraper with 4-tier auto-escalation for AI agents`
- `Show HN: Lightweight web scraper that fits on 2.7GB RAM`

### Post Body Structure

The 69-point post used this structure (~80 words):
1. **Problem** (1 sentence): The pain everyone feels but nobody has fixed
2. **Solution** (2 sentences): What the tool does, plain language
3. **Features** (3 bullets): Concrete, skimmable capabilities
4. **Barrier removal** (1 line): "100% local, no API keys needed"
5. **Feedback ask** (1 line): Specific question, not "what do you think?"

**Anti-patterns observed:**
- Multi-paragraph feature lists → readers skim past them
- Product Hunt / landing page links → HN wants GitHub
- "Feedback & a upvote is appreciated" → community punishment
- Corporate/press-release tone → instant disengagement

### Timing

| Factor | Optimal | Evidence |
|--------|---------|----------|
| Day | Monday–Tuesday | Onlook: Monday post hit front page, 1,000+ GitHub stars. Thursday "did significantly worse." |
| Time | 8:00–9:00 AM Eastern | Catches US East morning browse + early European afternoon |
| Email blast | 11:00 AM Eastern | After post has organic momentum |
| Avoid | Thu–Fri, weekends | 48–72h lifecycle; late posts die before Monday |

### Post-Launch Engagement

**First 2 hours (critical):**
- Reply to every comment promptly — early velocity determines front-page placement
- Have 2–3 trusted people ready to leave substantive early comments
- **Never send direct HN links** to supporters — HN silently discounts referred traffic. Share screenshots of feed position instead.

**Ongoing:**
- Short, thoughtful replies (2–3 sentences max). No walls of text.
- Don't be defensive. Critics who get pushback create ugly threads.
- Take shifts if you have a team — variety of voices keeps threads alive.

**Same-day amplification:**
- Cross-post to Twitter/X and LinkedIn with direct links (unlike HN, direct links work fine)
- Share HN ranking screenshots as social proof
- Multiple accounts liking/bookmarking on Twitter helps algorithmic reach

### Common Mistakes That Kill Posts

| Mistake | Effect |
|---------|--------|
| Asking for upvotes | Violates HN norms, instant downvotes |
| Press-release tone | HN rewards makers, not marketers |
| No clear pain point | Readers have no reason to care |
| Email-walling / gating | Explicitly against HN rules, instant downvotes |
| Sending direct links to supporters | HN silently discounts referred votes |
| Being combative in comments | Creates ugly threads, scares off neutral readers |
| Walls of text in comments | Readers disengage |
| Posting Thu–Fri | Cuts into 48–72h lifecycle |
| Linking to landing page instead of GitHub | HN expects source code or working demo |
| Same link twice | Titles go grey, signals repetition |
| Forcing signups/credit cards | HN wants zero-friction access |

---

## 2. README Best Practices for CLI Tools

### What the Top Tools Do

| Tool | Style | Badges | Hero | Install | Usage | Benchmarks |
|------|-------|--------|------|---------|-------|------------|
| **ripgrep** | Reference manual | 3 (utilitarian) | Screenshot | 20+ package managers | None inline (links to GUIDE.md) | 4 tables (centerpiece) |
| **bat** | Practical showcase | 3 (utilitarian) | Tagline + screenshots | ~15 package managers | Rich examples (7+ scenarios) | None |
| **fd** | Tutorial-first | 2 (minimal) | Animated screencast | 20+ package managers | Extensive (progressive complexity) | 1 benchmark |
| **HTTPie** | Marketing/brand | 10 (marketing) | Logo + GIF + story | Links to docs site | 4 short examples | None |

### Common Patterns

1. **One-line tagline** immediately after the H1 — what it is in ≤10 words
2. **Badges in first 3 lines** — CI, version, license at minimum
3. **Screenshot or GIF** above the fold — show, don't tell
4. **Install in 30 seconds** — one command, one code block, no reading required
5. **Features as bullet list**, not prose — skimmable
6. **Comparison table** — position against alternatives
7. **"Why X / Why not X"** section — honesty builds trust (ripgrep does this)
8. **Contributing / Security / License** — last 3 sections, always present

### Structural Template (synthesized from all 4)

```
# project-name
> One-line tagline (what it is + who it's for)

[badge row: version | CI | license | downloads]

<hero visual: screenshot, GIF, or demo>

## Quick Start
3 lines: install + run + see output

## Why [tool]
- Pain point solved
- 5-6 key differentiators as bullets
- Comparison table vs alternatives

## How It Works
Brief architecture explanation

## Installation
Package manager table (exhaustive)

## Usage
Copy-pasteable examples with real output

## Configuration
Options table

## For [Target Users]
Tailored sections (AI agents, server operators, etc.)

## Contributing
Link to CONTRIBUTING.md

## License
MIT
```

### What pagehaul's README Gets Right
- Badges (5 — good count, all relevant)
- Comparison table vs competitors
- 4-tier system explanation with resource table
- MCP server + HTTP API documentation
- Multi-platform install (curl, npm, npx)
- Feature table is comprehensive

### What pagehaul's README Should Improve
- **700 lines is too long.** Top tools are 300–500 lines. Consider splitting API Reference and detailed configuration into `docs/` files.
- **No visual hero.** Every top tool has a screenshot or GIF above the fold. A terminal demo showing the 4-tier escalation would be compelling.
- **API Reference is in README.** Move to `docs/API.md` — library users will find it; CLI users don't need it.
- **"Pagehaul Cloud — Coming Soon"** section is premature for an OSS launch. Remove or move to bottom.
- **Sponsors section** is empty. Add real sponsors or remove until you have them.
- **"Responsible Use"** is too vague. Either make it substantive or remove.

---

## 3. npm Package README Optimization

### What npmjs.com Displays

**Above the fold** (what users see without scrolling):
- Package name (h1)
- Short description (from `package.json` `description` field)
- Version, license, unpacked size, file count (auto-generated)
- Repository link, homepage (from `package.json`)
- Keywords (from `keywords` array)
- README.md rendered via GitHub's GFM API

**Key insight:** The `description` field in `package.json` is the single most important line for npmjs.com discoverability. It's what appears in search results and the package listing.

### Recommended `package.json` Optimization

```json
{
  "name": "pagehaul",
  "description": "Lightweight web scraper for AI agents — 4-tier auto-escalation, MCP server, runs on $5 VPS",
  "keywords": [
    "web-scraper", "scraper", "crawler", "web-crawler",
    "ai-agent", "mcp", "model-context-protocol",
    "cli", "markdown", "llm",
    "scraping", "headless", "chromium",
    "firecrawl", "playwright", "crawlee"
  ],
  "repository": "https://github.com/light-0x01/pagehaul",
  "homepage": "https://github.com/light-0x01/pagehaul#readme",
  "bugs": "https://github.com/light-0x01/pagehaul/issues"
}
```

### Dual-Platform README Rules

Since npm renders via GitHub's GFM API, the same README works on both. But:
- **No relative image paths** — use absolute URLs (`https://raw.githubusercontent.com/...`)
- **No GitHub-only features** — HTML comments, task lists won't render on npm
- **Large images/GIFs above the fold** — slow load on npmjs.com, no lazy loading
- **First paragraph should contain primary keywords** — appears in both GitHub search snippets and npm package listings

---

## 4. Launch Checklist Patterns

### Pre-Launch (1–2 weeks before)

- [ ] **README polished** — hero visual, one-liner install, comparison table, features
- [ ] **`package.json` optimized** — description, keywords, repository, homepage, bugs
- [ ] **GitHub repo ready** — About section (≤120 chars), 6+ topic tags, description
- [ ] **Community files** — CONTRIBUTING.md, SECURITY.md, CODE_OF_CONDUCT.md, LICENSE
- [ ] **npm package published** — install works, `npx pagehaul` works
- [ ] **Demo GIF or terminal recording** — shows real usage, not mockups
- [ ] **Test install on clean machine** — curl install, npm install, npx
- [ ] **Pre-seed stars** — ask 5–10 early users to star the repo before launch

### Launch Day

- [ ] **Monday or Tuesday, 8–9 AM Eastern**
- [ ] **Post to HN** — title: `Show HN: [pain] – [what you built]`
- [ ] **Post body** — 80–150 words: problem → solution → bullets → "open source, no API keys" → specific feedback ask
- [ ] **Link to GitHub**, not landing page
- [ ] **Have 2–3 people ready** to leave substantive comments in first hour
- [ ] **Cross-post to Twitter/X** — thread with demo GIF, link to GitHub
- [ ] **Cross-post to LinkedIn** — longer narrative, link to GitHub
- [ ] **Reply to every HN comment** within first 2 hours

### Post-Launch (24–72 hours)

- [ ] **Monitor HN thread** — reply fast, reply short, never defensive
- [ ] **Share HN ranking screenshots** on social media
- [ ] **Track GitHub stars** — screenshot milestones for social proof
- [ ] **Email blast** (11 AM Eastern) — unstyled, honest, ask how they found you
- [ ] **Set up Google Search Console** — catch branded search spike
- [ ] **Create GitHub Discussions** — funnel questions away from issues
- [ ] **Write blog post** — "How we built pagehaul" with technical deep-dive

### Post-Launch (1 week+)

- [ ] **Follow up on issues** — respond to every issue within 24h
- [ ] **Write THANKS.md** — credit early contributors
- [ ] **Submit to awesome lists** — awesome-cli-tools, awesome-selfhosted, etc.
- [ ] **Submit to newsletters** — TLDR, JavaScript Weekly, Node Weekly
- [ ] **Post to Reddit** — r/commandline, r/node, r/selfhosted
- [ ] **Post to dev.to / Hashnode** — technical blog post about the architecture

---

## 5. Documentation Site Patterns

### When a Docs Site Helps vs Hurts

**Helps when:**
- API surface is complex (>10 exported functions)
- Multiple user personas (CLI users, library users, server operators)
- You need search, versioning, or interactive examples
- The README exceeds 500 lines and users can't find what they need
- You're competing with tools that have docs sites (Firecrawl, Crawlee)

**Hurts when:**
- The tool is simple enough for a single README
- The docs site becomes stale (worse than no docs site)
- It adds maintenance burden for a solo maintainer
- The README is still the primary discovery surface

**pagehaul's current state:** You're at the graduation threshold. Your README is 700 lines with API reference, configuration, proxy docs, browser support, and features. The `docs/` directory already exists with ARCHITECTURE.md, FAQ.md, TROUBLESHOOTING.md, ADVANCED-USAGE.md, and CROSS-DEVICE.md.

### Recommended Approach for pagehaul

**Phase 1 (now):** Keep README as the landing page. Move detailed sections to `docs/`. Add `llms.txt` for AI discoverability.

**Phase 2 (when README hits 500+ lines of usage docs):** Mintlify or Docusaurus. Mintlify is AI-native, has a free tier, and can be launched in hours. Docusaurus is more flexible but more setup.

### How Competitors Structure Docs

**Firecrawl:**
- Main site: firecrawl.dev (marketing + waitlist)
- Docs: docs.firecrawl.dev (Mintlify)
- Structure: Quickstart → Features → API Reference → Self-host → Changelog
- README: Short, links to docs site

**Crawlee:**
- Docs: crawlee.dev (Docusaurus)
- Structure: Getting Started → Guides → API Reference → Examples → Migration
- README: Short, links to docs site

**Playwright:**
- Docs: playwright.dev (custom, Docusaurus-based)
- Structure: Getting Started → Guides → API Reference → Test Runner → CI
- README: Minimal, links to docs site

**Pattern:** All three use their README as a pointer to the docs site. The README has: tagline, badges, 3-line install, link to docs.

---

## 6. Community Health Files

### Minimum Set (what GitHub recommends)

| File | Required? | Purpose | pagehaul Status |
|------|-----------|---------|-----------------|
| **LICENSE** | Effectively mandatory | Legal right to use | ✅ MIT |
| **CODE_OF_CONDUCT.md** | Recommended | Community standards | ✅ Exists |
| **CONTRIBUTING.md** | Recommended | How to contribute | ✅ Exists |
| **SECURITY.md** | Recommended | Vulnerability reporting | ✅ Exists |
| **CHANGELOG.md** | Best practice | Version history | ✅ Exists |

### Additional Files GitHub Recognizes

| File | Purpose | pagehaul Status |
|------|---------|-----------------|
| **SUPPORT.md** | Where to get help | ❌ Missing |
| **FUNDING.yml** | Sponsor button | ❌ Missing (has sponsor section in README) |
| **Issue templates** | Standardized bug reports | ❌ Missing |
| **PR templates** | Standardized pull requests | ❌ Missing |
| **Discussion forms** | Structured Q&A | ❌ Missing |

### Recommended Additions Before Launch

1. **`.github/FUNDING.yml`** — Enables "Sponsor" button on GitHub. Even empty, it signals you're thinking about sustainability.
2. **`.github/ISSUE_TEMPLATE/bug_report.md`** — Reduces low-quality issues. Include: OS, Node version, pagehaul version, command run, expected vs actual output.
3. **`.github/ISSUE_TEMPLATE/feature_request.md`** — Channels feature ideas constructively.
4. **`.github/PULL_REQUEST_TEMPLATE.md`** — Checklist for contributors: tests pass, docs updated, no secrets.
5. **SUPPORT.md** — Directs people to GitHub Discussions for questions, Issues for bugs.

---

## 7. SEO / Discoverability

### GitHub Repository Optimization

| Element | Optimal | pagehaul Current |
|---------|---------|------------------|
| **Repo name** | Descriptive + keyword (`pagehaul`) | ✅ Good — short, memorable |
| **About (description)** | ≤120 chars, primary keyword first | ⚠️ Check — should be "Lightweight web scraper for AI agents — 4-tier auto-escalation, MCP server, runs on $5 VPS" |
| **Topics** | 6+ tags, single words preferred | ⚠️ Need to verify — should include: `web-scraper`, `cli`, `ai-agent`, `mcp`, `markdown`, `llm`, `crawler`, `headless`, `nodejs`, `chromium` |
| **README first paragraph** | Primary keywords in first sentence | ✅ Good |
| **Website** | Points to docs or GitHub | ⚠️ Should point to `github.com/light-0x01/pagehaul` |

### GitHub Topics Strategy

Use all 20 topic slots. Mix:
- **Purpose:** `web-scraper`, `scraper`, `crawler`, `web-crawler`, `scraping`
- **Tech:** `nodejs`, `javascript`, `cli`, `chromium`, `playwright`
- **Use case:** `ai-agent`, `mcp`, `llm`, `markdown`, `data-extraction`
- **Competitors:** `firecrawl`, `crawlee`, `playwright` (captures their search traffic)

### npm Search Optimization

| Element | Action |
|---------|--------|
| **`description`** | "Lightweight web scraper for AI agents — 4-tier auto-escalation, MCP server, runs on $5 VPS" |
| **`keywords`** | 15–20 keywords covering purpose, tech, use case, competitors |
| **`repository`** | Full GitHub URL |
| **`homepage`** | GitHub README URL |
| **`bugs`** | GitHub issues URL |
| **`engines`** | Specify Node.js version requirement |

### Google / Web Discoverability

- **GitHub repo name** includes primary keyword → ranks for "pagehaul web scraper"
- **npm package name** includes primary keyword → ranks for "pagehaul npm"
- **README first paragraph** → appears in GitHub search snippets
- **Blog posts** → long-tail keywords ("how to build a web scraper for AI agents")
- **`llms.txt`** → AI discoverability (Claude, ChatGPT can reference your tool)
- **awesome-list submissions** → backlinks + GitHub traffic

### Badge Recommendations for pagehaul

Current badges (5): CI, npm version, license, downloads, coverage.

**Add:**
- Node.js version requirement
- Bundle size (bundlephobia)
- GitHub stars (social proof, grows over time)

**Remove or reconsider:**
- Coverage badge — signals quality but can be misleading. Keep if >90%.

---

## 8. Specific Recommendations for pagehaul

### README Rewrite Strategy

**Target:** 400–500 lines (down from 700). Move detailed content to `docs/`.

**Proposed structure:**

```markdown
# pagehaul
> Lightweight web scraper for AI agents — runs on a $5 VPS or Android phone.

[badges: npm | CI | license | downloads | coverage]

[HERO: Terminal GIF showing 4-tier escalation — ultralight → balanced]

## Quick Start
npx pagehaul scrape https://example.com
(3 lines, one code block, output example)

## Why pagehaul
- 7 dependencies, ~10-50MB idle RAM
- 4-tier auto-escalation (HTTP → browser, as needed)
- Built-in MCP server for AI agents
- Runs on Linux, macOS, Termux/Android
- Clean Markdown output, LLM-ready
- Private — no API keys, no cloud, no data leaves your machine

## Comparison
[Keep existing comparison table — it's strong]

## How It Works
[Keep tier table — it's compelling]

## Installation
[Keep npm + curl options, compact format]

## Usage
[Top 5 most common commands — move rest to docs]

## For AI Agents
[Keep MCP + HTTP server sections — this is the differentiator]

## Configuration
[Link to docs/CONFIG.md — move detailed config out]

## Contributing
[Link to CONTRIBUTING.md]

## License
MIT
```

### Sections to Move to `docs/`

| Section | Target File | Lines Saved |
|---------|-------------|-------------|
| API Reference (16 exports) | `docs/API.md` | ~100 lines |
| Configuration (full table + examples) | `docs/CONFIG.md` | ~50 lines |
| Proxy Support | `docs/PROXY.md` | ~40 lines |
| Browser Support | `docs/BROWSERS.md` | ~30 lines |
| Features (full table) | `docs/FEATURES.md` | ~60 lines |
| Project Structure | `docs/ARCHITECTURE.md` (merge) | ~40 lines |
| Deploy Anywhere | `docs/DEPLOY.md` | ~30 lines |
| **Total recovered** | | **~350 lines** |

### Hero Visual

**Priority 1:** Terminal GIF showing real pagehaul output — the 4-tier escalation in action. Record with `asciinema` or `vhs`.

**Priority 2:** Comparison screenshot — pagehaul vs Firecrawl output side by side.

**Priority 3:** Architecture diagram — the tier engine flow.

### `llms.txt` for AI Discoverability

Create a `llms.txt` file at the repo root:

```
# pagehaul

> Lightweight web scraper for AI agents and servers. 4-tier auto-escalation (ultralight→light→balanced→heavy), LLM-friendly Markdown/HTML/JSON output. Runs on $5 VPS, laptop, or Android/Termux. 7 runtime npm dependencies, ~10-50MB idle RAM. MIT license.

## Quick Start
npm install -g pagehaul
pagehaul scrape https://example.com

## Key Features
- 4-tier auto-escalation: ultralight (TLS fingerprint) → light (fetch) → balanced (Chromium+stealth) → heavy (Chromium full)
- MCP server built-in: scrape, crawl, extract, map tools
- Clean Markdown output via Mozilla Readability + Turndown
- SSRF protection on all URLs
- Runs on 2.7GB RAM minimum
- Proxy rotation, CAPTCHA detection, stealth evasion

## API
16 exports: scrapeUrl, crawl, autoEscalate, formatOutput, fetchAndExtract, extractStructured, parseExtractSpec, validateUrl, redactUrl, stripUrlCredentials, validatePath, clearDnsCache, fetchSitemap, detectWaf, getRetryCount, VERSION

## Docs
- [Architecture](docs/ARCHITECTURE.md)
- [API Reference](docs/API.md)
- [Configuration](docs/CONFIG.md)
- [FAQ](docs/FAQ.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
```

### GitHub "About" Section

**Current:** Check what it says
**Recommended:** `Lightweight web scraper for AI agents — 4-tier auto-escalation, MCP server, runs on $5 VPS`

**Topics to add:**
`web-scraper`, `cli`, `ai-agent`, `mcp`, `markdown`, `llm`, `crawler`, `headless`, `nodejs`, `chromium`, `scraping`, `data-extraction`, `firecrawl`, `playwright`, `crawlee`

---

## 9. Launch Day Script

### Show HN Post (copy-paste ready)

**Title:**
```
Show HN: Web scraper that runs on a $5 VPS or Android phone
```

**Body:**
```
I built pagehaul because every web scraper I tried was either a cloud API
I didn't trust with my data, or a 50-dependency beast that needed 4GB RAM.

pagehaul is a 7-dependency CLI that scrapes any page with clean Markdown
output. It auto-escalates through 4 tiers (HTTP → browser) and stops at
the first one that works. Runs on a $5 VPS, your laptop, or Termux on
Android.

What it does:
- Scrape → clean Markdown/HTML/JSON output
- Crawl → BFS with depth control, checkpoints, mixed-mode routing
- Extract → structured data via CSS selectors
- MCP server → native tool for Claude, Cline, Codex, Windsurf

Key differences from Firecrawl/Crawlee:
- 7 npm deps vs 14+ (Crawlee) or cloud API (Firecrawl)
- 2.7GB RAM minimum — fits on cheapest VPS
- MIT license, no account needed, no data leaves your machine
- Built-in MCP server (no separate integration)

npx pagehaul scrape https://example.com

Would love feedback on: does the 4-tier auto-escalation make sense, or
should users always pick a tier explicitly?
```

### Twitter/X Thread (same day)

**Tweet 1:**
```
Just launched pagehaul on HN — a web scraper that runs on a $5 VPS or Android phone.

7 dependencies. 2.7GB RAM. MIT license. No API keys.

It auto-escalates through 4 tiers (HTTP → browser) and stops at the first one that works.

🧵
```

**Tweet 2:**
```
Why I built it:

Every scraper was either:
- A cloud API (trust issue)
- A 50-dep beast (4GB RAM minimum)
- Missing MCP server (no AI agent integration)

pagehaul fixes all three.
```

**Tweet 3:**
```
Quick start:

npx pagehaul scrape https://example.com

Or install globally:
npm install -g pagehaul

That's it. Clean Markdown output, ready for LLMs.
```

**Tweet 4:**
```
Features:
• 4-tier auto-escalation (ultralight → heavy)
• MCP server (4 tools: scrape, crawl, extract, map)
• BFS crawling with checkpoints
• CSS selector extraction
• Proxy rotation, CAPTCHA detection
• Runs on Linux, macOS, Termux/Android

GitHub: https://github.com/light-0x01/pagehaul
```

---

## 10. Summary: Top 10 Actions Before Launch

| Priority | Action | Impact |
|----------|--------|--------|
| 1 | Record terminal GIF (4-tier escalation demo) | Visual proof > words |
| 2 | Trim README to 400–500 lines, move details to docs/ | Faster scanning, lower bounce |
| 3 | Optimize `package.json` description + keywords | npm discoverability |
| 4 | Set GitHub About section + 15+ topic tags | GitHub search ranking |
| 5 | Add `.github/ISSUE_TEMPLATE/` + `FUNDING.yml` | Professional appearance |
| 6 | Create `llms.txt` | AI agent discoverability |
| 7 | Test `npx pagehaul` on clean machine | Zero-friction install |
| 8 | Pre-seed 5–10 GitHub stars from early users | Social proof at launch |
| 9 | Prepare HN post body (80–150 words) | Launch day execution |
| 10 | Schedule for Monday 8–9 AM Eastern | Maximum visibility window |
