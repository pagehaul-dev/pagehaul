# Crawl a Sitemap and Collect All URLs

> Discover every URL from a sitemap, then best-first crawl the site with depth and page limits.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- A target site with a `sitemap.xml`

## Step 1: Map the sitemap

```bash
pagehaul map https://example.com/sitemap.xml
```

**Expected output:**

```text
https://example.com/
https://example.com/about
https://example.com/blog
https://example.com/blog/post-1
https://example.com/blog/post-2
https://example.com/contact
```

## Step 2: Crawl from a seed URL

```bash
pagehaul crawl https://example.com \
  --crawl-depth=2 \
  --crawl-max-pages=20 \
  --tier=ultralight
```

**Expected output (JSONL, one JSON object per line):**

```jsonl
{"url":"https://example.com/","depth":0,"links":["https://example.com/about","https://example.com/blog"]}
{"url":"https://example.com/about","depth":1,"links":["https://example.com/team"]}
{"url":"https://example.com/blog","depth":1,"links":["https://example.com/blog/post-1","https://example.com/blog/post-2"]}
```

## Variations

```bash
# Crawl with checkpoint/resume (survives restart)
pagehaul crawl https://example.com --crawl-depth=3 --crawl-max-pages=100 --checkpoint

# Crawl with robots.txt compliance
pagehaul crawl https://example.com --check-robots

# Crawl with per-domain throttle (500ms between requests)
pagehaul crawl https://example.com --throttle=500

# Crawl with Markdown content in output
pagehaul crawl https://example.com --format=markdown
```

## Learn more

- [docs/CONFIGURATION.md](../CONFIGURATION.md) — crawl options
- [docs/PROXY.md](../PROXY.md) — proxy for crawl requests
