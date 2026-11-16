# Scrape Behind Login/Auth

> pagehaul does not log in for you. It replays a credential you already have — a cookie or a
> bearer token — and keeps the cookies a site hands back in a named session.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- A credential you obtained yourself: a `Cookie` header, an `Authorization` header, or a session
  cookie copied out of your browser's devtools while logged in
- `--tier=light` or higher on every authenticated request (see the warning below — this is the
  part that silently breaks)

## The one thing that bites everyone

**Custom headers do not reach tier 0.** `--header` is applied at `light`, `balanced`, and `heavy`
only. Tier 0 (`ultralight`) sends its request with no custom headers at all.

Under the default `--tier=auto` there is no error when this happens: tier 0 fires unauthenticated,
gets a 200 login page, and that page is a *successful* scrape. You get a login form in your output
and no signal that anything went wrong.

So an authenticated rule needs an explicit floor:

```bash
pagehaul scrape https://example.com/dashboard \
  --tier=light \
  --header="Cookie: session=abc123"
```

`--tier=light` still uses plain HTTP, at under ~110MB — you do not need a browser to send a header.

## Keep the credential out of the process table

`--header="Cookie: …"` lands in your shell history and in `/proc/<pid>/cmdline`, readable by other
users on the machine for the life of the request. Prefer the config file instead — pagehaul merges
`headers` from `scrape.config.json` and validates each one for CRLF injection:

```json
{
  "headers": ["Cookie: session=abc123", "X-Requested-With: pagehaul"]
}
```

```bash
chmod 600 scrape.config.json    # or add it to .gitignore
pagehaul scrape https://example.com/dashboard --tier=light
```

CLI headers win over config headers when both set the same name, so `--header` is still the right
tool for a one-off override.

## Session cookies that the site refreshes

Some sites rotate their session cookie on every response. Replaying one stale cookie works once,
then dies. A browser-tier session holds the profile on disk, so cookies the site sets mid-visit
survive to the next run:

```bash
pagehaul scrape https://example.com/dashboard \
  --tier=balanced \
  --session=myapp \
  --header="Cookie: session=abc123"
```

You seed the first cookie; the browser and the site keep it current from there. Sessions live under
`~/.pagehaul/sessions/<name>/` and are `headless: true` — everything in them was written by a
scrape, never by you clicking around.

## Clean up

```bash
pagehaul session-list                # names, ages, sizes
pagehaul session-sweep               # remove expired and over-limit sessions
pagehaul scrape https://x --session-clear=myapp   # delete one and exit
```

`--session-clear=<name>` deletes that session's directory and exits without scraping — the URL in
that command is ignored.

## Variations

```bash
# Bearer token against a JSON API (no browser needed)
pagehaul scrape https://api.example.com/v1/reports \
  --tier=light --format=json \
  --header="Authorization: Bearer YOUR_TOKEN"

# Session plus proxy
pagehaul scrape https://example.com/dashboard \
  --tier=balanced --session=myapp --proxy=http://proxy:8080
```

> **`crawl` cannot authenticate.** `--header` is wired on `scrape` alone — `crawl` and `watch`
> have no header seam, so an authenticated crawl needs a loop over the URLs you already know:
>
> ```bash
> grep -v '^#' urls.txt | while read -r u; do
>   pagehaul scrape "$u" --tier=light --format=jsonl --header="Cookie: session=abc123"
> done
> ```
>
> `extract` is the same: it fetches through a fixed light→ultralight path with no header seam.
> For a one-off authenticated field extraction, use `scrape --selector`.

## Verify it actually authenticated

A 200 is not proof — login walls return 200. Check the content:

```bash
pagehaul scrape https://example.com/dashboard --tier=light \
  --header="Cookie: session=abc123" | head -5
```

If you see a login form or "sign in to continue", the credential is stale or the site wants a
token you did not send. pagehaul will not tell you the difference between that and a real page.

## Learn more

- [docs/CONFIGURATION.md](../CONFIGURATION.md) — config file keys and precedence
- [docs/BROWSERS.md](../BROWSERS.md) — browser tiers, sessions, and what each one sends
