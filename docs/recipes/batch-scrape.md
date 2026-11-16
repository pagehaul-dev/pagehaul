# Batch Scrape 100 URLs

> Process a list of URLs in parallel with chunked concurrency to stay within RAM limits.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- A text file with URLs (one per line)

## Step 1: Create a URL list

```text
# urls.txt
https://example.com/page-1
https://example.com/page-2
https://example.com/page-3
# comments are ignored
https://example.com/page-4
```

## Step 2: Batch scrape

```bash
pagehaul scrape https://example.com --batch=urls.txt --concurrency=4 --verbose
```

**Expected output:**

```text
Processing 4 URLs with tier=auto, format=markdown, concurrency=4...
[ultralight] fetching https://example.com/page-1
[ultralight] fetching https://example.com/page-2
[ultralight] fetching https://example.com/page-3
[ultralight] fetching https://example.com/page-4
[4/4] avg 0.3s, ~0s remaining
```

Results are separated by `---` on stdout.

**Note:** `--concurrency` controls parallel processing. The default is sequential (1 URL at a time). Concurrency above 4 is not recommended — each `balanced`/`heavy` tier request launches a Chromium instance (~200-350MB).

## Variations

```bash
# Sequential (concurrency=1, default) — lower RAM usage
pagehaul scrape https://example.com --batch=urls.txt

# Batch with proxy rotation
pagehaul scrape https://example.com --batch=urls.txt --proxy-list=proxies.txt --concurrency=4

# Batch with JSON output — --out is a DIRECTORY in batch mode (one file per URL)
pagehaul scrape https://example.com --batch=urls.txt --format=json --out=results/

# Batch with browser tier (for JS-heavy sites, max 4 concurrent)
pagehaul scrape https://example.com --batch=urls.txt --tier=balanced --concurrency=4
```

## Learn more

- [docs/CONFIGURATION.md](../CONFIGURATION.md) — concurrency and tier options
