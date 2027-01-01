# Contributing — pagehaul

## 🔧 Prerequisites

- **Node.js >= 24.24.0 <25 || >=26.0.0** (Node 24 LTS; `mock.module()` tests are gated via `test-runner.mjs` — automatically enabled on Node 24.17+)
- **npm** (comes with Node)
- **Chromium or Firefox** (for browser tier testing — `pagehaul` auto-detects installed browsers)
- **Git**

### Platform Notes

| Platform       | Notes                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------- |
| 🐧 Linux          | Full support. Chromium auto-detected via PATH.                                              |
| 🍎 macOS          | Full support. Browsers detected via `/Applications/`. BSD sed uses `.bak` suffix (handled). |
| 🪟 Windows        | CI-tested best-effort (windows-latest legs in ci.yml). Not official 1.0 support.            |
| 📱 Android/Termux | Auto-detected: adds `--no-sandbox` to Chromium. RAM budget: 2.7GB min.                  |

## Quick Start for Contributors

```bash
# 1. Fork on GitHub, then clone
git clone https://github.com/<your-username>/pagehaul.git
cd pagehaul

# 2. Install dependencies
cd src && npm install

# 3. Pin the git hooks (pre-commit secret scan; ignore-scripts=true prevents auto-pin)
git config core.hooksPath .githooks

# 4. Run tests — should all pass
npm test

# 5. Create a feature branch
git checkout -b feat/my-feature

# 6. Make changes, run tests again
npm test

# 7. Commit and push
git add <file>          # or: git add -p  (never git add .)
git commit -m "feat: description"

# Push requires your explicit approval (pre-push hook):
git log --oneline @{upstream}..HEAD   # review what you're pushing
git push origin feat/my-feature       # hook prompts for confirmation

# 8. Open a Pull Request
```

## Pull Requests & Licensing

Please open an issue to discuss your change before submitting a PR — especially for large PRs. Unrequested large PRs may be closed without review so we can keep the surface small and reviewable.

Accepted contributions are licensed under MIT (inbound = outbound). By submitting a PR you certify that you have the legal right to submit the work and that it does not include copied proprietary code.

## 🪝 Git Hooks

Hooks are inert until you pin them: `git config core.hooksPath .githooks` (`npm install` cannot do it — `src/.npmrc` sets `ignore-scripts=true`).

**Pre-commit** (`.githooks/pre-commit`):
- Runs `detect-private.mjs --staged` — blocks local workspace paths (agent/editor state, session files), secrets, and high-entropy strings from being committed
- Blocks commits to `main`/`master` (enforced via `git symbolic-ref`)
- ESLint + Prettier on staged `.mjs` files

**Pre-push** (`.githooks/pre-push`):
- Runs `detect-private.mjs --at-commit` — blob-level scan of every commit being pushed (TOCTOU-safe, catches content added via `git add -f`)
- Blocks push to main/master

## 🏗️ Architecture Overview

pagehaul has 3 entry points sharing one pipeline:

```
CLI:      scrape.mjs → [Admin dispatch: doctor/config/completion/init/session-sweep/session-list/browser-install]
                              ↓ (scrape pipeline)
                          tier-decision.mjs → [Tier 0..3] → format.mjs → stdout
HTTP:     serve.mjs → serve-handlers.mjs → [handleScrape|handleCrawl|handleExtract|handleMap] → shared pipeline
MCP:      lib/mcp.mjs → JSON-RPC 2.0 over stdio → tools/call → shared pipeline
```

The tier engine (`tier-decision.mjs`) tries the lightest fetch method first (HTTP via `impit`), then escalates to headless Chromium (`patchright-core`) only when needed. All tiers share the same SSRF validation (`ssrf.mjs`) and output formatting (`format.mjs`). Shared helpers (import from canonical locations): `ssrfBlockedError` in `ssrf.mjs`, `validateTierHint` in `tier-decision.mjs`, `normalizeCrawlParams` in `crawl.mjs`, `followRedirects` in `fetch.mjs`, `createSemaphore` in `serve-helpers.mjs`, `forceKillChromium` in `browser.mjs`.

For full architecture details, see [AGENTS.md](AGENTS.md).

## 📝 Commit Conventions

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

## 🎨 Code Style

- **JavaScript**: ES2022 module syntax (`import`/`export`)
- **Indentation**: 2 spaces
- **Semicolons**: Yes (enforced by Prettier)
- **Naming**: camelCase for variables/functions, PascalCase for classes
- **Error handling**: Always catch and report via `console.error`. Never `throw` strings — always `throw new Error(...)`
- **Async**: Use `async/await`. No raw `.then()` chains
- **Immutability**: Always create new objects, never mutate existing ones
- **File size**: Max 500 lines soft / 800 lines hard. Split into modules if growing.
- **Function size**: Max 50 lines. Extract helpers.

## 🛠️ Development Guide

### Running Tests

```bash
cd src && npm test                    # Full test suite (~2,964 tests)
cd src && npm run test:compat         # Backward compat tests (5 contract test files in tests/compat/)
cd src && npx eslint lib/ serve.mjs scrape.mjs  # Lint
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

## 🧪 Testing Guide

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
const { autoEscalate } = await import("../lib/tier-decision.mjs");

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
| CLI command dispatch    | `src/lib/cli-handlers.mjs` → `runScrape()`, `runCrawl()`, etc. |
| CLI utility functions   | `src/lib/cli-utils.mjs` → `log()`, `logVerbose()`, `logError()` |
| Admin subcommands       | `src/lib/admin-commands.mjs` → doctor, config, completion, init |
| HTTP route handlers     | `src/lib/serve-handlers.mjs` → `handleScrape()`, `handleCrawl()` |
| HTTP server helpers     | `src/lib/serve-helpers.mjs` → auth, rate limiting, CORS        |
| Shared scrape logic     | `src/lib/scrape.mjs` → `scrapeUrl()`                          |
| Error codes             | `src/lib/errors.mjs` → `PagehaulError` + 63 error codes       |
| Config loading          | `src/lib/config.mjs` → `loadConfig()`                         |
| Environment diagnostics | `src/lib/doctor.mjs` → `runDoctor()`                          |
| Shell completions       | `src/lib/completions.mjs` → `generateCompletions()`           |
| TypeScript types        | `src/lib/index.d.ts` → public API type declarations            |
| WAF detection           | `src/lib/waf.mjs` → detects 9 WAF vendors                     |
| Persistent sessions     | `src/lib/session.mjs` → browser session lifecycle              |
| Crawl checkpoints       | `src/lib/checkpoint.mjs` → save/load crawl progress            |
| Logging                 | `src/lib/logger.mjs` → `createLogger()` with sanitization      |
| Metrics                 | `src/lib/metrics.mjs` → Prometheus /metrics endpoint           |
| Constants               | `src/lib/constants.mjs` → MAX_HOPS, MAX_BODY_SIZE, TIER_ORDER, VALID_TIERS, VALID_FORMATS |
| Adding a fetch tier     | `src/lib/fetch.mjs` (HTTP) or `src/lib/browser.mjs` (browser) |
| Browser pool management | `src/lib/browser-pool.mjs`                                    |
| Adding a CLI flag       | `src/lib/args.mjs` → `parseArgs()`                            |
| Adding an MCP tool      | `src/lib/mcp.mjs` → `TOOLS` array                            |
| Changing output format  | `src/lib/format.mjs` → `formatOutput()`                       |
| Fixing SSRF             | `src/lib/ssrf.mjs` → `validateUrl()`                          |
| Browser detection       | `src/lib/detect.mjs`                                          |
| Crawl behavior          | `src/lib/crawl.mjs`                                           |
| Tier escalation logic   | `src/lib/tier-decision.mjs` → `autoEscalate()`                       |
| Content quality scoring | `src/lib/quality.mjs`                                         |
| Cache management        | `src/lib/cache.mjs`                                           |
| Retry logic             | `src/lib/retry.mjs`                                           |
| Proxy support           | `src/lib/proxy.mjs`                                           |
| robots.txt compliance   | `src/lib/robots.mjs`                                          |
| User-Agent rotation     | `src/lib/ua.mjs`                                              |
| Adding a test           | `src/tests/` — use Node's built-in `node:test`                |

## Pull Request Checklist

Keep it focused: one change per PR, tests passing (or note what CI still needs), and docs updated if public behavior changed. `release-please` owns `src/CHANGELOG.md` via Conventional Commit titles — no manual changelog edit needed.

## ⚖️ Scope & Acceptable Use

pagehaul is a general-purpose observation tool. Before proposing a change, apply this bright-line test:

> Does this supply a capability whose **primary function** is defeating a target's access control (authentication, CAPTCHA, WAF challenge, paywall, rate limit) rather than observing or configuring around it?
> **Yes → do not contribute it.** **No (it observes, parses, formats, or consumes operator-supplied input) → welcome.**

Examples that FAIL the test (refuse): CAPTCHA-solving integration, auth-bypass, WAF-challenge circumvention, paywall bypass, impersonation of a specific real person or entity, fingerprint randomization targeted at a specific WAF/CAPTCHA heuristic.
Examples that PASS (welcome): better readability extraction, new output formats, proxy *configuration*, WAF/CAPTCHA *detection and reporting*, robots.txt compliance, performance, accessibility. Fingerprint coherence — consistent self-presentation — is welcome; it is not mimicry of another party and not rule-targeted randomization.

This is not legal advice; it is a contribution guardrail. See README "Privacy & Legal" for the public posture.

## 🐛 Reporting Issues

- **Bugs**: Include device model, OS version, browser and version (`chromium-browser --version` or `firefox --version`), and the exact command + error output
- **Feature requests**: Describe the use case, not just the solution
- **Security issues**: See SECURITY.md — do NOT post in public issues

## 💖 Sponsorship

Support pagehaul's development through [GitHub Sponsors](https://github.com/sponsors/pandabuild). See [SPONSORS.md](docs/SPONSORS.md) for sponsor tiers.

That link points to the maintainer's personal GitHub Sponsors profile — it is not a nonprofit or tax-deductible organization, and sponsorship confers no warranty, SLA, or official support commitment.

## ➕ Adding a New Tier

1. Create the function in `src/lib/fetch.mjs` (HTTP tiers 0-1) or `src/lib/browser.mjs` (browser tiers 2-3)
2. Add the tier name to `TIER_ORDER` in `src/lib/constants.mjs` and to the CLI parser in `src/lib/args.mjs`
3. Register the tier in `TIER_FETCH` in `src/lib/tier-decision.mjs`
4. Add performance expectations to README tier table
5. Add test cases to docs/TESTING.md
6. Update docs/ARCHITECTURE.md

## 📤 Adding a New Output Format

1. Create a formatter function in `src/lib/format.mjs` (e.g., `function formatAsCSV(html, url)`)
2. Add the format name to CLI parser and help text in `scrape.mjs`
3. Add to `formatOutput()` function in `src/lib/format.mjs`
4. Add test cases with example output to docs/TESTING.md

## 📦 Key Modules

| Module                     | Purpose                                                             |
| -------------------------- | ------------------------------------------------------------------- |
| `src/scrape.mjs`           | Entry point: subcommand dispatch (~578 lines)                       |
| `src/serve.mjs`            | HTTP server: /scrape, /crawl, /extract, /map, /health (~342 lines)  |
| `src/lib/cli-handlers.mjs` | CLI command implementations (~25 lines)                             |
| `src/lib/admin-commands.mjs`| Admin subcommands: doctor, config, completion, init (~412 lines)   |
| `src/lib/cli-utils.mjs`    | CLI utility functions (~73 lines)                                   |
| `src/lib/args.mjs`         | CLI argument parsing, help text (~436 lines)                        |
| `src/lib/tier-decision.mjs`       | Shared tier engine: autoEscalate, TIER_ORDER (~25 lines)           |
| `src/lib/fetch.mjs`        | HTTP tiers + browser re-exports (~302 lines)                        |
| `src/lib/browser.mjs`      | Browser tiers via patchright-core (~183 lines)                    |
| `src/lib/browser-pool.mjs` | Browser instance pooling for batch mode (~204 lines)                |
| `src/lib/scrape.mjs`       | Shared scrape orchestration: scrapeUrl (~157 lines)                 |
| `src/lib/ssrf.mjs`         | SSRF protection: validateUrl, redactUrl, DNS cache (~781 lines)     |
| `src/lib/format.mjs`       | Output: Readability + turndown + cheerio cleanHtml (~30 lines)      |
| `src/lib/crawl.mjs`        | BFS crawl engine: async generator, checkpoint (~639 lines)          |
| `src/lib/extract.mjs`      | Structured CSS extraction (~358 lines)                              |
| `src/lib/mcp.mjs`          | MCP server: JSON-RPC 2.0 over stdio, 6 tools (~57 lines)          |
| `src/lib/errors.mjs`       | `PagehaulError` class with 63 structured error codes    |
| `src/lib/quality.mjs`      | Content quality scoring and login wall detection (~214 lines)       |
| `src/lib/cache.mjs`        | Disk cache with LRU eviction (~146 lines)                           |
| `src/lib/retry.mjs`        | Error classification and retry logic (~266 lines)                   |
| `src/lib/detect.mjs`       | Browser auto-detection (~361 lines)                                 |
| `src/lib/config.mjs`       | Config file loading: loadConfig, DEFAULTS (~106 lines)              |
| `src/lib/doctor.mjs`       | Environment diagnostics (~138 lines)                                |
| `src/lib/completions.mjs`  | Shell completion generators: bash, zsh, fish (~132 lines)           |
| `src/lib/robots.mjs`       | robots.txt compliance and sitemap parsing (~319 lines)              |
| `src/lib/ua.mjs`           | User-Agent rotation: 32 real browser UAs (~96 lines)                |
| `src/lib/proxy.mjs`        | Proxy rotation: loadProxyList, createRotator (~258 lines)           |
| `src/lib/waf.mjs`          | WAF detection: 9 vendors (~91 lines)                                |
| `src/lib/captcha.mjs`      | CAPTCHA detection (~44 lines)                                       |
| `src/lib/session.mjs`      | Persistent browser sessions (~490 lines)                            |
| `src/lib/checkpoint.mjs`   | Crawl checkpoint save/restore (~144 lines)                          |
| `src/lib/logger.mjs`       | Structured JSON logging with sanitization (~41 lines)               |
| `src/lib/metrics.mjs`      | Prometheus /metrics endpoint (~44 lines)                            |
| `src/lib/constants.mjs`    | Shared constants: MAX_HOPS, MAX_BODY_SIZE (~21 lines)                |
| `src/lib/xhr-capture.mjs`  | XHR/fetch response capture during browser scraping (~50 cap, 1MB limit) |
| `src/lib/ad-blocklist.mjs` | Ad/tracker blocking: optional, user-supplied hosts file, O(depth) suffix matching (~109 lines) |
| `src/lib/bulk.mjs`          | Bulk scrape: sequential processing, 2-slot semaphore (~84 lines)                        |
| `src/lib/cdp.mjs`           | CDP connection: localhost-only, SSRF route, endpoint validation (~85 lines)              |
| `src/lib/doh.mjs`           | DNS-over-HTTPS resolution via Cloudflare/Google (~64 lines)                              |
| `src/lib/lazy-deps.mjs`     | Lazy dependency loading for optional heavy modules (~26 lines)                           |
| `src/lib/llm-judge.mjs`     | LLM-as-judge semantic-fidelity scoring for benchmarks, local Ollama only (~247 lines)    |
| `src/lib/watch.mjs`         | Watch mode: content change detection, hash-based diff, signal handling (~161 lines)      |
| `src/lib/readability-worker.mjs` | Worker thread for Readability extraction (10s timeout) |
| `src/lib/version.mjs`      | VERSION constant (~2 lines)                                         |
| `src/lib/index.mjs`        | Public API re-exports (~45 lines)                                   |

## 🌟 Good First Issues

Look for issues labeled `good first issue` on the [GitHub Issues page](https://github.com/pagehaul-dev/pagehaul/issues). Good first issues are typically:

- Adding test cases for existing functionality
- Improving error messages
- Documentation improvements
- Small bug fixes with clear reproduction steps

## 🔄 Dependency Updates

We use Dependabot for automated dependency update PRs (weekly schedule).

- **Patch updates** (e.g., 1.2.3→1.2.4): Auto-merged if CI passes
- **Minor updates** (e.g., 1.2.3→1.3.0): Reviewed by maintainer before merge
- **Major updates** (e.g., 1.x→2.x): Require discussion in an issue first

To manually update: `cd src && npm update <package-name>` then commit the lockfile.

All updates must pass: `npm audit --audit-level=moderate` and full test suite.

## 🚀 Release Process

Releases are automated via [release-please](https://github.com/googleapis/release-please).
When conventional commits land on `main`, release-please creates a release PR with
version bumps and CHANGELOG updates. A consumer-facing summary is in [docs/RELEASING.md](docs/RELEASING.md).

### Release Gate

When a release-please PR merges to main, an automated gate runs before publishing:

1. **Version sync** — package.json version matches CHANGELOG heading
2. **VERSION constant sync** — `version.mjs` VERSION matches package.json version
3. **Package contents** — `npm pack --dry-run` succeeds (no test/internal files leak)
4. **License compatibility** — no GPL/AGPL in production deps
5. **Lockfile integrity** — all deps resolve via `npm ls`
6. **Dangerous patterns** — no eval/Function/vm/child_process in source
7. **Security tests** — SSRF, supply chain, hardening suite pass
8. **CHANGELOG entry** — entry exists for current version
9. **Action pin entropy** — every `uses:` is a 40-char commit SHA (FL-30)
10. **Benchmark regression** — per-archetype content-recall scores vs the
    committed baseline (`benchmark/run-quality-gate.mjs --ci`); fails on any
    archetype regressing beyond 2% (tighter than the 20% release-spec ceiling).

**If the gate fails:** nothing is published. Fix on `main` and wait for the next
release-please PR, or re-run the workflow:

```bash
# Rehearsal: runs the gate and every publish step, reads the registry, writes nothing.
gh workflow run release.yml -f confirm=release -f dry_run=true

# Real publish.
gh workflow run release.yml -f confirm=release

# Re-run just the automated release gate (ci green + package checks + benchmark).
gh workflow run release-gate.yml
```

Use the rehearsal before the first real release. `--dry-run` prints the exact tarball
manifest and contacts the registry for auth without publishing, which is the only way
to catch a bad `NPM_TOKEN` before a version is burned.

### What CI Already Covers (Not Duplicated in Gate)

The CI workflow runs on every push to main and covers: full test suite (Node 24/26 on Linux + macOS 24 + two Windows legs), ESLint, Prettier, npm audit, Docker build + Trivy CVE scan, CodeQL SAST, Gitleaks secret scan, shell script lint, and dependency review. The release gate adds release-specific checks only.

### Automated release gate (`.github/workflows/release-gate.yml`)

When a release-please PR merges to `main`, `release-gate.yml` runs the automated gate before anything is published:

- **ci-green** — `ci.yml` must be green for the merge commit (full test suite on all platforms, lint + format zero warnings, Docker build + Trivy scan, CodeQL, Gitleaks/secret scan — i.e., no CRITICAL/HIGH findings open).
- **release-gate-check** — runs `scripts/release-gate-check.mjs` (the 10 release-specific checks above).
- **benchmark-regression** — runs `benchmark/run-quality-gate.mjs --ci`.
- **gate** — aggregates the three jobs; any failure blocks publication and is reported in the run summary.

Nothing is published if the gate fails. The gate is also triggerable manually:

```bash
gh workflow run release-gate.yml
```

### Manual Steps (Still Required)

Before the release-please PR is merged:

- Review the CHANGELOG diff for accuracy
- Verify no breaking changes without migration notes
- Check that SECURITY.md supported versions table is updated
- Smoke test on at least one non-CI platform (e.g., Android/Termux)

### GitHub Settings — Flip On at First Publish

Pushing the repository enables the workflows; it does not supply any of the following.
Each of these is a maintainer click, and each one fails *silently* if missed:

- **Settings → Actions → General → "Allow GitHub Actions to create and approve pull
  requests" = ON.** release-please authenticates with the workflow `GITHUB_TOKEN`, and
  GitHub blocks that token from opening a pull request unless this box is ticked. The
  job's own `pull-requests: write` permission does not override it. Unticked means
  release-please reports success and opens nothing, on every push, forever.
- **Settings → Secrets and variables → Actions → `NPM_TOKEN`.** Scoped to the single
  package `pagehaul` with read-write package permission — a granular token, not a
  classic account token. Add it before the first push: without it the publish step
  fails at the npm auth step *after* the release tag has been cut.
- **Settings → Environments → `release` → Required reviewers.** `release.yml` gates
  `publish` and `release-please` on this environment. GitHub auto-creates the
  environment with **zero** protection rules the first time a job references it, so
  the rule has to be added explicitly — the `environment:` key alone gates nothing.
- **Settings → Code security → Private vulnerability reporting = ON.** The reporting
  route described in `SECURITY.md` does not exist until this is enabled.
- **Branch protection on `main`**: require PR before merge, block force-push.
  Server-side enforcement is the only kind external contributors can't skip —
  local hooks don't run on forks.
- **Automatically delete head branches**: Settings → General → Pull Requests.
  Prevents the merged-branch accumulation that reads as project neglect.
- **Description, topics, social preview.** Empty fields are the first thing a visitor
  judges.
- **After the first image publish: GHCR → package → Change visibility → Public.**
  GitHub defaults a newly pushed package to private, so every documented
  `docker pull ghcr.io/pagehaul-dev/pagehaul` fails until this is flipped.

Verify rather than assume:

```bash
gh api repos/pagehaul-dev/pagehaul/environments/release --jq '.protection_rules'
# expect a required_reviewers rule, not []
gh secret list --env release
# expect NPM_TOKEN
```

### Git Hooks (Fresh Clones)

All guards live in `.githooks/` (commit-blocking, push-blocking, and
main-deletion-blocking via `reference-transaction`). They are inert until
`core.hooksPath` is pinned — `npm install` does NOT do this because `src/.npmrc` sets `ignore-scripts=true`, so the `prepare` script never runs. Pin manually: `git config core.hooksPath .githooks`.
After cloning, run `npm install` (in `src/`) before any git operations that
matter. Maintainer-only escape hatch for a deliberate protected-branch delete:
`git -c core.hooksPath=/dev/null branch -D <branch>`.

### `.claude/` — Local Agent Config (Not Shipped)

The `.claude/` directory holds this maintainer's Claude Code agent configuration
(PreToolUse hooks, permission rules). It is **fully gitignored** and never part of
the public artifact or a fresh clone. Agent-local hooks are convenience tooling;
the authoritative, clone-traveling guards live in `.githooks/` (pinned via
`core.hooksPath` on `npm install`). Do not commit `.claude/` contents.

## 🏁 Path to 1.0

All items below must be true before tagging 1.0.0:

- [ ] **API stable for at least one full minor (0.3.0 → 1.0.0):** CLI flags, MCP tools, HTTP endpoints, and output formats identical — the docs/COMPATIBILITY.md surfaces.
- [ ] **No open CRITICAL or HIGH severity bugs; no open security advisories.** (GAP-1 / HIGH-1 from SECURITY.md — session/checkpoint encryption at rest, accepted risk for v0.2.0, remediation tracked for v1.0 — closed or explicitly accepted in writing. GAP-2 GDPR data-subject rights accepted for v0.2.0.)
- [ ] **CI green on every supported platform** (Node 24/26 × Linux + macOS 24 + two Windows legs), including `test:compat`, CodeQL, npm audit, and the Trivy image scan.
- [ ] **The Unreleased `htmlLength` breaking change** shipped through a full deprecation cycle (see docs/COMPATIBILITY.md deprecation policy), not inside a patch release.
- [ ] **`docs/UPGRADING.md` carries a 0.3 → 1.0 migration section;** every README doc link resolves (the docs-drift canary enforces this on every `npm test`).
- [ ] **docs/COMPATIBILITY.md's "1.0+ SemVer strictly enforced" promise is honest** — nothing shipped in 0.x that 1.0 would have to break on day one.
- [ ] **GitHub settings flipped before publishing** — branch protection on `main` (require PR, block force-push, require status checks; constrains maintainers too), required reviewers on the `release` environment, `NPM_TOKEN`/`GHCR` registry secrets, private vulnerability reporting, and auto-delete head branches. Secrets/environments/package-visibility are maintainer-only by design; the Actions “create/approve PRs” toggle is about the `github-actions[bot]` service principal, not people. Details: “GitHub Settings — Flip On at First Publish” above.

**Explicitly out of scope for 1.0:** hosted Cloud API (post-1.0, optional — the CLI stays MIT); official Windows support; new MCP tools beyond the current six; new output formats; new tiers.

**Timeline: months, not weeks.** 0.2.0 — the first public release — shipped 2026-11-17; the project needs at least one full minor (0.3) of public soak to prove the deprecation machinery on a real removal. A realistic 1.0 is 2–4 months out (early-to-mid 2027), gated on the checklist above, not on the calendar.

## 💻 IDE Setup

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
