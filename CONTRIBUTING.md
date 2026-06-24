# Contributing — pagehaul

## How to Contribute

1. Fork the repo
2. Create a feature branch: `git checkout -b feat/my-feature`
3. Make changes
4. Run unit tests: `cd src && node --experimental-test-module-mocks --test tests/*.mjs`
5. Commit: `git commit -m "feat: description"`
6. Push: `git push origin feat/my-feature`
7. Open a Pull Request

## Commit Conventions

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add new tier for PDF scraping
fix: handle empty body in assessContentQuality
docs: update README with Windows notes
perf: reduce Chromium memory by 40MB
chore: update playwright-core to 1.52
test: add batch mode test case
```

## Code Style

- **JavaScript**: ES2022 module syntax (`import`/`export`)
- **Indentation**: 2 spaces
- **No semicolons** (unless required for ASI ambiguity)
- **Naming**: camelCase for variables/functions, PascalCase for classes
- **Error handling**: Always catch and report via `console.error`. Never `throw` strings — always `throw new Error(...)`
- **Async**: Use `async/await`. No raw `.then()` chains

## Pull Request Checklist

Before submitting:
- [ ] Code follows style guide
- [ ] All existing tests pass
- [ ] New tests added for new functionality
- [ ] TESTING.md updated if behavior changed
- [ ] CHANGELOG.md updated
- [ ] README examples updated if CLI flags changed
- [ ] Tested on actual Android device (not just simulation)

## Testing Your Changes

```bash
# Run the full unit test suite (200 tests)
cd src && node --experimental-test-module-mocks --test tests/*.mjs

# Live smoke test (requires network)
node src/scrape.mjs https://httpbin.org/html --tier=ultralight --format=markdown
```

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
6. Update ARCHITECTURE.md

## Adding a New Output Format

1. Create a formatter function in `src/lib/format.mjs` (e.g., `function formatAsCSV(html, url)`)
2. Add the format name to CLI parser and help text in `scrape.mjs`
3. Add to `formatOutput()` function in `src/lib/format.mjs`
4. Add test cases with example output to TESTING.md

## Key Modules

| Module | Purpose |
|--------|---------|
| `src/scrape.mjs` | Entry point: CLI, dispatch, batch mode |
| `src/serve.mjs` | HTTP server for AI agents |
| `src/lib/engine.mjs` | Shared tier engine (auto-escalation, tier selection) |
| `src/lib/fetch.mjs` | All 4 tiers (ultralight/light/balanced/heavy) |
| `src/lib/detect.mjs` | Browser auto-detection (Chrome/Chromium/Firefox/Edge) |
| `src/lib/format.mjs` | Output formatting (Markdown/HTML/JSON) |
| `src/lib/ssrf.mjs` | SSRF protection (URL validation) |
| `src/lib/quality.mjs` | Content quality scoring and login wall detection |
| `src/lib/cache.mjs` | Disk cache with LRU eviction |
| `src/lib/retry.mjs` | Error classification and retry logic |
| `src/lib/robots.mjs` | robots.txt compliance and sitemap parsing |
| `src/lib/ua.mjs` | User-Agent rotation (40 real browser UAs) |