# Contributing — pagehaul

## Prerequisites

- **Node.js >= 20.11.0** (LTS; `mock.module()` tests are gated via `test-runner.mjs` — automatically enabled on Node 24.17+)
- **npm** (comes with Node)
- **Chromium or Firefox** (for browser tier testing — `pagehaul` auto-detects installed browsers)
- **Git**

### Platform Notes

| Platform       | Notes                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------- |
| Linux          | Full support. Chromium auto-detected via PATH.                                              |
| macOS          | Full support. Browsers detected via `/Applications/`. BSD sed uses `.bak` suffix (handled). |
| Android/Termux | Use `--no-sandbox` flag. Chromium via Termux packages. RAM budget: 2.7GB min.               |

## Quick Start for Contributors

```bash
# 1. Fork on GitHub, then clone
git clone https://github.com/<your-username>/pagehaul.git
cd pagehaul

# 2. Install dependencies
cd src && npm install

# 3. Run tests — should all pass
npm test

# 4. Create a feature branch
git checkout -b feat/my-feature

# 5. Make changes, run tests again
npm test

# 6. Commit and push
git add .
git commit -m "feat: description"

# Push requires explicit approval (pre-push hook safety gate):
git log --oneline @{upstream}..HEAD   # review what you're pushing
PUSH_OK=1 git push origin feat/my-feature

# 7. Open a Pull Request
```

## Architecture Overview

pagehaul has 3 entry points sharing one pipeline:

```
CLI:      scrape.sh → scrape.mjs → [Admin dispatch: doctor/config/completion/init]
                              ↓ (scrape pipeline)
                          engine.mjs → [Tier 0..3] → format.mjs → stdout
HTTP:     serve.mjs → [/scrape|/crawl|/extract|/health] → shared pipeline
MCP:      lib/mcp.mjs → JSON-RPC 2.0 over stdio → tools/call → shared pipeline
```

The tier engine (`engine.mjs`) tries the lightest fetch method first (HTTP via `impit`), then escalates to headless Chromium (`patchright-core`) only when needed. All tiers share the same SSRF validation (`ssrf.mjs`) and output formatting (`format.mjs`). Shared helpers (import from canonical locations): `ssrfBlockedError` in `ssrf.mjs`, `validateTierHint` in `engine.mjs`, `normalizeCrawlParams` in `crawl.mjs`, `followRedirects` in `fetch.mjs`, `createSemaphore` in `serve-helpers.mjs`, `forceKillChromium` in `browser.mjs`.

For full architecture details, see [AGENTS.md](AGENTS.md).

## Commit Conventions

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add new tier for PDF scraping
fix: handle empty body in assessContentQuality
docs: update README with Windows notes
perf: reduce Chromium memory by 40MB
chore: update patchright-core to 1.62
test: add batch mode test case
refactor: rename _yv to _escapeYamlValue
```

## Code Style

- **JavaScript**: ES2022 module syntax (`import`/`export`)
- **Indentation**: 2 spaces
- **Semicolons**: Yes (enforced by Prettier)
- **Naming**: camelCase for variables/functions, PascalCase for classes
- **Error handling**: Always catch and report via `console.error`. Never `throw` strings — always `throw new Error(...)`
- **Async**: Use `async/await`. No raw `.then()` chains
- **Immutability**: Always create new objects, never mutate existing ones
- **File size**: Max 500 lines soft / 800 lines hard. Split into modules if growing.
- **Function size**: Max 50 lines. Extract helpers.

## Development Guide

### Running Tests

```bash
cd src && npm test                    # Full test suite (980 tests)
cd src && npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs  # Lint
cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore  # Format check
```

### Live Smoke Test

```bash
node src/scrape.mjs https://httpbin.org/html --tier=ultralight --format=markdown
```

### Starting the HTTP Server

```bash
node src/serve.mjs
# Server runs on http://127.0.0.1:7717
curl http://127.0.0.1:7717/scrape?url=https://httpbin.org/html
```

## Testing Guide

pagehaul uses **Node's built-in test runner** (`node:test`) — no external test framework dependencies.

### Test Structure

```javascript
import { describe, it } from "node:test";
import assert from "node:assert";

describe("functionName", () => {
  it("handles normal input", () => {
    // Arrange
    const input = "test";
    // Act
    const result = functionName(input);
    // Assert
    assert.strictEqual(result, expected);
  });
});
```

### Mocking Pattern

pagehaul uses Node's built-in `mock.module()` for module-level mocking. Mocks must be registered **before** dynamic import of the module under test. On Node <24.17, `mock.module()` is unavailable — tests use the `hasMockModule` guard (`tests/helpers/skip-no-mock-module.mjs`) to gracefully skip module-mocking tests. The `test-runner.mjs` script automatically passes `--experimental-test-module-mocks` on Node 24.17+:

```javascript
import { describe, it, mock } from "node:test";

// Create mock functions
const fetchUltraLight = mock.fn(() => "<html><body>mocked</body></html>");

// Mock the module exports BEFORE importing the module under test
mock.module("../lib/fetch.mjs", {
  exports: { fetchUltraLight, fetchLight: mock.fn(() => "<html></html>") },
});

// Dynamic import AFTER mocks are registered
const { autoEscalate } = await import("../lib/engine.mjs");

describe("autoEscalate", () => {
  it("tries ultralight first", async () => {
    fetchUltraLight.mock.resetCalls();
    await autoEscalate("https://example.com");
    // Assert mock was called
  });
});
```

### Adding a New Test

1. Create `src/tests/<module>.test.mjs`
2. Import `describe`, `it` from `node:test`
3. Import the functions to test from `../lib/<module>.mjs`
4. Write tests following AAA pattern (Arrange-Act-Assert)
5. Run `cd src && npm test` to verify

## File Map

| What you're working on  | Look at                                                       |
| ----------------------- | ------------------------------------------------------------- |
| CLI argument parsing    | `src/lib/args.mjs` → `parseArgs()`, `printHelp()`             |
| CLI command dispatch    | `src/lib/cli-commands.mjs` → `runScrape()`, `runCrawl()`, etc. |
| CLI utility functions   | `src/lib/cli-utils.mjs` → `log()`, `logVerbose()`, `logError()` |
| HTTP route handlers     | `src/lib/serve-handlers.mjs` → `handleScrape()`, `handleCrawl()` |
| HTTP server helpers     | `src/lib/serve-helpers.mjs` → auth, rate limiting, CORS        |
| Error codes             | `src/lib/errors.mjs` → `PagehaulError` + 14 error codes       |
| Environment diagnostics | `src/lib/doctor.mjs` → `runDoctor()`                          |
| Shell completions       | `src/lib/completions.mjs` → `generateCompletions()`           |
| Adding a fetch tier     | `src/lib/fetch.mjs` (HTTP) or `src/lib/browser.mjs` (browser) |
| Browser pool management | `src/lib/browser-pool.mjs`                                    |
| Adding a CLI flag       | `src/lib/args.mjs` → `parseArgs()`                            |
| Adding an MCP tool      | `src/lib/mcp.mjs` → `TOOLS` array                            |
| Changing output format  | `src/lib/format.mjs` → `formatOutput()`                       |
| Fixing SSRF             | `src/lib/ssrf.mjs` → `validateUrl()`                          |
| Browser detection       | `src/lib/detect.mjs`                                          |
| Crawl behavior          | `src/lib/crawl.mjs`                                           |
| Tier escalation logic   | `src/lib/engine.mjs` → `autoEscalate()`                       |
| Content quality scoring | `src/lib/quality.mjs`                                         |
| Cache management        | `src/lib/cache.mjs`                                           |
| Retry logic             | `src/lib/retry.mjs`                                           |
| Proxy support           | `src/lib/proxy.mjs`                                           |
| robots.txt compliance   | `src/lib/robots.mjs`                                          |
| User-Agent rotation     | `src/lib/ua.mjs`                                              |
| Adding a test           | `src/tests/` — use Node's built-in `node:test`                |

## Pull Request Checklist

Before submitting:

- [ ] Code follows style guide
- [ ] All existing tests pass
- [ ] New tests added for new functionality
- [ ] TESTING.md updated if behavior changed
- [ ] CHANGELOG.md updated
- [ ] README examples updated if CLI flags changed
- [ ] Tested on actual Android device (not just simulation)
- [ ] Security-sensitive changes flagged for review

## Reporting Issues

- **Bugs**: Include device model, OS version, browser and version (`chromium-browser --version` or `firefox --version`), and the exact command + error output
- **Feature requests**: Describe the use case, not just the solution
- **Security issues**: See SECURITY.md — do NOT post in public issues

## Adding a New Tier

1. Create the function in `src/lib/fetch.mjs` (e.g., `async function scrapeNewTier(url)`)
2. Add the tier name to `TIER_ORDER` in `src/lib/engine.mjs` and to the CLI parser in `scrape.mjs`
3. Register the tier in `TIER_FETCH` in `src/lib/engine.mjs`
4. Add performance expectations to README tier table
5. Add test cases to TESTING.md
6. Update docs/ARCHITECTURE.md

## Adding a New Output Format

1. Create a formatter function in `src/lib/format.mjs` (e.g., `function formatAsCSV(html, url)`)
2. Add the format name to CLI parser and help text in `scrape.mjs`
3. Add to `formatOutput()` function in `src/lib/format.mjs`
4. Add test cases with example output to TESTING.md

## Key Modules

| Module                     | Purpose                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| `src/scrape.mjs`           | Entry point: CLI dispatch (~95 lines)                               |
| `src/serve.mjs`            | HTTP entry point + request router (~185 lines)                      |
| `src/lib/serve-helpers.mjs`| Auth, rate limiting, CORS, response helpers                         |
| `src/lib/serve-handlers.mjs`| Route handlers: scrape, crawl, extract, map, health                |
| `src/lib/cli-commands.mjs` | CLI command implementations (scrape, crawl, extract, etc.)          |
| `src/lib/cli-utils.mjs`    | CLI utility functions                                               |
| `src/lib/errors.mjs`       | `PagehaulError` class with 14 structured error codes                |
| `src/lib/engine.mjs`       | Shared tier engine (auto-escalation, tier selection)                |
| `src/lib/fetch.mjs`        | HTTP tiers (ultralight/light)                                       |
| `src/lib/browser.mjs`      | Browser tiers (balanced/heavy) via patchright-core                  |
| `src/lib/browser-pool.mjs` | Browser instance pooling for batch mode                             |
| `src/lib/args.mjs`         | CLI argument parsing, help text, ANSI color output                  |
| `src/lib/doctor.mjs`       | Environment diagnostics (Node, config, browser, network, RAM, SSRF) |
| `src/lib/completions.mjs`  | Shell completion generators (bash, zsh, fish)                       |
| `src/lib/crawl.mjs`        | Recursive BFS crawl with depth limiting                             |
| `src/lib/detect.mjs`       | Browser auto-detection (Chrome/Chromium/Firefox/Edge)               |
| `src/lib/format.mjs`       | Output formatting (Markdown/HTML/JSON)                              |
| `src/lib/ssrf.mjs`         | SSRF protection (URL validation, DNS resolution)                    |
| `src/lib/quality.mjs`      | Content quality scoring and login wall detection                    |
| `src/lib/cache.mjs`        | Disk cache with LRU eviction                                        |
| `src/lib/retry.mjs`        | Error classification and retry logic                                |
| `src/lib/robots.mjs`       | robots.txt compliance and sitemap parsing                           |
| `src/lib/ua.mjs`           | User-Agent rotation (40 real browser UAs)                           |
| `src/lib/proxy.mjs`        | Proxy support with fallback                                         |
| `src/lib/mcp.mjs`          | MCP server (JSON-RPC 2.0 over stdio)                                |
| `src/lib/captcha.mjs`      | CAPTCHA detection                                                   |

## Good First Issues

Look for issues labeled `good first issue` on the [GitHub Issues page](https://github.com/light-0x01/pagehaul/issues). Good first issues are typically:

- Adding test cases for existing functionality
- Improving error messages
- Documentation improvements
- Small bug fixes with clear reproduction steps

## Dependency Updates

We use Dependabot for automated dependency update PRs (weekly schedule).

- **Patch updates** (e.g., 1.2.3→1.2.4): Auto-merged if CI passes
- **Minor updates** (e.g., 1.2.3→1.3.0): Reviewed by maintainer before merge
- **Major updates** (e.g., 1.x→2.x): Require discussion in an issue first

To manually update: `cd src && npm update <package-name>` then commit the lockfile.

All updates must pass: `npm audit --audit-level=moderate` and full test suite.

## IDE Setup

### VS Code (Recommended)

Install these extensions:

- **ESLint** (`dbaeumer.vscode-eslint`) — linting
- **Prettier** (`esbenp.prettier-vscode`) — formatting

Recommended settings (`.vscode/settings.json`):

```json
{
  "editor.formatOnSave": true,
  "editor.defaultFormatter": "esbenp.prettier-vscode",
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": "explicit"
  }
}
```
