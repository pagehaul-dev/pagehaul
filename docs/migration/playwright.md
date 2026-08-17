# Migrating from Playwright to pagehaul

> **Migration difficulty: Easy** — pagehaul wraps Playwright under the hood; you trade control for simplicity.

> **Who this is for:** Developers using Playwright for web scraping who are tired of writing boilerplate browser automation code for every scraping task.
>
> **SEO targets:** pagehaul vs Playwright, Playwright scraping alternative, headless browser scraping without boilerplate

## Why Switch?

| Dimension | Playwright | pagehaul |
|-----------|-----------|----------|
| **Purpose** | Browser automation framework | Web scraping CLI + MCP server |
| **Stars** | 94k | Growing — early stage |
| **Idle RAM** | 200MB+ (always launches browser) | 10-50MB (HTTP tiers skip browser) |
| **Boilerplate** | High — launch browser, create context, navigate, extract | Zero — `pagehaul scrape <url>` |
| **SSRF protection** | None | Full |
| **MCP server** | 14 tools (separate package) | 4 tools (built-in) |
| **JS rendering** | Always | Only when quality gate fails |
| **License** | Apache-2.0 | MIT |

**Playwright still wins at:** Full browser control (click, type, fill forms, file upload), testing framework (page testing, visual regression), multi-browser support (Chromium/Firefox/WebKit), PDF generation, screenshots/traces, video recording, network interception, and the most mature browser automation ecosystem (52M monthly npm downloads).

## Feature Mapping

| Playwright Operation | pagehaul Equivalent | Notes |
|---------------------|-------------------|-------|
| `page.goto(url)` | `pagehaul scrape <url>` | pagehaul handles navigation, SSL, redirects |
| `page.content()` | `--format=html` | Raw HTML output |
| `page.innerText()` | `--format=markdown` | Readability-extracted text |
| `page.evaluate(fn)` | `--extract='field=selector|attr'` | CSS selectors, not arbitrary JS |
| `page.waitForSelector()` | `--tier=balanced` | Quality gate waits for content |
| `browser.newContext()` | `--session=<name>` | Persistent cookies across runs |
| `page.screenshot()` | `--screenshot` (browser tiers only) | Full-page PNG |
| `page.route()` (intercept) | `--proxy=<url>` | Proxy only, no request interception |
| `page.click()` / `page.fill()` | Not available | pagehaul doesn't do interaction |

## Installation

**Playwright:**
```bash
npm init -y
npm install playwright
npx playwright install  # Downloads Chromium + Firefox + WebKit (~500MB)
# Also requires: Python/Java/.NET for language bindings
```

**pagehaul:**
```bash
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install-verified.sh | bash
# Or from source:
git clone https://github.com/pagehaul-dev/pagehaul.git
cd pagehaul/src && npm install && npm link
# Browser auto-installs on first tier escalation (Chromium only, ~200MB)
```

## Side-by-Side Code Examples

### Scrape a page's content

**Playwright:**
```javascript
import { chromium } from 'playwright'

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
await page.goto('https://example.com')

// Wait for content
await page.waitForSelector('article')

// Extract text
const title = await page.textContent('h1')
const body = await page.textContent('article')

console.log(JSON.stringify({ title, body }))
await browser.close()
```

**pagehaul:**
```bash
pagehaul scrape https://example.com
# Auto-tier: tries HTTP first, escalates to browser only if needed
# Clean Markdown output, no browser code required
```

### Scrape with structured extraction

**Playwright:**
```javascript
import { chromium } from 'playwright'

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
await page.goto('https://news.example.com')

const articles = await page.$$eval('article', (els) =>
  els.map(el => ({
    title: el.querySelector('h2')?.textContent?.trim(),
    summary: el.querySelector('p')?.textContent?.trim(),
    link: el.querySelector('a')?.href,
  }))
)

console.log(JSON.stringify(articles, null, 2))
await browser.close()
```

**pagehaul:**
```bash
pagehaul extract https://news.example.com \
  --extract='title=article h2|text, summary=article p|text, link=article a|href'
```

### Crawl a site

**Playwright (manual BFS):**
```javascript
import { chromium } from 'playwright'

const visited = new Set()
const queue = ['https://docs.example.com']
const results = []

const browser = await chromium.launch({ headless: true })

while (queue.length > 0 && results.length < 10) {
  const url = queue.shift()
  if (visited.has(url)) continue
  visited.add(url)

  const page = await browser.newPage()
  await page.goto(url)

  const content = await page.textContent('body')
  results.push({ url, content })

  const links = await page.$$eval('a[href]', els =>
    els.map(el => new URL(el.href, url).href)
  )
  for (const link of links) {
    if (!visited.has(link) && link.startsWith('https://docs.example.com')) {
      queue.push(link)
    }
  }
  await page.close()
}
await browser.close()
```

**pagehaul:**
```bash
pagehaul crawl https://docs.example.com --crawl-depth=2 --crawl-max-pages=10
# BFS with SSRF protection, same-domain scoping, JSONL output
# No browser management code needed
```

### MCP integration with AI agents

**Playwright (separate MCP server):**
```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["@anthropic-ai/mcp-server-playwright"]
    }
  }
}
// 14 tools, general-purpose browser automation
```

**pagehaul:**
```json
{
  "mcpServers": {
    "pagehaul": {
      "command": "npx",
      "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"]
    }
  }
}
// 4 tools, purpose-built for scraping with outputSchema
```

## What You Lose

Be honest — Playwright is a far more capable tool:

1. **Form interaction** — Playwright can fill forms, click buttons, upload files. pagehaul can't interact with pages at all.
2. **Multi-browser testing** — Playwright supports Chromium, Firefox, and WebKit with cross-browser testing. pagehaul uses Chromium (with Firefox as fallback only).
3. **Testing framework** — Playwright has assertions, fixtures, parallel execution, HTML reporters. pagehaul is not a testing tool.
4. **PDF generation** — `page.pdf()` produces PDFs. pagehaul doesn't.
5. **Video recording** — Playwright records video traces. pagehaul doesn't.
6. **Network interception** — `page.route()` lets you mock/modify requests. pagehaul only supports proxy routing.
7. **Full programmatic control** — Playwright gives you pixel-level browser control. pagehaul abstracts it away.
8. **52M monthly downloads** — Playwright's ecosystem is massive. pagehaul's is nascent.

## Migration Steps

1. **Identify your Playwright scraping patterns.** Grep for `page.goto`, `page.$$eval`, `page.textContent` — these are the candidates for pagehaul.

2. **Replace simple fetch + extract.** If your Playwright code does: launch → goto → extract text/HTML → close, replace with `pagehaul scrape <url>`. You'll save 20-50 lines of boilerplate per scrape.

3. **Replace CSS extraction.** Map `page.$$eval('selector', fn)` to `pagehaul extract --extract='field=selector|attr'`. Note: pagehaul can't execute arbitrary JS in selectors — only attribute/text extraction.

4. **Replace BFS crawls.** If you've hand-rolled a crawl loop, replace with `pagehaul crawl`. You get SSRF protection, robots.txt respect, and same-domain scoping for free.

5. **Keep Playwright for interaction.** pagehaul doesn't replace Playwright for form filling, clicking, or testing. Use both: pagehaul for bulk scraping, Playwright for interactive tasks.

6. **Leverage auto-tier.** Your Playwright code always launches a browser. pagehaul's HTTP tiers handle 70-80% of pages without a browser — faster and lighter.

7. **Test quality.** Compare pagehaul's Markdown output against your Playwright-extracted content. For most pages, Readability extraction is comparable to `page.textContent('article')`.

8. **Keep Playwright in your stack.** The honest migration: use pagehaul for scraping, keep Playwright for everything else. They're complementary, not replacements.
