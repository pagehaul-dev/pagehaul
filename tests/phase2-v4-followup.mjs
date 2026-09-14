// SPDX-License-Identifier: MIT
// Phase 2 follow-up — mechanical fixes to Task-10 rows + unvalidated machinery (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase2 v4-followup tests/phase2-v4-followup.mjs
//
// Three rows, each targeting a gap the main batteries exposed:
//
// 1. CDP redo — the original CDP row failed on a harness artifact, not a
//    product defect: `rg` is not on the default PATH rows see (it resolves
//    only through the interactive shell snapshot). Fixed: POSIX grep, fresh
//    port 9223 (no stale listener), and an EXIT trap so Chrome dies on every
//    path (the original exit-7 guard skipped the kill when discovery failed,
//    orphaning the listener that then broke the rerun's port bind).
// 2. Checkpoint machinery on mock — the live checkpoint row (wiki seed) was
//    collateral damage from finding 15 (FP refusal → crawl threw →
//    completion-save never ran; crawl.mjs:755 re-wraps the refusal as
//    FETCH_FAILED "check network" — miscoded, ledgered). This row validates
//    the actual machinery with zero live egress: run 1 writes the
//    checkpoint, run 2 resumes from the complete checkpoint (exit 0, 0 new
//    pages — the v3 "stale checkpoint" lesson turned into a deliberate
//    resume oracle).
// 3. Wikipedia map on the CORRECT URL — en.wikipedia.org/sitemap.xml is a
//    plain 404 (curl-verified; the task-10 brief's "sitemap.xml exists"
//    premise was wrong). robots.txt declares:
//    https://en.wikipedia.org/w/rest.php/site/v1/sitemap/0. Honest shape
//    either way: URLs pass, or an uncoded "no URLs found" failure — which
//    would pin the map taxonomy gap (cli-handlers.mjs:462) on a VALID url,
//    proving it is not a 404-only artifact.
const MOCK = "http://127.0.0.1:18932";
const MOCKENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" };
const CHROME =
  "/home/light/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome";

export const tests = [
  {
    name: "CDP redo: scrape mock via discovered browser WS endpoint (grep, port 9223)",
    feature: "cdp",
    url: `${MOCK}/static`,
    tier: "balanced",
    browser: true,
    hardMs: 120_000,
    cmd: [
      "bash",
      "-c",
      "rm -rf /tmp/phv4-cdp-profile2; " +
        CHROME +
        " --headless --remote-debugging-port=9223 --user-data-dir=/tmp/phv4-cdp-profile2 about:blank >/dev/null 2>&1 & CPID=$!; trap 'kill $CPID 2>/dev/null' EXIT; sleep 3; WSURL=$(curl -s http://127.0.0.1:9223/json/version | grep -o 'ws://[^\"]*' | head -1); test -n \"$WSURL\" || exit 7; $BIN scrape " +
        MOCK +
        '/static --cdp-endpoint="$WSURL" --format=markdown; EC=$?; exit $EC',
    ],
    env: MOCKENV,
    expect: { substrings: ["Golden Test Page"], minChars: 100 },
  },
  {
    name: "checkpoint machinery on mock: run1 writes, run2 resumes (exit 0)",
    feature: "checkpoint",
    url: `${MOCK}/static`,
    tier: "ultralight",
    browser: false,
    hardMs: 60_000,
    cmd: [
      "bash",
      "-c",
      "rm -f /tmp/ph-cp-mock-v4.json; $BIN crawl " +
        MOCK +
        "/static --crawl-depth=1 --crawl-max-pages=3 --format=jsonl --tier=ultralight --checkpoint --checkpoint-path=/tmp/ph-cp-mock-v4.json; test -s /tmp/ph-cp-mock-v4.json || exit 4; $BIN crawl " +
        MOCK +
        "/static --crawl-depth=1 --crawl-max-pages=3 --format=jsonl --tier=ultralight --checkpoint --checkpoint-path=/tmp/ph-cp-mock-v4.json",
    ],
    env: MOCKENV,
    expect: {},
  },
  {
    name: "map wikipedia robots-declared sitemap (REST sitemap/0)",
    feature: "map",
    url: "https://en.wikipedia.org/w/rest.php/site/v1/sitemap/0",
    tier: "auto",
    browser: false,
    cmd: [
      "$BIN",
      "map",
      "https://en.wikipedia.org/w/rest.php/site/v1/sitemap/0",
    ],
    expect: { minChars: 50 },
  },
];
