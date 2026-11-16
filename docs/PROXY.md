# Proxy Support — pagehaul

pagehaul is proxy-ready out of the box. HTTP tiers use your system proxy automatically — no config needed if your environment already has `HTTP_PROXY` set.

## Environment Variables

pagehaul reads standard proxy env vars (lowercase and UPPERCASE both work):

| Variable | Example |
| -------- | ------- |
| `HTTP_PROXY` | `http://user:pass@proxy.example.com:8080` |
| `HTTPS_PROXY` | `http://proxy.example.com:8080` |
| `ALL_PROXY` | `http://localhost:1080` (a `socks5://` value works only on the `ultralight` and browser tiers) |
| `NO_PROXY` | `localhost,127.0.0.1,.internal.corp` |

**NO_PROXY matching:** Bare entries (e.g. `example.com`) match the host and its subdomains. Leading-dot entries (e.g. `.example.com`) match subdomains only.

## CLI Flags

```bash
# Single proxy
pagehaul scrape https://example.com --proxy=http://proxy:8080

# Proxy list (round-robin rotation)
pagehaul scrape --batch urls.txt --proxy-list=proxies.txt

# Rotation strategies
pagehaul scrape --batch urls.txt --proxy-list=proxies.txt --proxy-strategy=random
```

**Precedence:** `--proxy` flag → `HTTP_PROXY` env → config file `proxy` key → no proxy (direct).

## Supported Protocols

| Protocol | Tier Support | Notes |
| -------- | ------------ | ----- |
| `http://` | All tiers | Full support |
| `https://` | All tiers | Full support |
| `socks5://` | `ultralight` + browser tiers | The light tier uses undici, which has no SOCKS transport — it fails closed with `INVALID_PROXY_URL` rather than silently going direct |
