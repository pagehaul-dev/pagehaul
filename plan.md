# PLAN: Scrapling Gap Closure — Strategic Feature Parity

> Goal: Close the critical feature gaps identified in the Scrapling gap analysis while preserving pagehaul's lightweight positioning (2.7GB RAM, 8 runtime deps, MIT) | Architecture: 4 phases — core infra → fingerprint hardening → Cloudflare solving → advanced crawling | Tasks: 11 | Phases: 4

## Forcing Questions (Answered)

1. **Is the goal specific enough to verify?** Yes — each task has a `cd src && npm test` gate plus task-specific verification commands.
2. **Am I decomposing because the code demands it?** Yes — each task touches a different module boundary with clean interfaces.
3. **What am I NOT doing?** Full Scrapy-like spider framework, Python ecosystem integration, Docker images, adaptive element relocation, XPath selector support, interactive shell, documentation site, real_chrome mode, async API surface, or any feature that requires new npm dependencies beyond what's listed.
4. **Can a fresh agent follow Task N?** Each task has exact file paths, line ranges, interfaces, and verification commands.

## Strategic Positioning

Pagehaul's differentiation vs Scrapling:
- **Lightweight**: 8 runtime deps + 2 optional vs heavy Python stack, runs on $5 VPS and phone
- **Security-first**: SSRF protection, URL redaction, XSS sanitization (Scrapling has none)
- **Auto-escalation**: 4-tier system with quality scoring (Scrapling requires manual fetcher selection)
- **MCP server**: Built-in, 3 tools (Scrapling has none)
- **CLI batch mode**: `--batch` flag (Scrapling only accepts one URL)

**Strategy:** Add the features that matter most to users WITHOUT becoming Scrapling. Skip features that require heavy deps, complex infrastructure, or conflict with the lightweight positioning.

---

## Codebase Measurements

| File | Current Lines | Target After | Notes |
|------|--------------|--------------|-------|
| `src/lib/fetch.mjs` | 165 | ~175 | Add Google referer + ad domain blocking to HTTP tiers |
| `src/lib/browser.mjs` | 455 | ~520 | Add fingerprint evasion + session support to browser tiers |
| `src/lib/proxy.mjs` | 65 | ~120 | Add weighted/random strategies |
| `src/lib/checkpoint.mjs` | N/A — new | ~180 | Crawl state serialization + resume |
| `src/lib/session.mjs` | N/A — new | ~150 | Persistent browser sessions |
| `src/lib/turnstile.mjs` | N/A — new | ~200 | Cloudflare Turnstile/interstitial solver |
| `src/lib/engine.mjs` | 82 | ~120 | Add resolveTier + session-aware tier options |
| `src/scrape.mjs` | 599 | ~650 | Add --checkpoint, --session flags |
| `src/serve.mjs` | 444 | ~480 | Forward new crawl options in HTTP API |
| `src/lib/crawl.mjs` | 157 | ~200 | Add checkpoint integration + mixed-mode routing |
| `src/lib/retry.mjs` | 87 | ~120 | Add per-domain rate limiter |
| `src/tests/checkpoint.test.mjs` | N/A — new | ~120 | Checkpoint unit tests |
| `src/tests/session.test.mjs` | N/A — new | ~80 | Session unit tests |
| `src/tests/turnstile.test.mjs` | N/A — new | ~100 | Turnstile solver tests |
| `src/tests/proxy-extra.test.mjs` | N/A — new | ~60 | Proxy strategy tests |
| `src/tests/integration-crawl.test.mjs` | N/A — new | ~120 | Integration tests |

**Total new code:** ~890 lines across 5 new files + ~350 lines added to existing files
**Total new tests:** ~480 lines across 5 new test files
**Net impact:** ~1,370 lines new code (source + tests)

## Global Constraints

- **SSRF:** All URL validation through `src/lib/ssrf.mjs`. Never bypass. Every new fetch function MUST call `validateUrl()` or `validateFinalUrl()` before network I/O.
- **RAM budget:** 2.7GB hard cap. Browser tiers already use ~200-350MB. New features MUST NOT increase per-request memory by >10MB.
- **No new runtime dependencies** without justification. The 8 existing deps stay. New features use Node.js built-ins, Playwright CDP, or cheerio (already installed).
- **Each task = one atomic commit:** `git revert HEAD` is the rollback for every task.
- **All tests must pass before commit:** `cd src && npm test` → all green.
- **YAGNI:** Do not build abstractions for features that don't exist yet. Each task builds the minimum needed.
- **Ponytail compliance:** Simplest solution that works. No factory patterns, no DI containers, no plugin systems unless the task genuinely needs 3+ implementations.
- **File size:** No file exceeds 500 lines (soft) / 800 lines (hard). Decompose if approaching limits.
- **Function size:** No function exceeds 50 lines. Extract helpers.
- **File permissions:** All checkpoint files use `0o600`. All session directories use `0o700`. Sensitive data at rest must be owner-only readable.

## Out of Scope

- **Full Scrapy-like spider framework** — Pagehaul's BFS + MCP covers most use cases; full framework is overkill for the lightweight positioning
- **Adaptive element relocation** — HIGH complexity, SQLite dependency, unique to Scrapling but not essential for pagehaul's CLI-focused users
- **XPath selector support** — cheerio has basic XPath; not worth a dedicated feature for CLI output
- **Docker images** — separate infrastructure concern, not a code feature
- **Interactive shell** — REPL is a different product category
- **real_chrome mode** — trivial flag, low value, can add later if requested
- **find_similar() / find_by_text()** — DOM traversal features more relevant to Scrapling's Python API; pagehaul outputs Markdown/JSON
- **Auto selector generation** — debugging tool, not a feature
- **CrawlSpider / SitemapSpider templates** — convenience wrappers, not core value
- **Documentation site** — separate concern from feature implementation
- **New npm dependencies** — all features use existing deps or Node.js built-ins
- **JSONL streaming export (gap 3.3)** — separate streaming concern, not covered in this plan

## Dependency Graph

```
Phase 1 (core infrastructure — all independent, can run in parallel):
  Task 1 (checkpoint/resume) ────── no deps, self-contained
  Task 2 (proxy strategies) ─────── no deps, self-contained
  Task 3 (persistent sessions) ──── no deps, self-contained

Phase 2 (fingerprint hardening — no code deps on Phase 1):
  Task 4 (WebRTC) ────────────────── no code deps on Phase 1
  Task 5 (canvas fingerprint) ────── no code deps on Phase 1
  Task 6 (Google referer + ad block) ─ no code deps on Phase 1

Phase 3 (Cloudflare solving — independent, isolated module):
  Task 7 (Turnstile solver) ──────── no deps, isolated in turnstile.mjs

Phase 4 (advanced crawling — depends on Phase 1):
  Task 8 (mixed-mode routing) ────── depends on Task 1 (checkpoint) AND autoEscalate from engine.mjs
  Task 9 (per-domain throttling) ──── no code deps, but logically part of crawl system
  Task 10 (serve.mjs/mcp.mjs API) ── depends on Tasks 1, 8, 9 (for crawl option forwarding)
  Task 11 (integration tests) ────── depends on Tasks 1-10
```

**Parallelizable:** Tasks 1-7 are all independent. Tasks 8-9 are independent of each other but depend on Phase 1. Task 10 depends on 1, 8, 9. Task 11 depends on everything.
**Critical path:** Task 1 → Task 8 → Task 10 → Task 11.

---

## Phase 1: Core Infrastructure

### Task 1: Add checkpoint/resume for long-running crawls

**Files to create:**
- `src/lib/checkpoint.mjs` (N/A — new file, ~180 lines)
- `src/tests/checkpoint.test.mjs` (N/A — new file, ~120 lines)

**Files to modify:**
- `src/scrape.mjs` (currently 599 lines → target ~640 lines) — add `--checkpoint` and `--checkpoint-path` CLI flags
- `src/lib/crawl.mjs` (currently 157 lines → target ~190 lines) — integrate checkpoint saves during BFS traversal

**Context:** Scrapling's pause/resume with checkpointing (§3.2) is rated HIGH value. Long-running crawls that crash or are interrupted lose all progress. Checkpointing serializes BFS queue + visited set + partial results to disk. On restart, the crawl resumes from the checkpoint instead of starting over. This is the single highest-impact feature for crawl reliability.

**Design decision:** Checkpoint to a single JSON file per crawl (not SQLite — that's a new dependency). The file contains: `{ version: 1, queue: string[], visited: string[], results: CrawlResult[], head: number, meta: object }` where `CrawlResult = { url: string, html: string, depth: number, links: string[] }`. Write every N URLs (configurable, default 10) to avoid excessive I/O. Use atomic write (write to .tmp with `0o600` perms, rename) to prevent corruption on crash. **Checkpoint path is deterministic** — derived from a SHA256 hash of the seed URL, not a timestamp — so the same URL always maps to the same checkpoint file, enabling resume. Users can also specify an explicit path via `--checkpoint-path`. **RAM note:** `results[]` accumulates full HTML per page — with 50 pages at ~1MB each, checkpoint JSON alone could reach 50MB. This is acceptable for disk but the in-memory accumulation is bounded by `maxPages`.

**Interfaces:**
- Consumes: BFS queue from `crawl.mjs`, visited set from `crawl.mjs`, partial results from crawl pipeline
- Produces: Checkpoint file on disk, checkpoint restore function for crawl.mjs

**Interface (written in full, language-appropriate):**
```javascript
// checkpoint.mjs exports
import { createHash } from 'crypto';

export function saveCheckpoint(checkpointPath, state) → void
// state = { version: 1, queue: string[], visited: string[],
//   results: {url: string, html: string, depth: number, links: string[]}[],
//   head: number, meta: object }
// Writes to checkpointPath.tmp with mode 0o600, then renames atomically
// visited Set<string> is serialized as string[] on save, deserialized back to Set on load
// ALL URLs in queue/visited/results MUST be pre-normalized via crawl.mjs norm() before calling
// this function — raw URLs break BFS dedup on resume (visited uses norm(), queue does not)
// Redaction is only for logging, not for checkpoint storage

export function loadCheckpoint(checkpointPath) → object | null
// Returns parsed state or null if no checkpoint exists
// Validates JSON structure AND version field (must be === 1)
// Reconstructs visited from string[] back to Set<string>

export function hasCheckpoint(checkpointPath) → boolean
// Returns true if file exists, parses as JSON, and has both `queue` and `head` fields

export function createCheckpointPath(seedUrl, outputDir) → string
// Generates DETERMINISTIC checkpoint path from seed URL hash
// Format: {outputDir}/.checkpoint-{sha256(seedUrl).slice(0,12)}.json
// Same seed URL always produces same path — enables resume
// Validates outputDir is within cwd or home (path traversal guard matching scrape.mjs lines 198-207)
```

**Steps:**
1. Create `src/lib/checkpoint.mjs` with `saveCheckpoint`, `loadCheckpoint`, `hasCheckpoint`, `createCheckpointPath`
2. Add `--checkpoint` flag to CLI args in `src/scrape.mjs` (add to args parsing section, near existing `--out` flag)
3. Add `--checkpoint-path <file>` flag for explicit resume path (overrides deterministic path)
4. Add `--checkpoint-interval <n>` flag (default 10) for how often to write checkpoints during crawl
5. In `src/scrape.mjs` `runCrawl()` function (~line 410-441): thread `checkpoint`, `checkpointPath`, and `checkpointInterval` into the `crawl()` call options at line 428. This is the critical glue between CLI flags and the crawl engine — without this step, the flags are parsed but never forwarded.
6. In `crawl.mjs`, at function entry: if checkpoint path exists (explicit or auto-detected), call `loadCheckpoint()` and restore queue + visited + results + head pointer. **CHECKPOINT FORMAT:** All URLs stored in checkpoint MUST be normalized via crawl.mjs's `norm()` function (line 14-23) before serialization. On restore, the `visited` set is reconstructed from normalized URLs, ensuring BFS dedup works correctly after resume. This prevents double-visits or missed dedup caused by raw-URL/checkpoint interaction with normalized-URL BFS.
7. In `crawl.mjs`, add checkpoint save call inside BFS loop: every `checkpointInterval` URLs (default 10), call `saveCheckpoint()` with current BFS state including `head` pointer. All URLs in queue, visited, and results are stored normalized.
8. On crawl completion, delete the checkpoint file in `runCrawl()` (in `scrape.mjs`) after the `for await` loop completes — the generator doesn't have a "completion" event, so cleanup belongs to the caller. Use a try/finally around the `for await` loop.
9. In `src/scrape.mjs` `printHelp()` (in `src/lib/args.mjs`): add `--checkpoint`, `--checkpoint-path`, and `--checkpoint-interval` to the help text
10. Create `src/tests/checkpoint.test.mjs` — test save/load roundtrip, atomicity (corrupt .tmp file), empty checkpoint, deterministic path (same URL → same path), head pointer preservation, file permissions check, normalized URL storage (verify raw URL is NOT stored)
11. Verify → `cd src && node -e "import('./lib/checkpoint.mjs').then(m => console.log(Object.keys(m).join(', ')))"` → expected: `saveCheckpoint, loadCheckpoint, hasCheckpoint, createCheckpointPath`
12. Gate → `cd src && npm test` → expected: all pass (existing + new tests)
13. Commit → `feat(checkpoint): add checkpoint/resume for long-running crawls`

**Scope boundary:** Do NOT modify `src/lib/fetch.mjs`, `src/lib/browser.mjs`, `src/lib/engine.mjs`, or `src/lib/format.mjs`. Do NOT add SQLite or any new dependency. Do NOT change the crawl termination logic — only add save/restore around the existing BFS.

---

### Task 2: Add weighted/random proxy rotation strategies

**Files to create:**
- `src/tests/proxy-extra.test.mjs` (N/A — new file, ~60 lines)

**Files to modify:**
- `src/lib/proxy.mjs` (currently 65 lines → target ~120 lines) — add strategy extensibility

**Context:** Scrapling's `ProxyRotator` (§1.9) supports cyclic and custom rotation strategies. Pagehaul already has basic round-robin (`createRotator`). The gap: no weighted selection (some proxies are faster/more reliable), no random selection (round-robin is predictable). Adding strategy extensibility to the existing rotator is a LOW-complexity change with MEDIUM value.

**Design decision:** Add `strategy` parameter to `createRotator()`: `'round-robin'` (existing default), `'random'` (uniform random), `'weighted'` (accept weights array). No external deps — just Math.random() and weighted sampling. Keep the interface backward-compatible: existing callers get round-robin by default.

**Interfaces:**
- Consumes: `scrape.mjs` (the only current caller of `createRotator`)
- Produces: Extended rotator with strategy support, backward-compatible

**Interface (written in full, language-appropriate):**
```javascript
// Updated proxy.mjs exports — existing functions unchanged, new params added
export function createRotator(proxies, options = {}) → { next: () => string|null, count: number }
// options.strategy: 'round-robin' (default) | 'random' | 'weighted'
// options.weights: number[] — required when strategy='weighted', same length as proxies

export function pickWeighted(items, weights, rng?) → item
// Weighted random selection. rng defaults to Math.random.
// Validates items.length === weights.length, throws if mismatch.
// Used internally by createRotator, also exported for advanced use.
// For deterministic tests, pass a seeded PRNG function as rng (e.g. a simple LCG).
```

**Steps:**
1. In `src/lib/proxy.mjs`, add `pickWeighted(items, weights, rng)` helper function with length validation
2. Update `createRotator(proxies, options)` to accept `options.strategy` and `options.weights`
3. Implement `'random'` strategy: `proxies[Math.floor(rng() * proxies.length)]`
4. Implement `'weighted'` strategy: use `pickWeighted` with provided weights
5. Default remains `'round-robin'` — zero breaking change
6. Create `src/tests/proxy-extra.test.mjs` — test random strategy (distribution over 1000 picks), weighted strategy (skew verification), backward compatibility (default = round-robin), seed determinism, input validation (mismatched lengths)
7. Verify → `cd src && node -e "import('./lib/proxy.mjs').then(m => console.log(Object.keys(m).join(', ')))"` → expected: `loadProxyList, createRotator, redactProxy, pickWeighted`
8. Gate → `cd src && npm test` → expected: all pass
9. Commit → `feat(proxy): add weighted and random rotation strategies`

**Scope boundary:** Do NOT modify `src/lib/fetch.mjs`, `src/lib/engine.mjs`, `src/scrape.mjs`, or `src/lib/crawl.mjs`. The rotator is a utility — callers opt in via the new options parameter. Do NOT add any dependency.

---

### Task 3: Add persistent browser sessions

**Files to create:**
- `src/lib/session.mjs` (N/A — new file, ~150 lines)
- `src/tests/session.test.mjs` (N/A — new file, ~80 lines)

**Files to modify:**
- `src/scrape.mjs` (currently 599 lines → target ~620 lines) — add `--session` CLI flag
- `src/lib/browser.mjs` (currently 455 lines → target ~475 lines) — add session support in `launchScrape()`

**Context:** Scrapling's `FetcherSession`, `StealthySession`, `DynamicSession` (§4.1) maintain cookies, user data directories, and proxy rotation across requests. Pagehaul is stateless — each request is independent. Persistent sessions are rated HIGH value because they enable authenticated scraping (login-required sites) and reduce overhead for multi-page scrapes.

**Design decision:** Use Playwright's `userDataDir` option for persistent browser state (cookies, localStorage, cache). The session module manages named session directories under `~/.pagehaul/sessions/`. Sessions are created on first use, reused on subsequent `--session <name>` calls. **Session directories are created with `0o700` permissions** (owner-only access) because they contain browser cookies, auth tokens, and cached credentials.

**SECURITY WARNING:** `--session` persists ALL browser state including cookies, localStorage, IndexedDB, saved passwords, and autofill data. Session directories contain sensitive authentication data. Use `--session-clear` when done. Do NOT share session directories.

**Interfaces:**
- Consumes: `launchScrape()` in `browser.mjs` (the function that creates browser contexts), `--session` CLI flag (from `scrape.mjs`)
- Produces: Named persistent sessions with state persistence

**Interface (written in full, language-appropriate):**
```javascript
// session.mjs exports
export function getSessionDir(sessionName) → string
// Returns absolute path to session directory: ~/.pagehaul/sessions/{name}
// Creates directory with mode 0o700 if it doesn't exist

export function clearSession(sessionName) → void
// Deletes the session directory and all stored state

export function listSessions() → string[]
// Returns names of all existing sessions

export function hasSession(sessionName) → boolean
// Quick check if session directory exists and is non-empty
```

**In browser.mjs, the integration point is `launchScrape()` (line 345), NOT the tier wrappers:**
```javascript
// CRITICAL: Playwright's browser.newContext() does NOT accept userDataDir.
// Persistent sessions require browserType.launchPersistentContext(userDataDir),
// which returns a BrowserContext directly (no separate Browser object).
//
// In launchScrape(), the engine loop (lines 378-405) must branch:
//   - Session mode: call engine.launchPersistentContext(userDataDir) → BrowserContext
//   - Normal mode:  call engine.launch() → Browser → createIncognitoBrowserContext() → BrowserContext
//
// The finally block must adapt: session mode only closes context (no separate browser).
// The _buildBrowserEngines() function must expose launchPersistentContext on the engine objects.

async function launchScrape(url, { flags, session, ... }) {
  // ...
  for (let idx = 0; idx < engines.length; idx++) {
    const engine = engines[idx];
    let browser, context;
    try {
      if (session) {
        const userDataDir = getSessionDir(session);
        // launchPersistentContext returns context directly, no separate browser
        context = await engine.launchPersistentContext(userDataDir);
        // Note: browser is undefined in session mode — no browser.close() needed
      } else {
        browser = await engine.launch();
        context = await browser.createIncognitoBrowserContext();
      }
      // ... extractFromContext(context, url, ...) — same for both paths
    } finally {
      if (context) { try { await context.close(); } catch {} }
      if (browser) { try { await browser.close(); } catch {} } // undefined in session mode
    }
  }
}
```

**Steps:**
1. Create `src/lib/session.mjs` with `getSessionDir`, `clearSession`, `listSessions`, `hasSession`
2. Add `--session <name>` flag to CLI args in `src/scrape.mjs`
3. Add `--session-clear <name>` flag to CLI args in `src/scrape.mjs` — calls `clearSession(name)` then exits
4. In `src/lib/browser.mjs`, modify `launchScrape()` (NOT `scrapeBalanced`/`scrapeHeavy`) to check `options.session` — when set, use `engine.launchPersistentContext(userDataDir)` instead of `engine.launch()` + `createIncognitoBrowserContext()`. Update `_buildBrowserEngines()` to expose `launchPersistentContext` on engine objects. Update `finally` block to handle session mode (no browser to close).
5. Create `src/tests/session.test.mjs` — test directory creation with 0o700 perms, session listing, clearing, has-check
6. Verify → `cd src && node -e "import('./lib/session.mjs').then(m => console.log(Object.keys(m).join(', ')))"` → expected: `getSessionDir, clearSession, listSessions, hasSession`
7. Gate → `cd src && npm test` → expected: all pass
8. Commit → `feat(session): add persistent browser sessions`

**Scope boundary:** Do NOT modify `src/lib/fetch.mjs` (HTTP tiers don't use browser sessions). Do NOT modify `src/serve.mjs`. Do NOT implement `cdp_url` connection (§4.2 — separate feature). Do NOT change the default stateless behavior — sessions are opt-in only. Do NOT modify `scrapeBalanced` or `scrapeHeavy` directly — session logic goes in `launchScrape()`.

---

## Phase 2: Fingerprint Hardening

### Task 4: Add WebRTC leak prevention

**Files to modify:**
- `src/lib/browser.mjs` (currently 455 lines → target ~470 lines) — add WebRTC flag to browser launch
- `src/scrape.mjs` (currently 599 lines → target ~605 lines) — add `--block-webrtc` CLI flag

**Context:** WebRTC leak prevention (§1.4) is rated MEDIUM value with LOW complexity. It prevents real IP leaks when using proxies — the IP leak bypasses proxy anonymity entirely.

**Design decision:** WebRTC blocking is a single Chromium flag: `--disable-webrtc`. Note: `--disable-background-networking` is already in `CHROMIUM_BASE_FLAGS` (browser.mjs line 95) — do NOT add it again.

**DoH was deliberately dropped:** DNS-over-HTTPS was removed for two reasons: (1) SSRF divergence — DoH can resolve domains to different IPs than system DNS, creating a bypass path where SSRF validation passes but fetch connects to a private IP; (2) Node.js `dns` module does not support DoH natively — implementing it requires an HTTP fetch to a Cloudflare API endpoint, contradicting the zero-deps constraint. The security risk outweighs the privacy benefit for a CLI tool.

**Interfaces:**
- Consumes: Browser launch arguments from `browser.mjs`
- Produces: Browser launch with WebRTC disabled when opted in

**Interface (written in full, language-appropriate):**
```javascript
// browser.mjs — add WebRTC flag (single flag, NOT --disable-background-networking which already exists)
const WEBRTC_FLAGS = ['--disable-webrtc'];
// Applied when options.blockWebrtc is true (default: false)
// Merged into flags array before engine.launch()
```

**Steps:**
1. In `src/lib/browser.mjs`, add `WEBRTC_FLAGS` array with only `--disable-webrtc` and conditionally apply when `options.blockWebrtc` is set
2. In `src/scrape.mjs`, add `--block-webrtc` CLI flag
3. Verify → `cd src && node -e "import('./lib/browser.mjs').then(m => console.log('OK'))"` → expected: `OK`
4. Gate → `cd src && npm test` → expected: all pass
5. Commit → `feat(fingerprint): add WebRTC leak prevention`

**Scope boundary:** Do NOT modify `src/lib/ssrf.mjs` or `src/lib/fetch.mjs`. Do NOT add canvas fingerprint noise yet (that's Task 5). Do NOT change default behavior — WebRTC blocking is opt-in via CLI flag.

---

### Task 5: Add canvas fingerprint noise injection

**Files to modify:**
- `src/lib/browser.mjs` (currently 455 lines → target ~490 lines) — add CDP injection for canvas noise

**Context:** Canvas fingerprint noise (§1.3) is rated MEDIUM value with MEDIUM complexity. Canvas is a primary fingerprint vector — WAFs and anti-bot systems compare canvas output against known browser fingerprints. Injecting random noise makes the fingerprint non-deterministic, preventing reliable identification.

**Design decision:** Use Playwright's `page.addInitScript()` to inject a JavaScript snippet that overrides `CanvasRenderingContext2D.prototype.getImageData()` to add random noise to pixel data. The noise is `Math.floor(Math.random() * 3) - 1` which produces uniformly distributed {-1, 0, +1} per channel — invisible to humans, fatal to fingerprinting.

**CRITICAL: The noise function must use `Math.floor(Math.random() * 3) - 1`, NOT `(Math.random() * 2 - 1) | 0`.** The bitwise OR truncates toward zero, making `| 0` always produce 0 for values in (-1, 1). The `Math.floor` approach produces correct uniform noise.

**Interfaces:**
- Consumes: Playwright page from `extractFromContext()` in `browser.mjs` (line 249: `const page = await context.newPage()`)
- Produces: Browser pages with canvas noise injection when `options.canvasNoise` is set

**Interface (written in full, language-appropriate):**
```javascript
// browser.mjs — add canvas noise injection function
const CANVAS_NOISE_SCRIPT = `
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function(...args) {
    const imgData = origGetImageData.apply(this, args);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      // CRITICAL: Math.floor(Math.random() * 3) - 1 produces {-1, 0, +1} uniformly
      // Do NOT use (Math.random() * 2 - 1) | 0 — bitwise OR truncates to 0
      data[i]     = Math.min(255, Math.max(0, data[i]     + (Math.floor(Math.random() * 3) - 1)));
      data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + (Math.floor(Math.random() * 3) - 1)));
      data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + (Math.floor(Math.random() * 3) - 1)));
    }
    return imgData;
  };
`;

// Applied via page.addInitScript(CANVAS_NOISE_SCRIPT) when options.canvasNoise is true
```

**Steps:**
1. In `src/lib/browser.mjs`, add `CANVAS_NOISE_SCRIPT` constant with the corrected noise function
2. In `extractFromContext()` (line 239), between setting HTTP headers (line 253) and registering block patterns (line 256), add: `if (opts.canvasNoise) await page.addInitScript(CANVAS_NOISE_SCRIPT);`. The `canvasNoise` option must be forwarded through `launchScrape()` → `extractFromContext()` opts.
3. In `src/scrape.mjs`, add `--canvas-noise` CLI flag
4. Verify → `cd src && node -e "import('./lib/browser.mjs').then(m => console.log('OK'))"` → expected: `OK`
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `feat(fingerprint): add canvas fingerprint noise injection`

**Scope boundary:** Do NOT modify `src/lib/fetch.mjs` (HTTP tiers don't run JavaScript). Do NOT modify `src/lib/ssrf.mjs`. Do NOT implement WebGL control (§1.6 — too low value). Do NOT implement locale/timezone spoofing (§1.7 — too low value). Keep the noise injection script under 20 lines.

---

### Task 6: Add Google referer spoofing + ad/tracker blocking

**Files to modify:**
- `src/lib/fetch.mjs` (currently 165 lines → target ~180 lines) — add referer header + ad block list
- `src/scrape.mjs` (currently 599 lines → target ~610 lines) — add CLI flags

**Context:** Google referer spoofing (§1.8) is TRIVIAL complexity with LOW value — it sets `Referer: https://www.google.com/` header. Ad/tracker blocking (§1.10) blocks known ad domains. Both improve success rates.

**Design decision:** Google referer is a single header injection. Ad blocking is a static domain list (~100 entries). `isAdDomain` MUST parse the URL with `new URL(url)` and match against `url.hostname` — naive substring matching would block legitimate URLs containing ad domain strings as path components. Both are opt-in via CLI flags. Crawl.mjs option threading (`_fetchLight(url)` → `_fetchLight(url, options)`) is NOT in this task — Task 8 handles the full crawl.mjs fetch refactoring.

**Interfaces:**
- Consumes: Fetch options from `fetch.mjs`
- Produces: Modified request headers + URL filtering

**Interface (written in full, language-appropriate):**
```javascript
// fetch.mjs — add referer header option
// In fetchUltraLight and fetchLight, when options.googleSearch is true:
const headers = { ...options.headers, 'Referer': 'https://www.google.com/' };

// fetch.mjs — add ad domain filter
const AD_DOMAINS = new Set([
  'doubleclick.net', 'googlesyndication.com', 'google-analytics.com',
  'googletagmanager.com', 'facebook.com', 'connect.facebook.net',
  'twitter.com', 'ads.twitter.com', 'amazon-adsystem.com',
  // ... ~100 entries total
]);

export function isAdDomain(url) → boolean
// MUST parse URL with new URL(url) and match url.hostname against AD_DOMAINS
// Do NOT use substring matching on the raw URL string — false positives on path components
// Wraps new URL() in try/catch — returns false on parse failure (prevents crawl abort on malformed URLs)
```

**Steps:**
1. In `src/lib/fetch.mjs`, add `AD_DOMAINS` Set and `isAdDomain(url)` function with proper hostname parsing (with try/catch around `new URL()`)
2. In `fetchUltraLight` and `fetchLight`, add referer header when `options.googleSearch` is true
3. In `src/scrape.mjs`, add `--google-search` and `--block-ads` CLI flags
4. Verify → `cd src && node -e "import('./lib/fetch.mjs').then(m => console.log(typeof m.isAdDomain))"` → expected: `function`
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `feat(fetch): add Google referer spoofing and ad/tracker blocking`

**Scope boundary:** Do NOT modify `src/lib/browser.mjs` (browser tiers handle ad blocking via CDP request interception — separate concern, not in this task). Do NOT modify `src/lib/crawl.mjs` — Task 8 handles crawl fetch refactoring. Do NOT add more than 100 ad domains. Do NOT make ad blocking default — it's opt-in.

---

## Phase 3: Cloudflare Solving

### Task 7: Add Cloudflare Turnstile/interstitial solver

**Files to create:**
- `src/lib/turnstile.mjs` (N/A — new file, ~200 lines)
- `src/tests/turnstile.test.mjs` (N/A — new file, ~100 lines)

**Files to modify:**
- `src/lib/browser.mjs` (currently 455 lines → target ~475 lines) — integrate turnstile solver into browser tiers
- `src/scrape.mjs` (currently 599 lines → target ~610 lines) — add `--solve-cf` CLI flag

**Context:** Cloudflare Turnstile/interstitial solver (§1.1) is the single highest-impact feature from the gap analysis. Cloudflare protects ~18% of all websites. Scrapling has a built-in `solve_cloudflare` parameter that detects CF challenge type, simulates human click with randomized coordinates, and retries recursively. Pagehaul currently only detects CAPTCHAs (captcha.mjs) but can't solve them.

**CRITICAL CAVEAT:** Cloudflare regularly updates their challenge system. A solver built today may break in weeks. This is an OPTIONAL, best-effort feature — not a guarantee of bypass. The solver should:
1. Detect if a page is showing a Cloudflare challenge (interstitial page or Turnstile widget)
2. For interstitial challenges: click the "Verify you are human" checkbox with human-like timing
3. For Turnstile widget challenges: wait for the widget to auto-solve (many do) or attempt interaction
4. Return the solved page content, or the original challenge page if solving fails
5. Log clearly: `[turnstile] challenge detected, attempting solve...` / `[turnstile] solve succeeded` / `[turnstile] solve failed (reason)`

**Design decision:** The solver lives in its own module (`turnstile.mjs`) to isolate the complexity. It uses Playwright CDP for challenge detection and click simulation. The solver is invoked as a middleware step in the browser tier pipeline: after `page.goto()`, check for CF challenge, attempt solve, re-check content quality.

**Budget limits (mandatory):** The solver has a `maxAttempts` parameter (default: 3) and a total time budget (default: 30s). If exceeded, return the challenge page HTML with a clear log message. This prevents infinite retry loops that would consume the entire request timeout.

**SSRF boundary:** `handleCloudflareChallenge` must only be called from contexts created via `extractFromContext()` in `browser.mjs`, which sets up the SSRF route interceptor. The solver does NOT make new network requests — it operates on the already-loaded page. The SSRF interceptor covers sub-resources loaded by the challenge page.

**Interfaces:**
- Consumes: Playwright page object from `browser.mjs`, URL being scraped
- Produces: Solved page content or original challenge page if solving fails

**Interface (written in full, language-appropriate):**
```javascript
// turnstile.mjs exports
export async function detectCloudflareChallenge(page) → { type: 'interstitial' | 'turnstile' | null, selector: string | null }
// Inspects page for CF challenge indicators:
// - Interstitial: checks for #challenge-running, #challenge-stage, cf-challenge-* IDs
// - Turnstile: checks for iframe[src*='challenges.cloudflare.com']
// Returns null if no challenge detected

export async function solveTurnstileChallenge(page, options = {}) → boolean
// Attempts to solve detected challenge:
// - Interstitial: find checkbox, click with human-like delay + random offset
// - Turnstile: wait for auto-solve (up to 10s), or attempt iframe interaction
// Returns true if challenge was solved (page content changed)

export async function handleCloudflareChallenge(page, url, options = {}) → string
// Full pipeline: detect → solve → verify → return HTML
// options.maxAttempts: number (default 3) — maximum solve attempts
// options.timeBudget: number (default 30000) — total ms allowed across all attempts
// Returns final page HTML whether solved or not (best-effort)
// MUST be called from a context with SSRF route interceptor (extractFromContext)
```

**Steps:**
1. Create `src/lib/turnstile.mjs` with `detectCloudflareChallenge`, `solveTurnstileChallenge`, `handleCloudflareChallenge`
2. In `src/lib/browser.mjs`, add optional turnstile handling in `extractFromContext()`: after `page.goto()`, if `options.solveCf` is true, call `handleCloudflareChallenge(page, url)` and check if content improved
3. In `src/scrape.mjs`, add `--solve-cf` CLI flag
4. Create `src/tests/turnstile.test.mjs` — test detection logic with mock pages (challenge HTML fixtures), test solve timeout, test maxAttempts exhaustion, test no-challenge path
5. Verify → `cd src && node -e "import('./lib/turnstile.mjs').then(m => console.log(Object.keys(m).join(', ')))"` → expected: `detectCloudflareChallenge, solveTurnstileChallenge, handleCloudflareChallenge`
6. Gate → `cd src && npm test` → expected: all pass
7. Commit → `feat(turnstile): add Cloudflare Turnstile/interstitial solver`

**Scope boundary:** Do NOT modify `src/lib/fetch.mjs` (HTTP tiers can't solve JavaScript challenges). Do NOT modify `src/lib/ssrf.mjs`. Do NOT add any npm dependency — the solver uses Playwright CDP which is already installed. Do NOT promise bypass success — the solver is best-effort with clear logging. Do NOT implement reCAPTCHA solving (different system, different complexity).

---

## Phase 4: Advanced Crawling

### Task 8: Add mixed-mode routing for crawls

**Files to modify:**
- `src/lib/crawl.mjs` (currently 157 lines → target ~210 lines) — replace raw fetch calls with `autoEscalate()`
- `src/lib/engine.mjs` (currently 82 lines → target ~100 lines) — add per-URL tier selection

**Context:** Scrapling's multi-session routing (§3.4) routes requests to different session types in the same spider. Pagehaul's current crawl uses only HTTP tiers (`_fetchLight`/`_fetchUltraLight` directly) — no browser tier access. Real-world crawls hit both protected and unprotected pages. Mixed-mode routing enables using browser tiers for protected domains.

**CRITICAL DESIGN NOTE:** `crawl.mjs` currently imports `fetchLight` and `fetchUltraLight` directly (line 5-6) and calls them in the BFS loop (line 96-101) without going through `engine.mjs`. To support mixed-mode routing (including browser tiers), crawl.mjs MUST be refactored to route through `autoEscalate()` from `engine.mjs` instead of calling HTTP tier functions directly. This is a necessary scope expansion — without it, tier hints that select browser tiers would route into a dead end.

**Design decision:** Add a `tierHint` map to crawl options: `{ 'example.com': 'balanced', '*': 'ultralight' }`. Replace crawl.mjs's direct fetch calls with `autoEscalate(url, { ...options, maxTierIdx })` where `maxTierIdx` is derived from the tier hint. The `resolveTier()` function returns a `maxTierIdx` (number 0-3) by looking up the matched tier name in `TIER_ORDER`. The hint map can be loaded from a JSON file (`--tier-hint <file>`) or passed programmatically. Validate the JSON file exists before parsing; use try/catch with clear error message for malformed JSON. **Validate tier values** — reject any tier name not in `TIER_ORDER` with a clear error at load time.

**Test injection:** crawl.mjs currently uses `_fetchLight`/`_fetchUltraLight` parameters for test mocking (avoiding network calls). After refactoring to `autoEscalate()`, the same pattern applies: add a `_autoEscalate` parameter to crawl opts. Tests inject a mock `_autoEscalate` to avoid network calls. Without this, all existing crawl tests break. This is critical — the test pattern MUST survive the refactoring.

**Interfaces:**
- Consumes: `autoEscalate` from `engine.mjs`, tier hint from CLI/programmatic options
- Produces: Per-URL tier selection during crawl

**Interface (written in full, language-appropriate):**
```javascript
// crawl.mjs — add tier hint support, refactor to use autoEscalate
// Options parameter extended:
// options.tierHint: Record<string, string> — domain → tier mapping, '*' for default
// options.tierHintFile: string — path to JSON file with tier hints (validated for existence)
// options.maxTierIdx: number — overridden per-URL by resolveTier
// options._autoEscalate: Function — test injection parameter (replaces autoEscalate in tests)

// engine.mjs — add resolveTier helper
export function resolveTier(url, tierHint = {}) → number
// Uses EXACT hostname match: new URL(url).hostname === key
// Returns maxTierIdx (number 0-3) — NOT the tier name string.
// Converts: TIER_ORDER.indexOf(matchedTierName)
// NO validation inside resolveTier — caller validates tierHint at load time.
// Supports wildcard '*' key as default fallback.
// Default (no hint match): returns 3 (allow all tiers — current autoEscalate behavior).
// Exact match only — 'example.com' does NOT match 'blog.example.com'
// Example: resolveTier('https://blog.example.com/post', { 'blog.example.com': 'balanced', '*': 'ultralight' })
// → 2 (TIER_ORDER.indexOf('balanced'))
```

**Steps:**
1. In `src/lib/engine.mjs`, add `resolveTier(url, tierHint)` function that returns `maxTierIdx` (number). Validation: the caller (crawl.mjs) validates all tier values against `TIER_ORDER` at file load time — `resolveTier` itself does NOT validate on every call (YAGNI). Uses **exact hostname match** — `new URL(url).hostname === key`. Hierarchical/subdomain matching is NOT implemented (users must list subdomains explicitly; YAGNI — add hierarchy matching only if users request it).
2. In `src/lib/crawl.mjs`, refactor BFS loop: replace `_fetchLight(url)` / `_fetchUltraLight(url)` with `autoEscalate(url, fetchOptions, { log, maxTierIdx })`. **CRITICAL:** `autoEscalate()` throws when ALL tiers fail — crawl.mjs currently has a catch-and-continue pattern (lines 96-105) where BFS continues on individual URL failure. The refactored code MUST wrap `autoEscalate` in try/catch with `continue` to preserve this behavior. Without the try/catch, the crawl aborts on the first protected page. **Call-site arity:** `autoEscalate(url, fetchOptions, { log, maxTierIdx })` — the second arg `fetchOptions` is NOT the crawl options object. Extract only fetch-relevant options from crawl opts: `{ timeout, waitUntil, proxy, customHeaders }`. Pass `{ log: console.log, maxTierIdx: resolveTier(url, tierHint) }` as the third arg.
3. In `src/lib/crawl.mjs`, add `options.tierHint` and `options.tierHintFile` handling — load JSON, validate file exists, parse with try/catch, validate all tier values against `TIER_ORDER` (reject invalid names with clear error)
4. In `src/lib/crawl.mjs` BFS loop, call `resolveTier(url, tierHint)` to determine `maxTierIdx` per URL, pass to `autoEscalate` (or `_autoEscalate` in tests)
5. **BEHAVIORAL CHANGE (accepted):** Current crawl tries light (tier 1) first, then falls back to ultralight (tier 0). After refactoring, `autoEscalate` starts at ultralight (tier 0) and escalates up. This is an INTENTIONAL behavioral change — do NOT add code to preserve the old light-first order. Document in commit message.
6. Update existing crawl tests to inject `_autoEscalate` mock. **Mock signature:** `_autoEscalate: async (url, fetchOptions, opts) => ({ content: '<html>...</html>', finalUrl: url })`. The mock receives 3 args and returns `{ content, finalUrl }`. Tests that previously injected both `_fetchLight` AND `_fetchUltraLight` (e.g., the fallback test at crawl.test.mjs:186-197) must be rewritten to test autoEscalate's failure handling instead — the fallback behavior is now inside autoEscalate, not between two separate fetch functions.
7. Remove the now-dead `import { fetchLight, fetchUltraLight } from './fetch.mjs'` from crawl.mjs and remove `_fetchLight`/`_fetchUltraLight` from crawl opts — they are replaced by `_autoEscalate`.
8. In `src/scrape.mjs`, add `--tier-hint <file>` CLI flag
9. Verify → `cd src && node -e "import('./lib/engine.mjs').then(m => console.log(typeof m.resolveTier))"` → expected: `function`
10. Gate → `cd src && npm test` → expected: all pass (existing + new tests)
11. Commit → `feat(crawl): add mixed-mode tier routing via autoEscalate integration`

**Scope boundary:** Do NOT change the auto-escalation logic inside `autoEscalate()` itself. Do NOT implement session-per-domain (separate feature). Do NOT modify `src/lib/fetch.mjs`. The refactoring of crawl.mjs from direct fetch calls to `autoEscalate()` is intentional and necessary — it does NOT change the scope boundary of engine.mjs.

---

### Task 9: Add per-domain throttling for crawls

**Files to modify:**
- `src/lib/retry.mjs` (currently 87 lines → target ~120 lines) — add domain-keyed rate limiter
- `src/lib/crawl.mjs` (currently 157 lines → target ~175 lines) — integrate per-domain throttle

**Context:** Scrapling's per-domain throttling (§3.6) provides configurable per-domain request limits and download delays. Pagehaul has global rate limiting (1.5s between requests) but no per-domain control. Per-domain throttling prevents IP bans by spacing requests to the same domain while allowing parallel requests to different domains.

**Design decision:** Add a `createDomainRateLimiter(options)` factory function (matching `retry.mjs`'s existing functional pattern with closures, NOT a class — the module already uses `createRateLimiter` as a factory). The limiter maintains per-domain timestamps with configurable delay (default: 2s between requests to same domain, 0.5s between different domains).

**Interfaces:**
- Consumes: `retry.mjs` existing `rateLimit` function, crawl options from `crawl.mjs`
- Produces: Per-domain rate limiting during crawl

**Interface (written in full, language-appropriate):**
```javascript
// retry.mjs — add createDomainRateLimiter (factory function, matching existing pattern)
export function createDomainRateLimiter(options = {}) → { throttle: (url) => Promise<void> }
// options.sameDomainDelay: number (ms) — default 2000
// options.diffDomainDelay: number (ms) — default 500
// options.maxConcurrent: number — default 3 (max parallel requests across all domains)
// Returns { throttle } that blocks until rate limit allows the request for this domain
// Uses closures for per-domain state — no class needed, matches existing createRateLimiter pattern
```

**Steps:**
1. In `src/lib/retry.mjs`, add `createDomainRateLimiter(options)` factory function (NOT a class — matches existing module pattern)
2. In `src/lib/crawl.mjs`, add `options.throttle` handling — when set, create limiter and call `throttle(url)` before each fetch in BFS loop
3. In `src/scrape.mjs`, add `--throttle <ms>` and `--max-concurrent <n>` CLI flags
4. Verify → `cd src && node -e "import('./lib/retry.mjs').then(m => console.log(typeof m.createDomainRateLimiter))"` → expected: `function`
5. Gate → `cd src && npm test` → expected: all pass
6. Commit → `feat(crawl): add per-domain throttling with concurrent request limiting`

**Scope boundary:** Do NOT modify the existing `rateLimit` function (backward compatible). Do NOT change `src/lib/fetch.mjs` or `src/lib/browser.mjs`. The throttling is purely a crawl-level concern — individual scrape operations are unaffected.

---

### Task 10: Update serve.mjs + mcp.mjs to expose new crawl options

**Files to modify:**
- `src/serve.mjs` (currently 444 lines → target ~480 lines) — forward new crawl options in HTTP API
- `src/lib/mcp.mjs` (currently ~280 lines → target ~310 lines) — add new crawl tool parameters

**Context:** Tasks 1, 8, and 9 add checkpoint, tier hints, and throttling to `crawl.mjs`, but neither `serve.mjs` nor `mcp.mjs` forward these options. Without this task, new features are only accessible via CLI — the HTTP server and MCP server remain stale. This is a completeness gap: the project has 3 entry points (CLI, HTTP, MCP) and all 3 should expose the same features.

**Interfaces:**
- Consumes: `crawl()` from `crawl.mjs` (with new options from Tasks 1, 8, 9)
- Produces: HTTP API and MCP tool parameter updates

**Interface (written in full, language-appropriate):**
```javascript
// serve.mjs — handleCrawl() extended with new query params
// Existing: crawl(url, { maxDepth, maxPages, delay })
// New additions:
// ?checkpoint=true    → enables checkpoint saves
// ?tierHint=<json>    → JSON string of domain→tier mapping (must JSON.parse on server)
// ?throttle=<ms>      → per-domain throttle delay
// ?maxConcurrent=<n>  → max parallel requests
// ?checkRobots=true   → forward robots.txt check (pre-existing gap — MCP handler has this, serve.mjs does not)

// mcp.mjs — crawl tool schema extended
// Existing: { url, maxDepth, maxPages, delay }
// New optional parameters:
// checkpoint: boolean — enable checkpoint saves
// tierHint: object — domain→tier mapping (native JSON, no parse needed)
// throttle: number — per-domain delay in ms
// maxConcurrent: number — max parallel requests
// Note: tierHint is string in HTTP (query param, needs JSON.parse) but object in MCP (native JSON)
```

**Steps:**
1. In `src/serve.mjs`, update `handleCrawl()` to accept and forward `checkpoint`, `tierHint`, `throttle`, `maxConcurrent`, and `checkRobots` query parameters to `crawl()`. **Validation:** Follow existing pattern in `handleCrawl()` (lines 327-335) — parseInt + isNaN guard for numeric params. `tierHint`: JSON.parse with try/catch, return 400 with `{ok:false, error:'Invalid tierHint JSON'}` on failure (matches existing error pattern at lines 319, 321-322). `throttle`: parseInt, isNaN → default 0, minimum 0. `maxConcurrent`: parseInt, isNaN → default 3, cap at 10. `checkpoint`: boolean (truthy string check). `checkRobots`: boolean.
2. In `src/lib/mcp.mjs`, add optional `checkpoint`, `tierHint`, `throttle`, `maxConcurrent` parameters to the crawl tool schema. **Validation:** Apply same parseInt + bounds validation as existing `maxDepth`/`maxPages`/`delay` (lines 226-235). `throttle`: minimum 0. `maxConcurrent`: cap at 10.
3. Verify → `cd src && node -e "import('./serve.mjs').then(m => console.log('OK'))"` → expected: `OK`
4. Gate → `cd src && npm test` → expected: all pass
5. Commit → `feat(api): expose checkpoint, tier hints, and throttling via HTTP and MCP`

**Scope boundary:** Do NOT modify `src/lib/crawl.mjs` (crawl options were added in earlier tasks). Do NOT add new HTTP endpoints — only extend existing `handleCrawl()`.

---

### Task 11: Integration tests + documentation sweep

**Files to create:**
- `src/tests/integration-crawl.test.mjs` (N/A — new file, ~120 lines)

**Files to modify:**
- `CHANGELOG.md` (add entries for all new features)
- `README.md` (add feature documentation for new CLI flags)
- `AGENTS.md` (update architecture with new modules and exports)

**Context:** All 10 implementation tasks are complete. This final task adds integration tests that exercise the new features together, updates documentation, and runs a full verification sweep.

**Interfaces:**
- Consumes: All tasks 1-10 (completed features)
- Produces: Integration tests, updated docs, verification report

**Steps:**
1. Create `src/tests/integration-crawl.test.mjs` with tests for:
   - Checkpoint save/restore during crawl (mock filesystem, verify head pointer)
   - Mixed-mode tier routing (verify resolveTier with hint map)
   - Per-domain throttling (verify delay between same-domain requests)
   - Session creation and listing (verify directory operations + permissions)
   - Proxy strategy switching (verify round-robin → random → weighted)
   - serve.mjs crawl endpoint forwarding (mock crawl(), verify options passed through)
2. Update `CHANGELOG.md` — add all new features under [Unreleased]
3. Update `README.md` — add CLI flags documentation: `--checkpoint`, `--checkpoint-path`, `--session`, `--session-clear`, `--block-webrtc`, `--canvas-noise`, `--google-search`, `--block-ads`, `--solve-cf`, `--tier-hint`, `--throttle`, `--max-concurrent`
4. Update `AGENTS.md` — add new modules AND new exports to key files table:
   - `checkpoint.mjs` (new file)
   - `session.mjs` (new file)
   - `turnstile.mjs` (new file)
   - `fetch.mjs`: add `isAdDomain` export
   - `proxy.mjs`: add `pickWeighted` export
   - `engine.mjs`: add `resolveTier` export
   - `retry.mjs`: add `createDomainRateLimiter` export
5. Verify → `ls -la src/tests/integration-crawl.test.mjs` → expected: file exists, ~120 lines
6. Gate → `cd src && npm test && cd src && npx eslint src/lib/ src/serve.mjs src/scrape.mjs src/pagehaul.mjs && cd src && npx prettier --check '**/*.mjs' --ignore-path .gitignore` → expected: all pass, 0 errors
7. Commit → `feat: add integration tests + update docs for Scrapling gap features`

**Scope boundary:** Do NOT modify any source files beyond docs. Do NOT add new CLI flags — only document existing ones. Do NOT change test configuration.

---

## Decision Audit Trail

| # | Decision | Classification | Rationale |
|---|----------|---------------|-----------|
| 1 | Skip full Scrapy-like spider framework | Architecture | Pagehaul's BFS + MCP covers most use cases; full framework conflicts with lightweight positioning |
| 2 | Skip adaptive element relocation | Architecture | HIGH complexity, SQLite dependency, unique to Scrapling's Python API but not essential for CLI output |
| 3 | Checkpoint to JSON, not SQLite | Ponytail | JSON is stdlib, atomic write via rename, sufficient for BFS queue serialization |
| 4 | Deterministic checkpoint path (SHA256 hash) | Architecture | Timestamp paths break resume — same URL must map to same checkpoint file |
| 5 | Cloudflare solver is optional/best-effort | Security | CF regularly updates challenges; solver may break; clear logging on failure |
| 6 | Canvas noise via Math.floor, not bitwise OR | Quality | `(Math.random() * 2 - 1) | 0` always produces 0; `Math.floor(Math.random() * 3) - 1` produces correct uniform noise |
| 7 | Proxy strategies are backward-compatible | Architecture | Default remains round-robin; existing callers unaffected |
| 8 | Sessions use launchPersistentContext, not launchScrape | Architecture | `launchScrape()` is the integration point; session mode branches on `options.session` to call `launchPersistentContext(userDataDir)` instead of `launch()` + `createIncognitoBrowserContext()` |
| 9 | Tier hint routes through autoEscalate | Architecture | crawl.mjs must use `autoEscalate()` to access browser tiers; direct HTTP-only fetch is insufficient |
| 10 | DomainRateLimiter as factory, not class | Architecture | Matches retry.mjs's existing functional pattern with closures |
| 11 | No new npm dependencies | Constraints | All features use Node.js built-ins, Playwright CDP, or existing deps |
| 12 | File permissions: 0o600 files, 0o700 dirs | Security | Checkpoint and session data contain sensitive info (URLs with tokens, browser auth state) |
| 13 | DoH dropped entirely | Security + Architecture | SSRF divergence risk (different IPs than system DNS) + Node.js `dns` module lacks native DoH support; security risk outweighs privacy benefit |
| 14 | Canvas noise in extractFromContext, not launchScrape | Architecture | `page` object is created inside `extractFromContext()` (line 249); noise must be injected there between headers (line 253) and block patterns (line 256) |

## Expected Outcome

| Metric | Before | After | Delta |
|--------|--------|-------|-------|
| Source files (src/lib/) | 21 | 25 | +4 new modules |
| Test files | 16 | 21 | +5 new test files |
| Total source lines | ~3,310 | ~4,300 | +990 lines (+30%) |
| Total test lines | ~3,794 | ~4,274 | +480 lines (+12.7%) |
| Runtime deps | 8 | 8 | 0 (no new deps) |
| CLI flags | ~18 | ~30 | +12 new flags |
| RAM budget | 2.7GB | 2.7GB | 0 (no regression) |
| Feature parity with Scrapling | ~40% | ~70% | +30% |

## Risk Register

| Risk | Severity | Mitigation |
|------|----------|------------|
| Cloudflare solver breaks on CF update | HIGH | Solver is optional, clearly logged, easy to remove (isolated module) |
| Checkpoint file corruption on crash | MEDIUM | Atomic write (tmp+rename), JSON validation on load, file perms 0o600 |
| Canvas noise breaks page rendering | LOW | Noise is ±1 pixel, invisible to humans, only affects fingerprinting |
| Per-domain throttle too aggressive | LOW | Conservative defaults (2s same-domain), configurable via CLI |
| Session disk usage grows unbounded | LOW | Sessions stored in ~/.pagehaul/sessions/, user can clear manually |
| crawl.mjs autoEscalate refactoring breaks existing crawl behavior | HIGH | Gate: existing crawl tests must still pass via `_autoEscalate` mock injection; note: autoEscalate starts at ultralight (not light as current), and quality-aware escalation differs from error-only fallback — this is an intentional behavioral change |
