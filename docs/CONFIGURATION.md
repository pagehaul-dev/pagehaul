# Configuration — pagehaul

pagehaul loads `scrape.config.json` from your current directory, or `~/.scrape/config.json` as a global default. CLI flags always override config file values.

```bash
# Copy the example to your project
cp scrape.config.json.example scrape.config.json

# Or set up a global default
mkdir -p ~/.scrape && cp scrape.config.json.example ~/.scrape/config.json
```

| Key           | Default      | Description                                                      |
| ------------- | ------------ | ---------------------------------------------------------------- |
| `tier`        | `"auto"`     | Default tier: `ultralight`, `light`, `balanced`, `heavy`, `auto` |
| `format`      | `"markdown"` | Output format: `markdown`, `html`, `json`                        |
| `timeout`     | `null`       | Request timeout in ms (null = 15000 default)                     |
| `waitUntil`   | `null`       | Browser wait strategy: `load`, `domcontentloaded`, `networkidle` |
| `proxy`       | `null`       | Proxy URL: `http://host:port` or `socks5://host:port`            |
| `concurrency` | `1`          | Max parallel scrapes in batch mode                               |
| `tierCap`     | `null`       | Maximum tier for auto mode (e.g., `"balanced"` skips heavy)      |
| `noCache`     | `false`      | Disable disk cache                                               |
| `noRateLimit` | `false`      | Disable rate limiting between scrapes                            |
| `verbose`     | `false`      | Verbose output                                                   |
| `quiet`       | `false`      | Suppress non-error output                                        |
| `headers`     | `[]`         | Default headers for all requests                                 |
| `browser`     | `"auto"`     | Browser choice: `auto`, `chromium`, `chrome`, `firefox`, `edge`  |

### Example Configuration

```json
{
  "tier": "auto",
  "format": "markdown",
  "timeout": null,
  "waitUntil": null,
  "proxy": null,
  "concurrency": 1,
  "tierCap": null,
  "noCache": false,
  "noRateLimit": false,
  "verbose": false,
  "quiet": false,
  "headers": [],
  "browser": "auto"
}
```

See [`scrape.config.json.example`](../src/scrape.config.json.example) for all available options.

CLI flags always take precedence:

```bash
pagehaul scrape https://example.com --tier=light --format=json  # overrides config
```
