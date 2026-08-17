# Scrape Behind Login/Auth

> Use persistent browser sessions to scrape pages that require authentication — cookies survive across requests.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- A browser tier (`balanced` or `heavy`) — sessions require Chromium

## Step 1: Login interactively

```bash
pagehaul scrape https://example.com/login --tier=heavy --session=myapp
```

pagehaul launches a headed Chromium window. Log in through the browser UI. The session (cookies, localStorage) is saved to a named directory.

## Step 2: Scrape authenticated pages

```bash
pagehaul scrape https://example.com/dashboard --session=myapp
pagehaul scrape https://example.com/settings --session=myapp
```

The saved session cookies carry over — you're already authenticated.

## Step 3: Clean up session

```bash
pagehaul session-sweep
# or list sessions
pagehaul session-list
# or clear a specific session
pagehaul scrape https://example.com --session-clear=myapp
```

**Expected output:**

```markdown
# Dashboard

Welcome back, user@example.com

## Recent Activity
- 2026-08-17: Updated profile
- 2026-08-16: Generated report
```

## Variations

```bash
# Use a cookie header directly (for simple token auth)
pagehaul scrape https://example.com/api/data \
  --header="Authorization: Bearer YOUR_TOKEN"

# Combine session with proxy
pagehaul scrape https://example.com/dashboard --session=myapp --proxy=http://proxy:8080

# Session with JSON output
pagehaul scrape https://example.com/dashboard --session=myapp --format=json
```

## Learn more

- [docs/CONFIGURATION.md](../CONFIGURATION.md) — session options
