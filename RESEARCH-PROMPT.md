# pagehaul — Deep Research Prompt

> **Purpose:** Generate comprehensive, verified data for project improvements,
> positioning, and quality validation. Every finding must have a source.
> Speculation is forbidden — mark unverifiable claims as UNVERIFIED.
>
> **Output format:** One markdown file per topic in `docs/research/`.
> Use tables for comparisons, bullet points for findings, and blockquotes for
> direct quotes from sources. Always include source URLs.

---

## Research Methodology (applies to ALL topics)

### Research Loop Structure
Each topic contains 5-10 research loops. Each loop is one focused query
investigation. For every loop:

1. **Search 3+ sources** — official docs, GitHub issues/discussions, blog posts,
   Stack Overflow, npm/PyPI registries, HN threads, conference talks
2. **Cross-reference** — if two sources conflict, search for a third tiebreaker
3. **Verify dates** — prefer sources from 2024-2026; flag older info as "historical"
4. **Quantify** — numbers over adjectives. "50MB" not "lightweight." "2.3s" not "fast."
5. **Cite** — every factual claim gets a `[source](url)` link

### Cross-Topic Verification
Some claims appear in multiple topics. When a finding in one topic contradicts
something in another, flag it as:
```
⚠️ CONFLICT: Topic X says [A], but Topic Y says [B]. Resolution: [analysis]
```

---

## Topic 1: Competitor Analysis — crawl4ai, firecrawl, Jina, and Others

### Why This Matters
Our README makes direct comparison claims. If those numbers are wrong, we lose
credibility on launch. If we underestimate a competitor's strengths, we miss
improvements we should make.

### Loop 1: crawl4ai — Full Audit
- [ ] GitHub repo: stars, forks, last commit, release cadence, open issues count
- [ ] Current version and changelog (last 6 months)
- [ ] `pip install crawl4ai` — dependency count (direct + transitive), install size on disk
- [ ] Browser support: Chromium only? Firefox? System browsers?
- [ ] Supported output formats: markdown, JSON, structured extraction, tables
- [ ] RAM benchmarks: idle memory, during scrape, peak, after scrape (if documented or measurable)
- [ ] Pricing model: fully open source? Any cloud/API tier?
- [ ] Does it work on Android/Termux? Any issue reports?
- [ ] Token efficiency: markdown output size vs raw HTML for a standard page (if benchmarked)
- [ ] Self-update mechanism? Doctor/health command?
- [ ] Documentation quality: completeness, accuracy, examples that work
- [ ] Known limitations from GitHub issues (top 10 most-voted)
- [ ] Anti-bot capabilities: stealth mode, fingerprinting evasion, proxy support
- [ ] Crawl depth: single page vs multi-page crawl support
- [ ] JS rendering: how does it handle SPAs? Timeouts? Resource limits?

### Loop 2: firecrawl — Full Audit
- [ ] Same questions as Loop 1, plus:
- [ ] Cloud pricing tiers: free tier limits, paid tier costs, rate limits
- [ ] Self-hosted vs cloud: feature parity? What's different?
- [ ] Docker image size and startup time
- [ ] API surface: endpoints, parameters, response formats
- [ ] Team size, funding, company behind it
- [ ] Community size: Discord members, Twitter followers, HN mentions
- [ ] Comparison claims they make about competitors

### Loop 3: Jina Reader (r.jina.ai) — Full Audit
- [ ] API pricing, rate limits, free tier
- [ ] Output quality: markdown fidelity comparison with pagehaul
- [ ] JavaScript rendering: what engine? Headless browser or custom?
- [ ] Latency benchmarks: time to first token, time to full response
- [ ] Documentation quality
- [ ] Does it support CSS selector extraction?
- [ ] Rate limits on free tier
- [ ] Privacy: where does the data go? Is it proxied through Jina's servers?

### Loop 4: Other Notable Competitors
- [ ] Scrapling (Python) — anti-bot focus, features, community
- [ ] Scrapy + scrapy-playwright — the enterprise standard, why people use it
- [ ] node-crawler, puppeteer-cluster — Node.js ecosystem alternatives
- [ ] Browserless, ScraperAPI, ScrapingBee — cloud scraping APIs (pricing, features)
- [ ] ZenRows, Oxylabs, Bright Data — proxy/anti-detect services
- [ ] Readability.js (standalone) — content extraction without scraping

### Loop 5: Head-to-Head Benchmark Comparison
For each major competitor, find or estimate:
- [ ] Time to scrape a static HTML page (e.g., httpbin.org/html)
- [ ] Time to scrape a JS-rendered SPA (e.g., a React app)
- [ ] Memory usage during scrape
- [ ] Install size (disk)
- [ ] Dependencies count
- [ ] Time from "zero" to "first successful scrape" (install to output)
- [ ] Markdown output quality (readability, structure preservation, noise removal)

### Deliverable
`docs/research/01-competitor-analysis.md` — verified comparison table, strengths/weaknesses per competitor, gaps in our offering

---

## Topic 2: Browser Automation — Playwright & Puppeteer Deep Dive

### Why This Matters
Our balanced and heavy tiers depend entirely on playwright-core and puppeteer-extra.
If these have breaking changes, deprecations, or better alternatives, we need to know.

### Loop 1: playwright-core Current State (2026)
- [ ] Latest stable version and release date
- [ ] Breaking changes from v1.50 → current (especially for our usage patterns)
- [ ] Firefox support maturity: what works, known issues, performance vs Chromium
- [ ] `playwright-core` vs `playwright` — differences for headless CLI usage
- [ ] Firefox headless: does it use a real browser engine or a custom headless mode?
- [ ] Browser context isolation: best practices for concurrent scrapes from same browser
- [ ] Resource management: proper cleanup, `browser.close()` idempotency, zombie prevention
- [ ] Android/Linux: any official support or known issues?
- [ ] New APIs since v1.50 that we should adopt
- [ ] `page.route()` and request interception changes
- [ ] Memory optimization flags that actually work (vs placebo)

### Loop 2: Puppeteer-Extra & Stealth Plugin
- [ ] Latest versions of puppeteer-extra and puppeteer-extra-plugin-stealth
- [ ] Last commit date, maintenance status, open issues
- [ ] What detection vectors does stealth actually evade? (list each)
- [ ] What detection vectors does it NOT evade?
- [ ] Compatibility matrix: puppeteer-extra version ↔ puppeteer version ↔ Chromium version
- [ ] Firefox support: any plans, workarounds, or alternatives?
- [ ] Alternative stealth approaches:
  - `rebrowser-puppeteer-core` — what is it? How does it compare?
  - `puppeteer-real-browser` — does it exist?
  - `undetected-playwright` — status?
  - `playwright-extra` — does it exist? Status?
  - Patching navigator properties directly
- [ ] Is puppeteer-extra redundant if we have playwright-core with proper fingerprinting?

### Loop 3: Browser Detection & Versioning
- [ ] Minimum Chromium version that playwright-core 1.60+ supports
- [ ] Minimum Firefox version
- [ ] How Linux distros package browsers: apt, snap, flatpak, AUR — binary names and paths
- [ ] Chrome vs Chromium: API compatibility for playwright?
- [ ] Edge: fully Chromium-compatible for our use case?
- [ ] Version string output format per browser (Linux and macOS):
  - `chromium-browser --version`
  - `google-chrome-stable --version`
  - `firefox --version`
  - `microsoft-edge --version`
- [ ] Regex patterns to parse each version format reliably
- [ ] How to handle snap/flatpak wrapper paths (return wrapper, not actual binary)

### Loop 4: Anti-Bot Detection Landscape (2026)
- [ ] Major anti-bot systems: Cloudflare, DataDome, PerimeterX/HUMAN, Akamai Bot Manager
- [ ] How each detects headless browsers (signals used)
- [ ] TLS fingerprinting: how it works, how to evade
- [ ] JavaScript fingerprinting: navigator, WebGL, canvas, audio context
- [ ] Behavioral analysis: mouse movements, scroll patterns, timing
- [ ] How effective is puppeteer-extra-stealth against each system?
- [ ] Firefox vs Chromium: which is harder to fingerprint/detect?
- [ ] TLS impersonation: `curl_cffi` (Python) approach. Is there a Node.js equivalent?
  - `got-scraping` TLS randomization — how does it work? How effective?
- [ ] Research: `puppeteer-cluster` + stealth for high-volume anti-bot bypass

### Loop 5: Memory & Performance Optimization
- [ ] Chromium memory benchmarks: headless with various flag combinations
- [ ] Firefox memory benchmarks: headless mode, different resource levels
- [ ] Which `--disable-*` flags actually reduce memory? Evidence-based list
- [ ] `--disable-dev-shm-usage` — still needed in 2026?
- [ ] `--disable-gpu` — needed on headless Linux? On ARM? When is it harmful?
- [ ] Browser pool: keeping one browser alive for multiple scrapes vs fresh launch each time
  - Memory implications of each approach
  - Stability implications (leak accumulation)
- [ ] Memory leak patterns in long-running puppeteer/playwright sessions
- [ ] Best practices for browser process cleanup on crash/SIGTERM
- [ ] Chromium's `--single-process` flag — pros/cons, when to use
- [ ] Resource budget: what's the minimum RAM needed for each tier on a real device?

### Deliverable
`docs/research/02-browser-automation.md` — version compatibility matrix, stealth assessment, memory benchmarks, flag audit

---

## Topic 3: Content Quality & Extraction

### Why This Matters
Our quality scoring algorithm and content extraction pipeline determine whether
users get useful output. If the thresholds are wrong or the extraction misses
important content, the tool fails its core promise.

### Loop 1: Content Extraction Algorithms
- [ ] Mozilla Readability (our current): how it works, scoring algorithm internals
- [ ] Readability alternatives: `@mozilla/readability` vs `readability-extract` vs custom
- [ ] `trafilatura` (Python) — how does it compare? Can the algorithm be ported?
- [ ] `goose3`, `newspaper3k` — extraction approaches and quality
- [ ] What percentage of pages does Readability handle well? Common failure modes?
- [ ] Readability + turndown combination: any known issues or incompatibilities?
- [ ] Edge cases: pages with no `<article>` tag, pages with multiple articles, listicles
- [ ] Code block extraction: preserving syntax highlighting markers
- [ ] Table extraction fidelity: HTML tables → markdown tables → structured data

### Loop 2: Quality Scoring Research
- [ ] Text-to-link ratio as quality signal: academic papers, blog posts, proven approaches
- [ ] Content density scoring: text vs HTML tag ratio, text node depth
- [ ] Readability's internal scoring: Flesch-Kincaid, text-to-tag ratio, link density
- [ ] Login wall detection: what do real login walls look like in 2026? Patterns, class names
- [ ] Paywall detection: metered vs hard paywalls, detection patterns
- [ ] SPA detection: reliable markers for Next.js App Router, SvelteKit, Nuxt 3, Remix, Astro
- [ ] Quality threshold (our score ≥ 40): is this optimal? What do other tools use?
- [ ] The 70/30 weight split (text ratio vs length): is there a better split?
- [ ] Lightweight NLP approaches (no ML deps): can we improve scoring without adding weight?

### Loop 3: Markdown Conversion Quality
- [ ] turndown: latest version, known issues, custom rule patterns
- [ ] Alternatives: `markdown-js`, `showdown`, `marked` — comparison
- [ ] Handling: code blocks, tables, images, footnotes, math in markdown conversion
- [ ] Heading hierarchy: preserving H1-H6 structure, handling duplicate H1s
- [ ] Nested tables, iframes, `<details>/<summary>` — how to convert
- [ ] LLM-optimized markdown: what do AI agents actually prefer? (research from LLM docs)
- [ ] Token efficiency: how to measure actual token count vs character count

### Loop 4: Structured Data Extraction
- [ ] JSON-LD parsing best practices, common schema types
- [ ] OpenGraph protocol: current spec, new properties (2025-2026)
- [ ] Twitter Card meta tags: current vs deprecated, `twitter:` vs `og:`
- [ ] `schema.org` types most commonly used in JSON-LD (top 20)
- [ ] Microdata extraction: still used enough to warrant support?
- [ ] Table → CSV generation: edge cases (merged cells, nested tables, escaped quotes)
- [ ] Link extraction: deduplication correctness, relative URL resolution

### Loop 5: Output Format Innovation
- [ ] What output formats do competitors offer beyond markdown/html/json?
- [ ] LLM-optimized formats: are there better options than markdown for AI consumption?
- [ ] Structured output for RAG pipelines: schema design, metadata enrichment
- [ ] Streaming output: useful for CLI? For server mode?
- [ ] Diff output: detecting changes between scrapes (monitoring use case)
- [ ] YAML output: is there demand?
- [ ] PDF extraction: should we support it? How?

### Deliverable
`docs/research/03-content-quality.md` — extraction algorithm comparison, quality scoring alternatives, output format recommendations

---

## Topic 4: Security Hardening

### Why This Matters
We claim SSRF protection, safe defaults, and a solid threat model. If those claims
are wrong, we're a security liability. Users running this on their phones with
real URLs need trustworthy protection.

### Loop 1: SSRF Defense Deep Dive
- [ ] SSRF bypass techniques (2024-2026): DNS rebinding, IPv4-mapped IPv6, URL encoding tricks, octal IP, `0x` hex IP
- [ ] How production SSRF defenses work: AWS IMDSv2, GCP metadata, Azure IMDS
- [ ] TOCTOU in URL validation: validate-then-resolve vs resolve-then-validate
- [ ] Node.js SSRF prevention patterns from OWASP
- [ ] Our regex: what does it miss?
  - `[0:0:0:0:0:0:0:1]` (expanded IPv6 loopback)
  - `[::ffff:127.0.0.1]` (IPv4-mapped IPv6)
  - DNS rebinding (domain resolves to public IP at check time, private IP at connect time)
- [ ] Proper fix: resolve DNS first, then validate the resolved IP
- [ ] Libraries: `is-ip`, `ipaddr.js`, `node:net` — which handles all edge cases?
- [ ] DNS rebinding mitigation: pin the resolved IP for the duration of the connection

### Loop 2: Dependency Security Audit
- [ ] Run `npm audit` — document every finding by severity
- [ ] Known vulnerabilities in each direct dependency (last 2 years)
- [ ] Supply chain risk assessment: which deps have had incidents?
- [ ] `puppeteer-extra` maintenance status: bus factor, last review
- [ ] `got-scraping` — any security advisories? Maintenance status?
- [ ] `cheerio`, `turndown`, `jsdom` — any known CVEs?
- [ ] Lockfile importance: `package-lock.json` — do we have one? Should we?
- [ ] Automated audit setup: Dependabot, Renovate, Socket.dev — which is best for our use case?

### Loop 3: Browser Security
- [ ] `--no-sandbox` security implications: when safe vs dangerous
- [ ] Chromium sandbox on Linux: user namespace, seccomp-bpf — how it works
- [ ] Can we detect if sandbox is available and only disable when necessary?
- [ ] Browser process isolation: one browser per scrape vs shared browser instance
- [ ] Incognito vs persistent context: security implications for caching cookies
- [ ] Chromium `--disable-setuid-sandbox` vs `--no-sandbox` — difference?

### Loop 4: Network & Transport Security
- [ ] TLS certificate validation in Node.js: default behavior, common misconfigurations
- [ ] HTTP/2 fingerprinting: does it matter for anti-bot evasion?
- [ ] DNS-over-HTTPS: should a scraper support it?
- [ ] Connection pooling for batch mode: security implications, cookie leakage between URLs
- [ ] CORS on our server: `[::1]` (IPv6 localhost) — are we blocking it?

### Loop 5: File System & Process Security
- [ ] `--out` path validation: directory traversal prevention
- [ ] Cache directory permissions: should it be 0700?
- [ ] Temporary file cleanup after browser crashes
- [ ] Screenshot file naming: preventing overwrite attacks (path traversal in filename)
- [ ] Process cleanup: zombie Chromium/Firefox processes after crashes
- [ ] Signal handling: SIGTERM/SIGINT cleanup of browser child processes

### Deliverable
`docs/research/04-security-hardening.md` — verified threat model, specific vulnerabilities found, remediation steps with code examples

---

## Topic 5: CLI Best Practices & World-Class Features

### Why This Matters
We want `pagehaul` to feel like a tool built by a world-class team. That means
following established patterns from the best CLI tools, not reinventing wheels.

### Loop 1: Self-Update Mechanisms
- [ ] How do these implement self-update: `npm`, `nvm`, `rustup`, `fnm`, `volta`, `gh`
- [ ] npm: `npm update -g` pattern — pros/cons for a node CLI
- [ ] GitHub releases: download binary approach — how does rustup do it?
- [ ] In-process update: `update-notifier` npm package — how it works
- [ ] Security: signature verification, hash checking for downloaded binaries
- [ ] "You're running an old version" notifications: patterns and packages
- [ ] Breaking major version changes: how to handle gracefully
- [ ] Upgrade with patches: re-applying playwright-core patch after upgrade

### Loop 2: CLI UX Patterns
- [ ] Best `--help` implementations: commander.js, yargs, oclif, meow, citty
- [ ] Subcommand patterns: `pagehaul serve`, `pagehaul doctor`, `pagehaul upgrade`
- [ ] Progress indicators: `ora`, `listr2`, `progress`, custom spinners
- [ ] Color: `chalk` vs `picocolors` vs `kleur` — size, speed, maintenance
- [ ] Exit code standards: what codes should a scraper CLI use?
- [ ] Signal handling: SIGTERM, SIGINT, SIGHUP — patterns for server CLIs
- [ ] Config file locations: XDG Base Directory spec, `~/.config/pagehaul/`
- [ ] Shell completions: how to generate bash/zsh/fish for a Node.js CLI
- [ ] Man page generation: auto-generate from `--help` output

### Loop 3: `pagehaul doctor` Design
- [ ] How do `docker doctor`, `brew doctor`, `rustc --explain` work?
- [ ] Essential checks:
  - Node.js version meets minimum
  - Browser detected and version recent enough
  - playwright-core patched (for Termux)
  - Dependencies installed correctly
  - Cache directory writable
  - Network connectivity test
  - Port available (if server mode)
- [ ] Output format: ✅/❌ per check with fix instructions
- [ ] Platform-specific checks: Termux vs Linux vs macOS
- [ ] Quick-fix suggestions: automated repair vs manual instructions

### Loop 4: Logging & Verbosity
- [ ] Structured logging for CLI: `--json`, `--verbose`, `--quiet`
- [ ] How npm, yarn, pnpm handle verbosity levels
- [ ] Debug logging: `DEBUG` env var pattern vs `--verbose` flag
- [ ] Log formatting: machine-readable (JSON) vs human-readable
- [ ] Error presentation: stack traces for devs vs clean messages for users
- [ ] `LOG_LEVEL` env var convention

### Loop 5: Error Handling Patterns
- [ ] How quality CLIs present errors: prettier, eslint, tsc
- [ ] Custom error classes vs string throws
- [ ] Error codes: how to implement, document, and handle
- [ ] Retry UX: auto-retry vs user-facing retry messages
- [ ] Graceful degradation: showing partial results when some tiers fail
- [ ] "Did you mean...?" suggestions for common typos

### Loop 6: Feature Audit Against Top 20 CLI Tools
Audit these CLIs for feature parity: `npm`, `yarn`, `pnpm`, `rustup`, `cargo`, `docker`, `kubectl`, `gh`, `terraform`, `jq`, `ripgrep`, `fd`, `bat`, `exa`, `httpie`, `curl`, `wget`, `turbo`, `vitest`, `eslint`

For each, document:
- Self-update mechanism (yes/no/how)
- Doctor/health check (yes/no)
- Config file support (yes/no/where)
- Shell completions (yes/no/which shells)
- Plugin system (yes/no)
- JSON output mode (yes/no)
- Verbose/debug modes (yes/no/how many levels)
- Man page (yes/no)
- Exit code conventions (documented? which codes?)
- Signal handling (graceful shutdown? cleanup?)
- Progress indicators (yes/no/which package)
- Interactive prompts (yes/no)
- Color support + NO_COLOR (yes/no)
- Timeout handling (yes/no/configurable?)

### Deliverable
`docs/research/05-cli-best-practices.md` — feature comparison matrix, recommended packages, implementation patterns with code examples

---

## Topic 6: Platform & OS Specifics

### Why This Matters
We claim cross-platform support (Linux, macOS, Android/Termux). Every platform
has different browser paths, package managers, memory constraints, and gotchas.
If we get these wrong, users hit cryptic errors.

### Loop 1: Android/Termux Deep Dive
- [ ] Termux current state (2026): supported Android versions, common issues
- [ ] `pkg install chromium` on Termux: latest version, ARM binary quality, known crashes
- [ ] Playwright on Android: any official support? Community workarounds? Issue tracker
- [ ] Termux memory management: Doze mode, app休眠, battery optimization, `termux-wake-lock`
- [ ] Termux:API: notification, clipboard, sensor access
- [ ] Common Termux breakage after Android system updates
- [ ] termux-services vs cronie vs crond for background tasks
- [ ] Termux file system layout: where things are, permissions, storage access

### Loop 2: Linux Distribution Compatibility
- [ ] Browser packages across Ubuntu/Debian/Fedora/Arch: naming differences, paths
- [ ] snap/flatpak Chromium: does playwright detect it? Version format differences
- [ ] `/usr/bin/chromium-browser` vs `/usr/bin/chromium` vs `/snap/bin/chromium`
- [ ] Headless Chromium on server Linux: required system libraries (libnss, libatk, etc.)
- [ ] SELinux/AppArmor: implications for browser automation
- [ ] systemd service file: should we provide one for `pagehaul serve`?

### Loop 3: macOS Specifics
- [ ] Chrome/Chromium on macOS: Homebrew cask paths, direct download paths
- [ ] Firefox on macOS: Homebrew cask, direct paths
- [ ] macOS Gatekeeper: unsigned binary issues with playwright
- [ ] macOS Ventura+: sandbox restrictions, permission prompts for automation
- [ ] Apple Silicon (M1-M4): ARM binary availability for Chrome, Chromium, Firefox
- [ ] Homebrew cask detection: `brew list --cask | grep -E 'chrome|chromium|firefox|edge'`
- [ ] macOS `open -a` for browser detection as fallback

### Loop 4: Node.js Version Compatibility
- [ ] Node.js 24 LTS: current status, key features, EOL date
- [ ] Node.js 22 LTS: still supported? EOL date?
- [ ] `--experimental-test-module-mocks`: stability status, ETA for stable
- [ ] ES modules (.mjs): current best practices, gotchas
- [ ] `undici` versions bundled with Node 22 vs 24: API differences relevant to us
- [ ] `node:net` IPv6 handling differences across versions
- [ ] Minimum Node.js version we should support and why

### Loop 5: Installation Patterns
- [ ] `curl | bash` installers: security best practices, alternatives (shfmt, bashate)
- [ ] npm global install vs local install vs standalone binary
- [ ] Homebrew formula: how to create and maintain one
- [ ] Docker: container patterns for scraping tools
- [ ] CI/CD: GitHub Actions for npm publish, semantic-release
- [ ] `engines` field in package.json: how to enforce minimum Node version
- [ ] `.node-version` vs `.nvmrc` vs `.tool-versions`: compatibility across managers

### Deliverable
`docs/research/06-platform-compatibility.md` — OS-specific gotchas, path tables, version matrices, installation recommendations

---

## Topic 7: Performance Benchmarking & Metrics

### Why This Matters
Our README makes specific performance claims (RAM, latency, install size, token
savings). Without reproducible benchmarks, these are just marketing. With benchmarks,
they're a moat — no competitor publishes them.

### Loop 1: Benchmark Corpus Design
- [ ] How do web scraping benchmarks select test URLs?
- [ ] Page categories needed: static HTML, JS-heavy, SPA, paywalled, anti-bot, API-driven
- [ ] How many pages per category for statistical significance?
- [ ] Common benchmarks in the scraping space: WebPageTest, Lighthouse, custom
- [ ] HTTP Archive (httparchive.org): using it for realistic page samples
- [ ] Handling page changes over time: snapshot vs live testing
- [ ] Our current test targets: are they representative? (httpbin.org, example.com, wikipedia)
- [ ] What real-world pages would impress reviewers? (Hacker News, GitHub, Reddit, CNN, NYTimes)

### Loop 2: Memory Measurement Methodology
- [ ] `process.memoryUsage()`: RSS vs heap vs external vs arrayBuffers — which matters?
- [ ] Chromium subprocess memory: `/proc/[pid]/status`, `ps`, `child_process.pid`
- [ ] Shared memory between Node parent and browser child: how to account for it
- [ ] Peak memory vs steady-state: which to report?
- [ ] Measurement tools: `pidusage`, `process-cpu`, custom monitoring
- [ ] How to measure on Android: `/proc/meminfo`, `dumpsys meminfo`
- [ ] Reproducible methodology: same page, same conditions, multiple runs, p50/p95

### Loop 3: Latency Measurement
- [ ] End-to-end latency: how to measure accurately
- [ ] Network latency vs processing latency: how to separate
- [ ] Cold start vs warm start: browser already running vs fresh launch
- [ ] `process.hrtime.bigint()`: high-resolution timing in Node.js
- [ ] p50, p95, p99: which percentiles matter for scraping?
- [ ] Timeout behavior: what happens at 5s, 10s, 20s, 30s, 60s?

### Loop 4: Token Efficiency Measurement
- [ ] Accurate token counting: `tiktoken` / `js-tiktoken` vs character count / 4
- [ ] Actual token counts for markdown vs HTML for the same page
- [ ] Which LLM tokenizer to use for the benchmark? (GPT-4, Claude, Llama)
- [ ] How to design a fair comparison: same page, different output formats
- [ ] LLM context window costs: how much does token savings actually matter in $$$?
- [ ] Research: what do AI agent frameworks actually prefer as input format?

### Loop 5: Benchmark Infrastructure
- [ ] Node.js micro-benchmarking: `tinybench`, `benchmark.js`
- [ ] CLI benchmarking: `hyperfine` — how to use it for our CLI
- [ ] CI/CD benchmarks: `codspeed`, `benchmark-action/github-action-benchmark`
- [ ] Publishing results: transparent benchmark pages (like Criterion for Rust)
- [ ] Benchmark regression detection: how to catch performance regressions in PRs
- [ ] Reproducible environment: Docker, GitHub Actions runners, specific hardware

### Deliverable
`docs/research/07-benchmarking-methodology.md` — measurement protocols, corpus design, CI integration plan, target metrics

---

## Topic 8: Documentation & Positioning

### Why This Matters
First impressions are everything for an open-source launch. If our README has
wrong numbers, broken examples, or weak positioning, we lose credibility before
anyone runs a single command.

### Loop 1: Marketing Claim Verification
Audit every claim in README.md and QUICKSTART.md:
- [ ] "8 dependencies" — count transitive with `npm ls --all | wc -l`
- [ ] "40 real browser UAs" — count in ua.mjs (known: 32, not 40)
- [ ] "0MB idle" — measure with no active scrapes
- [ ] "5-10x token savings" — benchmark with real pages
- [ ] RAM/time table — benchmark each tier
- [ ] "runs on 2.7GB RAM device" — test on actual device or emulator
- [ ] "5-60MB install size" — measure `npm install` footprint (direct + transitive)
- [ ] "installs in seconds" — measure on different connection speeds
- [ ] Comparison table numbers for crawl4ai/firecrawl — verify each
- [ ] "70% of pages handled by HTTP tiers" — what's the source?

### Loop 2: Positioning Analysis
- [ ] Who actually uses local-first scraping tools? (developer surveys, GitHub discussions)
- [ ] AI agent builders: what do they actually need from a scraper?
- [ ] The "runs on a phone" use case: is there real demand? (Reddit, HN, Twitter, GitHub issues)
- [ ] Termux community: size,活跃度, demographics
- [ ] Positioning as "lightweight alternative" vs "the best scraper" — which resonates?
- [ ] How do successful open-source CLI tools position themselves?
- [ ] What's the unique value prop that no competitor claims?

### Loop 3: Documentation Quality Audit
- [ ] Every code example in README.md: do they actually work?
- [ ] QUICKSTART.md: can a new user follow it without errors?
- [ ] FAQ.md: are all answers accurate and current?
- [ ] TESTING.md: are test commands correct and runnable?
- [ ] CONTRIBUTING.md: are module references accurate?
- [ ] ADVANCED-USAGE.md: are all flags and env vars documented?
- [ ] Cross-device matrix: are the device specs accurate?

### Loop 4: Launch Strategy
- [ ] Show HN post: structure, timing, what works
- [ ] Reddit posts: which subreddits (r/commandline, r/node, r/programming)?
- [ ] Twitter/X: thread format, hashtags, timing
- [ ] GitHub: topics, description, social preview image, about section
- [ ] npm: package page optimization, keywords, README rendering
- [ ] Timing: best day/time for open-source launches

### Deliverable
`docs/research/08-documentation-positioning.md` — verified claims table, positioning strategy, launch checklist

---

## Topic 9: Dependency Health & Versioning

### Why This Matters
Our 8 direct dependencies are the foundation. If one is abandoned, has a CVE,
or breaks in a new version, our tool breaks. And "dependencies are pinned"
(SECURITY.md claim) is false — we use `^` ranges.

### Loop 1: Dependency Health Audit
For each of our 8 direct dependencies, research:
- [ ] `got-scraping@^4.2.1`: latest version, last publish, open issues, bus factor, alternatives
- [ ] `puppeteer-extra@^3.3.6`: maintenance status, compatibility with current Chromium
- [ ] `puppeteer-extra-plugin-stealth@^2.11.2`: maintenance status, known detection gaps
- [ ] `playwright-core@^1.60.0`: release cadence, breaking change frequency
- [ ] `cheerio@^1.2.0`: stability, API surface, alternatives
- [ ] `@mozilla/readability@^0.6.0`: breaking changes from 0.5.x, compatibility
- [ ] `jsdom@^25.0.0`: stability, memory usage, alternatives
- [ ] `turndown@^7.2.4`: maintenance status, plugin ecosystem

### Loop 2: Transitive Dependency Audit
- [ ] Run `npm ls --all` — count total transitive dependencies
- [ ] Which transitive deps are the largest? (bundlephobia)
- [ ] Any transitive deps with known vulnerabilities?
- [ ] Which transitive deps have `^` or `>=` ranges (floating versions)?
- [ ] Are there dependency conflicts or peer dependency warnings?
- [ ] How does `puppeteer-extra-plugin-stealth` pull in puppeteer? Through what chain?

### Loop 3: Versioning Strategy
- [ ] Semver best practices for CLI tools
- [ ] When to use 0.x vs 1.0.0: honest signaling vs marketing
- [ ] How to communicate "first public release" to users
- [ ] CHANGELOG best practices (keep-a-changelog.com)
- [ ] How to version a tool that wraps other versioned tools (browsers)
- [ ] Pre-release tags: `-alpha`, `-beta`, `-rc` — when to use each

### Loop 4: `package.json` Best Practices
- [ ] Required fields for npm CLI tools: `bin`, `files`, `exports`, `engines`
- [ ] npm provenance: what is it? Should we enable it?
- [ ] `publishConfig`, `prepublishOnly`, `postpublish` hooks
- [ ] `npm pack` and dry-run publish: how to test before publishing
- [ ] `.npmignore` vs `files` field: which approach?
- [ ] License field: are all dependency licenses compatible?

### Loop 5: Lockfile Strategy
- [ ] `package-lock.json`: when to commit, when to gitignore
- [ ] Reproducible builds: why lockfiles matter for CLI tools
- [ ] `npm ci` vs `npm install`: behavioral differences
- [ ] How to handle lockfile merge conflicts
- [ ] Should we pin exact versions instead of `^` ranges?

### Deliverable
`docs/research/09-dependency-versioning.md` — health audit, versioning strategy, publishing checklist, lockfile recommendation

---

## Execution Notes

### Recommended Order
1. **Topic 9** (Dependencies) — grounds feasibility, reveals vulnerabilities early
2. **Topic 1** (Competitors) — grounds positioning, reveals gaps
3. **Topic 2** (Browser Automation) — our core technical claim
4. **Topic 4** (Security) — before any public release
5. **Topic 7** (Benchmarks) — grounds performance claims
6. **Topic 3** (Content Quality) — grounds extraction quality
7. **Topic 5** (CLI Features) — grounds the TODO feature list
8. **Topic 6** (Platform Compat) — grounds cross-platform claims
9. **Topic 8** (Documentation) — grounds the launch

### What To Do With Results
Each deliverable feeds into TODO.md:
- **Bugs found** → Loop 1 (Bug Hunting)
- **Competitor gaps** → Loop 2 (Council Consultation)
- **Security fixes** → Immediate implementation
- **Benchmark results** → README claim verification
- **Feature gaps** → TODO.md item 1d
- **Dependency issues** → TODO.md item 2

### Quality Bar
Every finding needs:
- **Source URL** (no anonymous claims)
- **Date** (no "as of 2022" without checking if it's still true)
- **Confidence level** (verified / probable / unverified)
- **Actionability** (what should pagehaul do about it?)
