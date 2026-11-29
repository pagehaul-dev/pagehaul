# Migrating to pagehaul 0.2

This guide covers breaking changes when upgrading from pagehaul 0.1 to 0.2.

## Removed CLI Flags

The following deprecated flags have been removed. Use the subcommand equivalents instead.

### `--crawl` → `pagehaul crawl`

```bash
# Before (0.x)
pagehaul --crawl https://example.com

# After (0.2)
pagehaul crawl https://example.com
```

### `--extract` → `pagehaul extract`

```bash
# Before (0.x)
pagehaul --extract 'title=h1|text' https://example.com

# After (0.2)
pagehaul extract https://example.com --extract='title=h1|text'
```

### `--sitemap` → `pagehaul map`

```bash
# Before (0.x)
pagehaul --sitemap https://example.com/sitemap.xml

# After (0.2)
pagehaul map https://example.com/sitemap.xml
```

### `--block-webrtc` → removed (always enabled)

WebRTC blocking is always enabled. The flag never existed — any tooling passing it should drop it.

```bash
# Before (0.x)
pagehaul --block-webrtc https://example.com

# After (0.2)
pagehaul https://example.com
```

## Other Breaking Changes

None beyond the removals above. See CHANGELOG.md for updates.

## Config File

`scrape.config.json` is unchanged. All documented keys remain valid.

## Environment Variables

All environment variables remain valid. See [CONFIGURATION.md](./CONFIGURATION.md) for the full list.

## MCP Protocol

The MCP protocol version (`2026-07-28`) is unchanged. Tool names, schemas, and response envelopes are stable.

## Migrating from 0.2 to 0.3 (unreleased)

pagehaul 0.3.0 is unreleased; the changes below are tracked in `CHANGELOG.md` under **[Unreleased]**. Each breaking change has a before/after example; additive changes are listed separately. No deprecation warning exists yet for the `htmlLength` behavior change (see advisory A-01 in report #28).

### `htmlLength` now reports pre-slice length

Before: on pages over 500K, `htmlLength` reported the length of the *sliced* HTML sent to formatting, so any consumer computing `textLength / htmlLength` got a wrong ratio on oversized pages.

After: `htmlLength` reports the pre-slice (true source) length. `textLength` is unchanged — still measured on the extracted content.

```js
// Before (0.2): ratio understated on pages > 500K
const ratio = result.textLength / result.htmlLength;

// After (0.3): same expression, now tracks the real document
const ratio = result.textLength / result.htmlLength;
```

**Action:** No code change required unless you compute ratios from `htmlLength` — results on >500K pages change (increase).

### OTLP JSONL logs on stdout

Before: stdout carried only the scrape result (JSON/Markdown/HTML/citation per `--format`).

After: W3C `traceparent` propagation plus OTLP JSONL log lines are emitted on stdout; all URLs are redacted via `redactUrlsInText` from `lib/ssrf.mjs`.

**Action:** Consumers that parse stdout as a single JSON document must now read stdout line-by-line and skip log lines, or consume a dedicated log sink. Machine formats (`json`/`jsonl`) for the scrape result itself are unchanged.

### `diagnose` command (new CLI subcommand)

Added (not breaking): `pagehaul diagnose <url>` simulates the tier decision without network calls — tier decision (requested/resolved tier, escalation path, memory pressure), browser health (circuit breaker, warm pool, memory hysteresis), strategy advisor recommendation, runtime info, and config snapshot. Output is redacted by default; supports `--format=text|json`.

```bash
pagehaul diagnose https://example.com --format=json
```

### MCP: `_truncated` and `_degraded` signals

Added (not breaking): MCP scrape results now carry `_truncated` (payload is not the whole source) and `_degraded` (Readability fell back to cheerio) booleans in the result envelope; both are absent on the normal path. Existing consumers are unaffected.

### Crawl per-fetch timeout enforcement

Behavioral change: `crawl` now enforces `--timeout` on every HTTP-tier fetch via `AbortSignal`; slow responses abort instead of stalling the pipeline. Crawls that previously relied on unlimited hang time will now surface `TIMEOUT_ERROR`.

**Action:** Set `--timeout` explicitly on long crawls, or expect slow targets to fail with `TIMEOUT_ERROR` instead of hanging.

### Deprecation cycle

Per [COMPATIBILITY.md](../COMPATIBILITY.md): a deprecated surface prints `[deprecation] <what> — use <replacement>; removal in 0.(X+1)` on stderr, is listed under a `### Deprecated` heading in `CHANGELOG.md`, and gets a minimum of one minor version of overlap (deprecate in 0.2.x → remove no earlier than 0.3.0). Patch releases (0.2.x) never remove anything. Removal ships with a migration note in `CHANGELOG.md` and, for CLI/MCP/HTTP changes, an update to this file.
