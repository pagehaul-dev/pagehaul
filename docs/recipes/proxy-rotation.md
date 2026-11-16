# Scrape with Proxy Rotation

> Rotate through a pool of proxies to avoid IP bans and distribute request load.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- A file with proxy URLs (one per line)

## Step 1: Create a proxy list

```text
# proxies.txt — one proxy per line
http://user:pass@proxy1.example.com:8080
http://proxy2.example.com:3128
socks5://proxy3.example.com:1080
http://proxy4.example.com:8080#weight=3   # weighted 3x more often
```

## Step 2: Scrape with rotation

```bash
pagehaul scrape https://example.com --proxy-list=proxies.txt --verbose
```

**Expected output:**

```text
[proxy] loaded 4 proxies (round-robin strategy)
[ultralight] fetching https://example.com
[ultralight] done in 0.3s, 1234 chars
```

pagehaul picks the next proxy in round-robin order for each request.

## Variations

```bash
# Random proxy selection instead of round-robin
pagehaul scrape https://example.com --proxy-list=proxies.txt --proxy-strategy=random

# Single proxy (no rotation)
pagehaul scrape https://example.com --proxy=http://proxy1.example.com:8080

# Batch scrape with proxy rotation — each URL gets a different proxy
pagehaul scrape https://example.com --batch=urls.txt --proxy-list=proxies.txt

# Crawl through one fixed proxy — crawl does not rotate
pagehaul crawl https://example.com --proxy=http://proxy-a:8080 --crawl-depth=2
```

> **Crawl takes a single `--proxy`, not a list.** Rotation is a per-request decision made inside
> one scrape; a crawl is a long-lived generator, so there is nowhere to rotate. For rotating
> proxies across many pages, use `--batch` (above) or your own loop over `scrape`.

## Learn more

- [docs/PROXY.md](../PROXY.md) — full proxy configuration guide
