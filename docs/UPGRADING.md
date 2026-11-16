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
