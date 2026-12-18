# pagehaul — MCP server & CLI install guide (for AI agents)

Install pagehaul once, then use it as an MCP server in Claude Code, Cursor, or any MCP-compatible agent.

## 1. Install (zero-config, no account)

```bash
# Run directly without installing
npx -y pagehaul scrape https://example.com

# Or install globally
npm install -g pagehaul
```

Requires Node.js ≥ 24. Browser tiers (`balanced`, `heavy`) need Chromium/Firefox — run `pagehaul browser-install` once.

## 2. MCP server (stdio only)

Add to your MCP client config (Claude Code, Cursor, etc.):

```json
{
  "mcpServers": {
    "pagehaul": { "command": "npx", "args": ["-y", "-p", "pagehaul", "pagehaul-mcp"] }
  }
}
```

The MCP server runs over stdio only — no HTTP port, no network listener. Six tools are registered: `scrape`, `crawl`, `extract`, `map`, `watch`, `bulk_scrape`.

## 3. One-click installs

| Client | Install |
|--------|---------|
| VS Code | [Add pagehaul MCP](vscode://vscode.mcp/install?name=pagehaul&command=npx&args=%5B%22-y%22,%22-p%22,%22pagehaul%22,%22pagehaul-mcp%22%5D) |
| Cursor | [Add pagehaul MCP](cursor://mcp/install?name=pagehaul&command=npx&args=%5B%22-y%22,%22-p%22,%22pagehaul%22,%22pagehaul-mcp%22%5D) |

Or manually add the JSON config above to your client's MCP settings.

## 4. Defaults & safety

- SSRF-safe by default: every URL is validated before any network call; private IPs, cloud metadata, and redirect chains are blocked.
- robots.txt is respected by default.
- All URLs in logs and errors are redacted before they're written.
- Default tier: `auto` (HTTP first, browser only when the quality gate fails). Default format: Markdown.
- Default server bind: `127.0.0.1:7717` (never `0.0.0.0` without `--host`).

## 5. What pagehaul does NOT do

- No CAPTCHA-solving, no paywall/WAF/403/429 bypass, no stealth or impersonation.
- `PAGEHAUL_2CAPTCHA_KEY` / `PAGEHAUL_2CAPTCHA_URL` are accepted but have no effect — no CAPTCHA capability ships.

## 6. Commands

```bash
pagehaul scrape https://example.com
pagehaul crawl https://example.com --crawl-depth=2 --crawl-max-pages=10
pagehaul extract https://example.com --extract='title=h1|text'
pagehaul-mcp   # starts the MCP server over stdio
pagehaul doctor
```

## 7. More

- `docs/MCP.md` — full MCP server reference
- `SECURITY.md` — threat model and mitigations
- `CONTRIBUTING.md` — fork workflow, dev setup, PR checklist
