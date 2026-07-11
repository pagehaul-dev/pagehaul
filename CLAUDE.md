# CLAUDE.md — pagehaul

## Identity

Lightweight web scraper CLI for AI agents and servers. 4-tier auto-escalation (ultralight→light→balanced→heavy), LLM-friendly Markdown/HTML/JSON output. Runs on $5 VPS, laptop, or Android/Termux (2.7GB RAM min). 8 npm dependencies, ~10-50MB idle RAM. MIT license.

## Architecture

Three entry points sharing one pipeline: CLI (`scrape.mjs`), HTTP (`serve.mjs`), MCP (`lib/mcp.mjs`). Business logic lives in `src/lib/`. Entry points dispatch to the shared tier engine. Config: CLI flags > `scrape.config.json` > `~/.scrape/config.json` > defaults.

```
CLI: scrape.sh → scrape.mjs → engine.mjs → [Tier 0..3] → format.mjs → stdout
HTTP: serve.mjs → [/scrape|/crawl|/extract|/health] → shared pipeline
MCP: lib/mcp.mjs → JSON-RPC 2.0 over stdio → tools/call → shared pipeline
```

## Hard Rules

- **SSRF**: All URL validation through `src/lib/ssrf.mjs`. Never bypass.
- **XSS**: HTML output MUST use DOMPurify. `cleanHtml` is defense-in-depth only.
- **No eval**: No `eval`, `Function`, or dynamic code execution.
- **Server bind**: Default 127.0.0.1. Never 0.0.0.0 without `--host`.
- **Memory**: 2.7GB RAM budget. No feature is worth OOM.
- **Deps**: No new npm dependencies without justification.
- **Secrets**: No secrets in code — env vars only. Proxy credentials never in logs.
- **URL redaction**: All URLs in logs and error messages MUST use `redactUrl` from `src/lib/ssrf.mjs`. Never log raw URLs — they may contain API keys, tokens, or PII in query strings or userinfo.
- **SPDX headers**: Every new source file MUST include `// SPDX-License-Identifier: MIT` as its first line. All existing source files already have this header.

## Commands

```bash
cd src && npm test                    # Lint + format + 510+ unit tests
cd src && npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs
cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore
node src/scrape.mjs https://httpbin.org/html --tier=ultralight  # Smoke test
```

## Critical Gotchas
- `happy-dom` replaces jsdom — DOMPurify `<script>` strip doesn't work with it. cheerio `cleanHtml` strips `<script>, <style>, <noscript>, <iframe>, <object>, <embed>` tags plus `on*` handlers and `javascript:` URIs.
- `--no-sandbox` is mandatory on Android/Termux (no workaround).
- rebrowser-patches: **Chromium only.** Applying to Firefox crashes.
- MCP server runs over **stdio only** — no HTTP port, no network listener.
- impit proxy fallback: retry without proxy on failure (dual try/catch). Errors throw original proxy error.
- SSRF validation runs on **every** link before BFS queue entry AND filters blocked URLs from yielded links.
- **redactUrl** lives in `ssrf.mjs`, not locally. All entry points import it from there. Never define ad-hoc URL redaction in entry points.
- **Retry counts**: HTTP tiers (ultralight/light) get 2 retries (fast, cheap). Browser tiers (balanced/heavy) get 1 retry (each launches Chromium ~200MB). WARNING: `serve.mjs` still uses HTTP=1, browser=2 — the old pattern from before the alignment fix.
- **pagehaul.mjs** now imports `{ main }` from `scrape.mjs` and calls it directly (no longer a bare side-effect import). Provides proper error catching and `process.exit(1)`.
- **Mock registry** (`src/tests/mock-registry.mjs`) replaces `mock.module` removed in Node.js 24. Source modules call `getMock` at call time (not import time) — mock values must be registered BEFORE the source module is imported in tests. `engine.mjs` uses a `Proxy` on `TIER_FETCH` for mock-aware tier lookup; `extract.mjs` uses a `_realExtractStructured` private function wrapped by public `extractStructured` with mock check. New modules needing testability should follow the same call-time mock check pattern.

## References

- `AGENTS.md` — full architecture, all commands, key files, development practices, emergency protocols, testing coverage, all gotchas
- `SECURITY.md` — threat model and mitigations
- `TESTING.md` — full test matrix
- `CONTRIBUTING.md` — fork workflow, dev setup, PR checklist, release process
- `THIRD_PARTY_LICENSES.md` — third-party dependency licenses (Apache-2.0 attributions)