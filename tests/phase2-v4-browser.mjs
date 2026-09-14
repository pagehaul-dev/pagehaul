// SPDX-License-Identifier: MIT
// Phase 2 group B — cross-feature batteries, browser-dependent features (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase2 v4-browser tests/phase2-v4-browser.mjs
//
// Split ruling (phase1f precedent): guard state is PER-INVOCATION (newGuardState
// at live-harness.mjs:404), so this battery runs as its own harness invocation
// after tests/phase2-v4-batteries.mjs (group A). Group B carries the
// browser-tier rows where youtube/dailymotion/tripadvisor site-blocks could
// combine — max 3 distinct expected-block domains, under the kill-switch
// threshold of 4.
//
// Task-10 brief rows covered here: capture-xhr x3, screenshot x3, session x2,
// CDP x1. LLM-extract rows SKIPPED (key absent) — noted in group A's header.
//
// Pre-flight findings baked into these rows (ledger at analysis time):
// - capture-xhr: cli-handlers.mjs:212 omits the `xhr` key entirely when 0
//   XHRs are captured — agents cannot distinguish "no XHR captured" from
//   "flag ignored". Oracle therefore pins json+content only; xhr-key
//   presence is recorded honestly in the output chars.
// - screenshot: --screenshot takes a DIRECTORY (not a file); PNG is named
//   <host>-<timestamp>-<rand>.png. The PNG write happens at browser-extract
//   time, BEFORE the outcome gate — a gate-refused scrape can still yield a
//   PNG, which is exactly what this row records (machinery vs content).
// - CDP: bare ws://host:port FAILS (connectOverCDP 404 — the browser WS
//   endpoint is /devtools/browser/<uuid>), and http:// is rejected by
//   cdp.mjs:27. Working shape: discover the full webSocketDebuggerUrl via
//   http://127.0.0.1:9222/json/version. This row uses the working shape.
const MOCK = "http://127.0.0.1:18932";
const MOCKENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" };
const CHROME =
  "/home/light/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome";

export const tests = [
  // ---- capture-xhr x3 (browser tier; xhr-key presence recorded, not required) ----
  {
    name: "capture-xhr youtube watch",
    feature: "capture-xhr",
    url: "https://www.youtube.com/watch?v=gQf4Vya5PbI",
    tier: "balanced",
    browser: true,
    cmd: [
      "$BIN",
      "scrape",
      "https://www.youtube.com/watch?v=gQf4Vya5PbI",
      "--tier=balanced",
      "--capture-xhr",
      "--format=json",
    ],
    expect: { json: true, minChars: 30 },
  },
  {
    name: "capture-xhr dailymotion front page",
    feature: "capture-xhr",
    url: "https://www.dailymotion.com/",
    tier: "balanced",
    browser: true,
    cmd: [
      "$BIN",
      "scrape",
      "https://www.dailymotion.com/",
      "--tier=balanced",
      "--capture-xhr",
      "--format=json",
    ],
    expect: { json: true, minChars: 30 },
  },
  {
    name: "capture-xhr bandcamp album page",
    feature: "capture-xhr",
    url: "https://sufjanstevens.bandcamp.com/",
    tier: "balanced",
    browser: true,
    cmd: [
      "$BIN",
      "scrape",
      "https://sufjanstevens.bandcamp.com/",
      "--tier=balanced",
      "--capture-xhr",
      "--format=json",
    ],
    expect: { json: true, minChars: 30 },
  },
  // ---- screenshot x3 (oracle: PNG exists in the target dir after the run) ----
  {
    // Row exit = the final `test -n "$P"` (PNG exists). The scrape's own exit
    // code is deliberately not the oracle: the PNG is written during browser
    // extract, BEFORE the outcome gate — machinery vs content are separately
    // visible in the row (exit/errSnippet vs chars).
    name: "screenshot imdb title page",
    feature: "screenshot",
    url: "https://www.imdb.com/title/tt0111161/",
    tier: "balanced",
    browser: true,
    cmd: [
      "bash",
      "-c",
      'rm -rf /tmp/ph-shot-imdb; mkdir -p /tmp/ph-shot-imdb; $BIN scrape https://www.imdb.com/title/tt0111161/ --tier=balanced --screenshot=/tmp/ph-shot-imdb --format=json; P=$(ls /tmp/ph-shot-imdb/*.png 2>/dev/null | head -1); test -n "$P"',
    ],
    expect: {},
  },
  {
    name: "screenshot booking.com hotel page",
    feature: "screenshot",
    url: "https://www.booking.com/hotel/fr/grand-du-palis-royal.html",
    tier: "balanced",
    browser: true,
    cmd: [
      "bash",
      "-c",
      'rm -rf /tmp/ph-shot-booking; mkdir -p /tmp/ph-shot-booking; $BIN scrape https://www.booking.com/hotel/fr/grand-du-palis-royal.html --tier=balanced --screenshot=/tmp/ph-shot-booking --format=json; P=$(ls /tmp/ph-shot-booking/*.png 2>/dev/null | head -1); test -n "$P"',
    ],
    expect: {},
  },
  {
    name: "screenshot ja.wikipedia CJK page",
    feature: "screenshot",
    url: "https://ja.wikipedia.org/wiki/%E3%82%A6%E3%82%A7%E3%83%96%E3%82%B9%E3%82%AF%E3%83%AC%E3%82%A4%E3%83%94%E3%83%B3%E3%82%B0",
    tier: "balanced",
    browser: true,
    cmd: [
      "bash",
      "-c",
      'rm -rf /tmp/ph-shot-jawiki; mkdir -p /tmp/ph-shot-jawiki; $BIN scrape https://ja.wikipedia.org/wiki/%E3%82%A6%E3%82%A7%E3%83%96%E3%82%B9%E3%82%AF%E3%83%AC%E3%82%A4%E3%83%94%E3%83%B3%E3%82%B0 --tier=balanced --screenshot=/tmp/ph-shot-jawiki --format=json; P=$(ls /tmp/ph-shot-jawiki/*.png 2>/dev/null | head -1); test -n "$P"',
    ],
    expect: {},
  },
  // ---- session x2 (two runs on the same --session name; both exit 0 + dir persists) ----
  {
    // Row exit = both scrape exit codes were 0 (final test) with a mid-row
    // exit-5 guard that the session dir was actually created after run 1.
    // Mechanics pre-flighted on mock (phv4-pretest); these live rows record
    // the honest shapes on walled sites — gate refusal here is itself
    // blast-radius evidence for the session feature.
    name: "session booking.com: create + reuse (phv4-booking)",
    feature: "session",
    url: "https://www.booking.com/hotel/fr/grand-du-palis-royal.html",
    tier: "balanced",
    browser: true,
    hardMs: 240_000,
    cmd: [
      "bash",
      "-c",
      'rm -rf "$HOME/.pagehaul/sessions/phv4-booking"; $BIN scrape https://www.booking.com/hotel/fr/grand-du-palis-royal.html --session=phv4-booking --tier=balanced --format=json; EC1=$?; test -d "$HOME/.pagehaul/sessions/phv4-booking" || exit 5; $BIN scrape https://www.booking.com/hotel/fr/grand-du-palis-royal.html --session=phv4-booking --tier=balanced --format=json; EC2=$?; test "$EC1" -eq 0 && test "$EC2" -eq 0',
    ],
    expect: {},
  },
  {
    name: "session tripadvisor: create + reuse (phv4-tripadvisor)",
    feature: "session",
    url: "https://www.tripadvisor.com/Attraction_Review-g187147-d188970-Reviews-Eiffel_Tower-Paris_Ile_de_France.html",
    tier: "balanced",
    browser: true,
    hardMs: 240_000,
    cmd: [
      "bash",
      "-c",
      'rm -rf "$HOME/.pagehaul/sessions/phv4-tripadvisor"; $BIN scrape https://www.tripadvisor.com/Attraction_Review-g187147-d188970-Reviews-Eiffel_Tower-Paris_Ile_de_France.html --session=phv4-tripadvisor --tier=balanced --format=json; EC1=$?; test -d "$HOME/.pagehaul/sessions/phv4-tripadvisor" || exit 5; $BIN scrape https://www.tripadvisor.com/Attraction_Review-g187147-d188970-Reviews-Eiffel_Tower-Paris_Ile_de_France.html --session=phv4-tripadvisor --tier=balanced --format=json; EC2=$?; test "$EC1" -eq 0 && test "$EC2" -eq 0',
    ],
    expect: {},
  },
  // ---- CDP x1 (mock URL via discovered browser-WS endpoint; zero live egress) ----
  {
    // Chromium headless + --remote-debugging-port=9222; the endpoint passed
    // to --cdp-endpoint is the FULL webSocketDebuggerUrl (bare ws://host:port
    // 404s — finding #20). Chrome is killed on every exit path. Row exit =
    // the scrape's exit code; content oracle pins the golden mock page.
    name: "CDP: scrape mock via discovered browser WS endpoint",
    feature: "cdp",
    url: `${MOCK}/static`,
    tier: "balanced",
    browser: true,
    hardMs: 120_000,
    cmd: [
      "bash",
      "-c",
      "rm -rf /tmp/phv4-cdp-profile; " +
        CHROME +
        ' --headless --remote-debugging-port=9222 --user-data-dir=/tmp/phv4-cdp-profile about:blank >/dev/null 2>&1 & CPID=$!; sleep 3; WSURL=$(curl -s http://127.0.0.1:9222/json/version | rg -o \'ws://[^"]+\'); test -n "$WSURL" || { kill $CPID 2>/dev/null; exit 7; }; $BIN scrape ' +
        MOCK +
        '/static --cdp-endpoint="$WSURL" --format=markdown; EC=$?; kill $CPID 2>/dev/null; wait $CPID 2>/dev/null; exit $EC',
    ],
    env: MOCKENV,
    expect: { substrings: ["Golden Test Page"], minChars: 100 },
  },
];
