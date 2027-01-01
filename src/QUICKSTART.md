<!-- GENERATED from QUICKSTART.md — do not edit. Edit the root file, then run: node scripts/sync-shipped-docs.mjs -->
# Quick Start — pagehaul

10 steps from zero to your first scrape with pagehaul, a self-hosted web scraper & crawler CLI with a built-in MCP server for AI agents. Works on Linux, macOS, Android/Termux, and Windows (CI-tested, best-effort).

## Step 1: Install the runtime

pagehaul needs Node.js (the program that runs pagehaul).

```bash
# Linux/macOS — use your package manager
# Termux:
pkg install nodejs -y
```

## Step 2: Install pagehaul

```bash
npm install -g pagehaul
```

On Termux, use `pkg install nodejs -y` first if you haven't already.

The HTTP tiers (`ultralight`, `light`) need nothing else. The browser tiers (`balanced`, `heavy`) need a browser — run `pagehaul browser-install` once, or point `--browser` at a system Chrome/Firefox.

## Step 3: Your first scrape

Type this. You'll get the page content as clean text, right in your terminal:

```bash
pagehaul scrape https://example.com
```

You'll see something like:

```
# Example Domain

This domain is for use in illustrative examples in documents. You may use this
domain in literature without prior coordination or asking for permission.

---

## Links

- [More information...](https://www.iana.org/domains/example)
```

That's it. You just scraped a website from your phone.

## Step 4: Save the result to a file

Add `--out=page.md` to save the output to a file instead of printing it:

```bash
pagehaul scrape https://example.com --out=page.md
```

You'll see a message like `[saved to: page.md]`.

## Step 5: Read the file you saved

Open the file you just created:

```bash
cat page.md
```

You'll see the same content as Step 3, now stored in a file you can share or import into your AI agent.

## Step 6: Try a real website

Let's scrape a site with actual content:

```bash
pagehaul scrape https://news.ycombinator.com
```

You'll see the front page of Hacker News as clean Markdown — titles, links, everything your LLM needs.

## Step 7: Get JSON instead of Markdown

Some AI tools prefer structured JSON. Add `--format=json`:

```bash
pagehaul scrape https://example.com --format=json
```

You'll see:

```json
{
  "url": "https://example.com",
  "title": "Example Domain",
  "content": "This domain is for use...",
  "excerpt": "This domain is for use...",
  "htmlLength": 1256,
  "textLength": 125,
  "linkCount": 1,
  "links": [...]
}
```

## Step 8: Start the HTTP server

For AI agents that talk over HTTP instead of the terminal. This starts a local server:

```bash
pagehaul serve
```

You'll see:

```
pagehaul server listening on http://localhost:7717
  GET http://localhost:7717/scrape?url=<url>
  GET http://localhost:7717/health
  Ctrl+C to stop
```

Leave this terminal open. Open a second terminal tab for the next step.

## Step 9: Call the server from another terminal

In your second terminal, run:

```bash
curl "http://localhost:7717/scrape?url=https://example.com"
```

You'll see:

```json
{"ok":true,"tier":"ultralight","format":"markdown","content":"# Example Domain\n\n..."}
```

Your AI agent can now call this same URL to scrape any website — no command-line knowledge needed. Just `GET http://localhost:7717/scrape?url=<whatever>`.

## Step 10: Connect pagehaul to your AI agent via MCP

pagehaul includes a built-in MCP server that runs over stdio — no HTTP port needed. Add it to your Claude Code or Cursor config:

```json
{
  "mcpServers": {
    "pagehaul": { "command": "npx", "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"] }
  }
}
```

Your agent can now scrape any website through the 6 MCP tools (scrape, crawl, extract, map, watch, bulk_scrape) — no command-line knowledge needed.

---

## What's Next?

- **Crawl a whole site**: `pagehaul crawl https://example.com --crawl-depth=2 --crawl-max-pages=10` — best-first crawl with depth/page caps, same-domain scoping, checkpoint/resume, streaming JSONL output
- **Learn about tiers**: `pagehaul scrape https://example.com --tier=ultralight` (fastest) vs `--tier=heavy` (most thorough)
- **Choose a browser**: `pagehaul scrape https://example.com --browser=firefox` (lighter on RAM)
- **Scrape a list of URLs**: save them to a file, then `pagehaul scrape --batch urls.txt`
- **Diagnose tier decisions**: `pagehaul diagnose https://example.com` — dry-run tier simulation, circuit breaker, warm pool, and strategy advisor snapshot (use `--format=json` for machine-readable output)
- **Check server health**: `GET http://localhost:7717/health` — shallow liveness probe; add `?deep=true` for DNS + memory checks
- **Read server metrics**: `GET http://localhost:7717/metrics` — Prometheus-format scrape targets, tier escalations, errors, latency histograms (add `?format=json` for JSON)
- **Connect your agent**: see [ADVANCED-USAGE.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/ADVANCED-USAGE.md) for Hermes, Claude Code, and OpenAI integration examples
- **Pricing & license**: free, MIT, no paid tier — no API keys, no cloud bill.
- **Something wrong?**: see [TROUBLESHOOTING.md](https://github.com/pagehaul-dev/pagehaul/blob/main/docs/TROUBLESHOOTING.md)
