# Scrape a URL to Markdown

> Fetch any URL and get clean, LLM-ready Markdown output in one command.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- No API keys needed

## Step 1: Scrape

```bash
pagehaul scrape https://example.com
```

**Expected output:**

```markdown
# Example Domain

This domain is for use in illustrative examples in documents. You may use this
domain in literature without prior coordination or asking for permission.

More information...
```

The output is clean Markdown — headers, paragraphs, links preserved, navigation/footer stripped. pagehaul auto-selects the lightest tier (usually `ultralight`, ~70-120MB, <300ms).

## Variations

```bash
# Force JSON output (structured: title, content, meta, links)
pagehaul scrape https://example.com --format=json

# Scope to a CSS selector
pagehaul scrape https://example.com --selector="article"

# Save to file
pagehaul scrape https://example.com --out=page.md

# Force browser tier for JS-rendered SPAs
pagehaul scrape https://example.com --tier=balanced

# Verbose mode — see which tier was selected and timing
pagehaul scrape https://example.com --verbose
```

## Learn more

- [docs/CONFIGURATION.md](../CONFIGURATION.md) — tier and format options
- [docs/ADVANCED-USAGE.md](../ADVANCED-USAGE.md) — advanced patterns
