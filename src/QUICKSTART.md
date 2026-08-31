# Quick Start — pagehaul

10 steps from zero to your first scrape. Works on Linux, macOS, and Android/Termux.

## Step 1: Install the runtime

pagehaul needs Node.js (the program that runs pagehaul).

```bash
# Linux/macOS — use your package manager
# Termux:
pkg install nodejs -y
```

## Step 2: Download pagehaul

```bash
curl -fsSL https://raw.githubusercontent.com/pagehaul-dev/pagehaul/main/install.sh | bash
```

On Termux, you'll see a menu asking to choose between **full** (all features, needs a browser) and **lite** (HTTP-only, smaller). On Linux/macOS, the installer detects your existing browser automatically.

## Step 3: Activate the command (Termux only)

```bash
source ~/.bashrc
```

On Linux/macOS, the `pagehaul` command is available immediately after install.

## Step 4: Your first scrape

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

## Step 5: Save the result to a file

Add `--out=page.md` to save the output to a file instead of printing it:

```bash
pagehaul scrape https://example.com --out=page.md
```

You'll see a message like `[saved to: page.md]`.

## Step 6: Read the file you saved

Open the file you just created:

```bash
cat page.md
```

You'll see the same content as Step 4, now stored in a file you can share or import into your AI agent.

## Step 7: Try a real website

Let's scrape a site with actual content:

```bash
pagehaul scrape https://news.ycombinator.com
```

You'll see the front page of Hacker News as clean Markdown — titles, links, everything your LLM needs.

## Step 8: Get JSON instead of Markdown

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

## Step 9: Start the HTTP server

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

## Step 10: Call the server from another terminal

In your second terminal, run:

```bash
curl "http://localhost:7717/scrape?url=https://example.com"
```

You'll see:

```json
{"ok":true,"tier":"ultralight","format":"markdown","content":"# Example Domain\n\n..."}
```

Your AI agent can now call this same URL to scrape any website — no command-line knowledge needed. Just `GET http://localhost:7717/scrape?url=<whatever>`.

---

## What's Next?

- **Learn about tiers**: `pagehaul scrape https://example.com --tier=ultralight` (fastest) vs `--tier=heavy` (most thorough)
- **Choose a browser**: `pagehaul scrape https://example.com --browser=firefox` (lighter on RAM)
- **Scrape a list of URLs**: save them to a file, then `pagehaul scrape --batch urls.txt`
- **Connect your agent**: see [ADVANCED-USAGE.md](../docs/ADVANCED-USAGE.md) for Hermes, Claude Code, and OpenAI integration examples
- **Something wrong?**: see [TROUBLESHOOTING.md](../docs/TROUBLESHOOTING.md)
