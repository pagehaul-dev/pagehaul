// SPDX-License-Identifier: MIT
// Phase 2 group A — cross-feature batteries, HTTP-tier + core features (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase2 v4-batteries tests/phase2-v4-batteries.mjs
//
// Split ruling (phase1f precedent): guard state is PER-INVOCATION (newGuardState
// at live-harness.mjs:404), so this battery is split into two harness runs.
// Group A (this file) carries the core features; group B
// (tests/phase2-v4-browser.mjs) carries browser-dependent rows (capture-xhr,
// screenshot, session, CDP) where youtube/dailymotion/tripadvisor site-blocks
// could combine with group A's allrecipes/youtube blocks toward the 4-domain
// kill-switch. Group A max distinct expected-block domains: 2 (allrecipes,
// youtube). Group B max: 3. Both under the kill-switch threshold.
//
// Task-10 brief rows covered here: crawl x5, checkpoint, robots-abort,
// extract x5, map x4, watch x3, bulk x2, proxy error-path x2.
// LLM-extract rows: SKIPPED — PAGEHAUL_LLM_KEY absent (checked 2026-09-13;
// never echoed). Per brief gate. Provider env PAGEHAUL_LLM_PROVIDER moot.
//
// Pre-flight findings baked into these rows (ledger at analysis time):
// - watch: hash dir is hardcoded ~/.pagehaul/watch (watch.mjs:14) — the
//   PAGEHAUL_WATCH_HASH_DIR env var documented in `watch --help` is DEAD.
//   Rows rm the pagehaul-owned watch cache dir instead of per-URL files.
// - bulk: ERROR [pos/total] is positional (cli-handlers.mjs:385), failures
//   print to STDERR only, and the batch exits 0 even when all URLs fail —
//   row b pins "ERROR [1/5]" with the 404 URL placed first + 2>&1 merge.
const MOCK = "http://127.0.0.1:18932";
const MOCKENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" };

export const tests = [
  // ---- crawl x5 (default tier auto; wiki row is finding-15 blast-radius evidence) ----
  {
    name: "crawl wikipedia Web_scraping depth=1 max=5 jsonl",
    feature: "crawl",
    url: "https://en.wikipedia.org/wiki/Web_scraping",
    tier: "auto",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "$BIN",
      "crawl",
      "https://en.wikipedia.org/wiki/Web_scraping",
      "--crawl-depth=1",
      "--crawl-max-pages=5",
      "--format=jsonl",
    ],
    expect: { minChars: 100 }, // JSONL stream of pages
  },
  {
    name: "crawl nodejs.org depth=1 max=5 jsonl",
    feature: "crawl",
    url: "https://nodejs.org",
    tier: "auto",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "$BIN",
      "crawl",
      "https://nodejs.org",
      "--crawl-depth=1",
      "--crawl-max-pages=5",
      "--format=jsonl",
    ],
    expect: { minChars: 100 },
  },
  {
    name: "crawl go.dev depth=1 max=5 jsonl",
    feature: "crawl",
    url: "https://go.dev",
    tier: "auto",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "$BIN",
      "crawl",
      "https://go.dev",
      "--crawl-depth=1",
      "--crawl-max-pages=5",
      "--format=jsonl",
    ],
    expect: { minChars: 100 },
  },
  {
    name: "crawl gov.uk depth=1 max=5 jsonl",
    feature: "crawl",
    url: "https://www.gov.uk/",
    tier: "auto",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "$BIN",
      "crawl",
      "https://www.gov.uk/",
      "--crawl-depth=1",
      "--crawl-max-pages=5",
      "--format=jsonl",
    ],
    expect: { minChars: 100 },
  },
  {
    name: "crawl arxiv abs depth=1 max=5 jsonl",
    feature: "crawl",
    url: "https://arxiv.org/abs/1706.03762",
    tier: "auto",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "$BIN",
      "crawl",
      "https://arxiv.org/abs/1706.03762",
      "--crawl-depth=1",
      "--crawl-max-pages=5",
      "--format=jsonl",
    ],
    expect: { minChars: 100 },
  },
  // ---- checkpoint (SIGINT-safe: checkpoint file must exist after the run) ----
  {
    // why rm first (v3 lesson): a stale complete checkpoint makes the run
    // "resume" an already-finished crawl (0 new pages) and vacuously pass.
    // Unique filename + rm guard. Row exit = the `test -s` checkpoint check
    // — the brief's oracle is "checkpoint file exists after run", so the
    // crawl's own exit code is secondary (recorded via chars/errSnippet).
    name: "crawl checkpoint: file exists after SIGINT mid-crawl",
    feature: "checkpoint",
    url: "https://en.wikipedia.org/wiki/Web_scraping",
    tier: "auto",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "bash",
      "-c",
      "rm -f /tmp/ph-crawl-test-v4.json; $BIN crawl https://en.wikipedia.org/wiki/Web_scraping --crawl-depth=1 --crawl-max-pages=5 --format=jsonl --checkpoint --checkpoint-path=/tmp/ph-crawl-test-v4.json & CPID=$!; sleep 12; kill -INT $CPID 2>/dev/null; wait $CPID 2>/dev/null; test -s /tmp/ph-crawl-test-v4.json",
    ],
    expect: {},
  },
  // ---- robots-abort (v3 mock-fixture row, verbatim) ----
  {
    // why mock not google: google's robots.txt PERMITS / — the v2 oracle was
    // factually wrong. Mock disallows /static → deterministic CRAWL_ABORTED.
    name: "robots compliance: mock fixture disallows /static — expect CRAWL_ABORTED",
    feature: "robots",
    url: `${MOCK}/static`,
    tier: "ultralight",
    browser: false,
    cmd: [
      "$BIN",
      "scrape",
      `${MOCK}/static`,
      "--check-robots",
      "--tier=ultralight",
    ],
    env: MOCKENV,
    expect: { exitFail: true, codes: ["CRAWL_ABORTED"] },
  },
  // ---- extract x5 (specs verbatim from the task-10 brief) ----
  {
    name: "extract amazon: title + price fields",
    feature: "extract",
    url: "https://www.amazon.com/dp/168281808X",
    tier: "light",
    browser: false,
    cmd: [
      "$BIN",
      "extract",
      "https://www.amazon.com/dp/168281808X",
      "--extract=title=h1|text, price=.a-price .a-offscreen|text",
      "--tier=light",
    ],
    expect: { json: true, minChars: 30 },
  },
  {
    // brief says "bbc article" but no article URL exists anywhere in the
    // campaign — /news is the campaign-tested bbc URL (batteries a/b/d).
    // Ruling: use /news; h1/date shapes recorded honestly.
    name: "extract bbc /news: headline + datetime fields",
    feature: "extract",
    url: "https://www.bbc.com/news",
    tier: "light",
    browser: false,
    cmd: [
      "$BIN",
      "extract",
      "https://www.bbc.com/news",
      "--extract=headline=h1|text, date=time|datetime",
      "--tier=light",
    ],
    expect: { json: true, minChars: 30 },
  },
  {
    name: "extract allrecipes: name + ingredients fields",
    feature: "extract",
    url: "https://www.allrecipes.com/recipe/10813/best-chocolate-chip-cookies/",
    tier: "light",
    browser: false,
    cmd: [
      "$BIN",
      "extract",
      "https://www.allrecipes.com/recipe/10813/best-chocolate-chip-cookies/",
      "--extract=name=h1|text, ingredients=li.checklist__label|text",
      "--tier=light",
    ],
    expect: { json: true, minChars: 30 },
  },
  {
    name: "extract MDN: title + summary fields",
    feature: "extract",
    url: "https://developer.mozilla.org/en-US/",
    tier: "light",
    browser: false,
    cmd: [
      "$BIN",
      "extract",
      "https://developer.mozilla.org/en-US/",
      "--extract=title=h1|text, summary=.summary|text",
      "--tier=light",
    ],
    expect: { json: true, minChars: 30 },
  },
  {
    name: "extract youtube watch: title + channel fields",
    feature: "extract",
    url: "https://www.youtube.com/watch?v=gQf4Vya5PbI",
    tier: "light",
    browser: false,
    cmd: [
      "$BIN",
      "extract",
      "https://www.youtube.com/watch?v=gQf4Vya5PbI",
      "--extract=title=h1|text, channel=#channel-name|text",
      "--tier=light",
    ],
    expect: { json: true, minChars: 30 },
  },
  // ---- map x4 ----
  {
    // V5: nasa.gov/sitemap.xml 301→wp-sitemap.xml and the discovery probe
    // doesn't follow redirects. Direct URL verifies the map pipeline.
    name: "map nasa.gov — direct wp-sitemap URL (expect URLs found now)",
    feature: "map",
    url: "https://www.nasa.gov/wp-sitemap.xml",
    tier: "auto",
    browser: false,
    cmd: ["$BIN", "map", "https://www.nasa.gov/wp-sitemap.xml"],
    expect: { minChars: 50 },
  },
  {
    name: "map wikipedia — sitemap.xml at root",
    feature: "map",
    url: "https://en.wikipedia.org/sitemap.xml",
    tier: "auto",
    browser: false,
    cmd: ["$BIN", "map", "https://en.wikipedia.org/sitemap.xml"],
    expect: { minChars: 50 },
  },
  {
    name: "map gov.uk — sitemap.xml",
    feature: "map",
    url: "https://www.gov.uk/sitemap.xml",
    tier: "auto",
    browser: false,
    cmd: ["$BIN", "map", "https://www.gov.uk/sitemap.xml"],
    expect: { minChars: 50 },
  },
  {
    // Brief said "v3's mock sitemap fixture row from phase2-cross-feature.mjs"
    // — no such row exists there (v3's mock map rows live in
    // phase3-entry-points.mjs as HTTP + MCP variants). Ruling: CLI map on the
    // same mock fixture URL — the 3-URL sitemap gives a deterministic oracle.
    name: "map mock sitemap (3 URLs, deterministic)",
    feature: "map",
    url: `${MOCK}/sitemap.xml`,
    tier: "ultralight",
    browser: false,
    cmd: ["$BIN", "map", `${MOCK}/sitemap.xml`],
    env: MOCKENV,
    expect: { substrings: ["/static", "/about"], minChars: 30 },
  },
  // ---- watch x3 (single-shot per brief: run 1 writes state, run 2 reports unchanged) ----
  {
    // why rm -rf the whole watch dir: per-URL hash filenames are opaque
    // (hash-derived), and PAGEHAUL_WATCH_HASH_DIR is dead (hardcoded path) —
    // clearing the pagehaul-owned cache dir is the only clean reset.
    // why 2>&1: per-poll "unchanged" status goes to stderr (watch.mjs
    // logError); only CHANGED reports go to stdout. Mid-row `test` enforces
    // that run 1 actually persisted hash state (exit 4 = state not written).
    name: "watch HN — run1 writes state, run2 reports unchanged",
    feature: "watch",
    url: "https://news.ycombinator.com",
    tier: "light",
    browser: false,
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      'rm -rf "$HOME/.pagehaul/watch"; $BIN watch https://news.ycombinator.com --interval=300000 --tier=light 2>&1 & WPID=$!; sleep 8; kill -INT $WPID; wait $WPID; test -n "$(ls -A "$HOME/.pagehaul/watch" 2>/dev/null)" || exit 4; $BIN watch https://news.ycombinator.com --interval=300000 --tier=light 2>&1 & WPID2=$!; sleep 8; kill -INT $WPID2; wait $WPID2',
    ],
    expect: { substrings: ["unchanged"], minChars: 30 },
  },
  {
    name: "watch bbc /news — run1 writes state, run2 reports unchanged",
    feature: "watch",
    url: "https://www.bbc.com/news",
    tier: "light",
    browser: false,
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      'rm -rf "$HOME/.pagehaul/watch"; $BIN watch https://www.bbc.com/news --interval=300000 --tier=light 2>&1 & WPID=$!; sleep 8; kill -INT $WPID; wait $WPID; test -n "$(ls -A "$HOME/.pagehaul/watch" 2>/dev/null)" || exit 4; $BIN watch https://www.bbc.com/news --interval=300000 --tier=light 2>&1 & WPID2=$!; sleep 8; kill -INT $WPID2; wait $WPID2',
    ],
    expect: { substrings: ["unchanged"], minChars: 30 },
  },
  {
    name: "watch arxiv abs — run1 writes state, run2 reports unchanged",
    feature: "watch",
    url: "https://arxiv.org/abs/1706.03762",
    tier: "light",
    browser: false,
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      'rm -rf "$HOME/.pagehaul/watch"; $BIN watch https://arxiv.org/abs/1706.03762 --interval=300000 --tier=light 2>&1 & WPID=$!; sleep 8; kill -INT $WPID; wait $WPID; test -n "$(ls -A "$HOME/.pagehaul/watch" 2>/dev/null)" || exit 4; $BIN watch https://arxiv.org/abs/1706.03762 --interval=300000 --tier=light 2>&1 & WPID2=$!; sleep 8; kill -INT $WPID2; wait $WPID2',
    ],
    expect: { substrings: ["unchanged"], minChars: 30 },
  },
  // ---- bulk x2 ----
  {
    name: "bulk batch A: 5 docs URLs, all succeed",
    feature: "bulk",
    url: "https://nodejs.org",
    tier: "light",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "bash",
      "-c",
      "printf '%s\\n' https://nodejs.org https://go.dev https://www.gov.uk/ https://arxiv.org/abs/1706.03762 https://developer.mozilla.org/en-US/ > /tmp/ph-bulk-a.txt; $BIN scrape --batch=/tmp/ph-bulk-a.txt --tier=light",
    ],
    expect: { minChars: 200 },
  },
  {
    // 404 URL placed FIRST: ERROR [pos/total] is positional, so "ERROR [1/5]"
    // pins both the honest per-URL error AND batch continuation (4 live
    // successes stream after it). 2>&1 merge: failure lines are stderr-only.
    name: "bulk batch B: mock-404 first + 4 good — isolation, batch continues",
    feature: "bulk",
    url: `${MOCK}/nonexistent`,
    tier: "light",
    browser: false,
    hardMs: 150_000,
    cmd: [
      "bash",
      "-c",
      "printf '%s\\n' http://127.0.0.1:18932/nonexistent https://nodejs.org https://go.dev https://www.gov.uk/ https://arxiv.org/abs/1706.03762 > /tmp/ph-bulk-b.txt; $BIN scrape --batch=/tmp/ph-bulk-b.txt --tier=light 2>&1",
    ],
    env: MOCKENV,
    expect: { substrings: ["ERROR [1/5]"], minChars: 200 },
  },
  // ---- proxy error-path x2 (dead port on mock; both outcomes recorded) ----
  {
    // impit path: documented dual try/catch fallback (retry without proxy).
    // Pass = direct-fallback happened (golden page content); coded error =
    // honest fail-product with errSnippet. Either way behavior is recorded.
    name: "proxy error-path ultralight (impit): dead proxy on mock",
    feature: "proxy",
    url: `${MOCK}/static`,
    tier: "ultralight",
    browser: false,
    cmd: [
      "$BIN",
      "scrape",
      `${MOCK}/static`,
      "--proxy=http://127.0.0.1:9",
      "--tier=ultralight",
    ],
    env: MOCKENV,
    expect: {},
  },
  {
    // undici path: ProxyAgent LRU — no documented fallback. Expect coded
    // error honestly; direct-fallback would also be recorded as a pass.
    name: "proxy error-path light (undici): dead proxy on mock",
    feature: "proxy",
    url: `${MOCK}/static`,
    tier: "light",
    browser: false,
    cmd: [
      "$BIN",
      "scrape",
      `${MOCK}/static`,
      "--proxy=http://127.0.0.1:9",
      "--tier=light",
    ],
    env: MOCKENV,
    expect: {},
  },
];
