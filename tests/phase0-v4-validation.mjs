// SPDX-License-Identifier: MIT
// Phase 0 v4 — oracle validation for battery types new in v4:
// screenshot, session, capture-xhr, selector-zero-match, batch(bulk), watch.
// All rows hit the local mock server — zero external egress.
//
// Oracle corrections vs the brief (verified by probe before writing):
// - Port 18932 (mock-realworld.mjs PORT), not 18080.
// - Routes /static + /about (mock has no /content or /content2 — those 404).
// - Per-row env carries MOCK + SSRF bypass (localhost needs it; harness merges
//   t.env over process.env, so rows are self-contained — no shell exports).
// - Session oracle reads ~/.pagehaul/sessions (session.mjs SESSIONS_DIR), not
//   a find over the repo root — sessions never land in the repo tree.
// - Watch oracle backgrounds the CLI (watchLoop loops until SIGTERM by design),
//   waits for the first-check log line, SIGTERMs, asserts exit 0. A bare
//   foreground `watch --interval=5m` never exits and would trip the 90s
//   harness timeout instead of testing anything.
// - Selector oracle tightened to ZM_OK (warning text verified:
//   `[selector] no elements matched ...` on stderr).
// - Bulk oracle asserts count>=2 (each jsonl result carries one "url" line).
const MOCK = "http://127.0.0.1:18932";
const ENV = {
  MOCK,
  NODE_ENV: "",
  PAGEHAUL_SSRF_BYPASS: "1", // localhost mock requires SSRF bypass (dev/test only)
};

const tests = [];
const mk = (name, cmd, expect = {}, extra = {}) => ({
  name,
  feature: "phase0",
  tier: extra.tier || "auto",
  browser: extra.browser || false,
  url: extra.url || null,
  cmd,
  env: ENV,
  expect,
});

tests.push(
  mk(
    "screenshot: PNG written to dir",
    [
      "bash",
      "-c",
      `d=$(mktemp -d); $BIN scrape "$MOCK/static" --tier=balanced --screenshot="$d" --format=json >/dev/null 2>&1; ls "$d"/*.png >/dev/null 2>&1 && echo SCREENSHOT_OK; rm -rf "$d"`,
    ],
    { substrings: ["SCREENSHOT_OK"] },
    { tier: "balanced", browser: true, url: `${MOCK}/static` },
  ),
);

tests.push(
  mk(
    "session: named session dir created",
    [
      "bash",
      "-c",
      `$BIN scrape "$MOCK/static" --tier=balanced --session=phv4-phase0 --format=markdown >/dev/null 2>&1; [ -d "$HOME/.pagehaul/sessions/phv4-phase0" ] && echo SESSION_OK`,
    ],
    { substrings: ["SESSION_OK"] },
    { tier: "balanced", browser: true, url: `${MOCK}/static` },
  ),
);

// why: asserts the DOCUMENTED contract (--help + README: --capture-xhr captures
// XHR/fetch responses into JSON output). KNOWN RED at write time — see Task 3
// report: scrape.mjs never forwards the flag to runScrape (one-line product
// fix, out of scope). Fixture (/xhr + /api/data with content-length) and
// capture mechanics (direct runScrape with captureXhr:true yields the xhr key)
// are both verified — the CLI wiring is the sole gap.
tests.push(
  mk(
    "capture-xhr: fixture response captured in JSON",
    [
      "bash",
      "-c",
      `$BIN scrape "$MOCK/xhr" --tier=balanced --capture-xhr --format=json 2>/dev/null | grep -o "xhr-capture-ok" | head -1`,
    ],
    { substrings: ["xhr-capture-ok"] },
    { tier: "balanced", browser: true, url: `${MOCK}/xhr` },
  ),
);

tests.push(
  mk(
    "selector zero-match: warns, does not lie",
    [
      "bash",
      "-c",
      `$BIN scrape "$MOCK/static" --tier=light --selector="#does-not-exist" --format=markdown 2>&1 | grep -qiE "no (elements|match)" && echo ZM_OK`,
    ],
    { substrings: ["ZM_OK"] },
    { tier: "light", url: `${MOCK}/static` },
  ),
);

tests.push(
  mk(
    "bulk: --batch file processes 2 URLs",
    [
      "bash",
      "-c",
      `f=$(mktemp); printf '%s\\n%s\\n' "$MOCK/static" "$MOCK/about" > "$f"; n=$($BIN scrape --batch="$f" --tier=light --format=jsonl 2>/dev/null | grep -c '"url"'); rm -f "$f"; [ "$n" -ge 2 ] && echo BULK_OK_2`,
    ],
    { substrings: ["BULK_OK_2"] },
    { tier: "light", url: null },
  ),
);

tests.push(
  mk(
    "watch: first check logs, SIGTERM exits cleanly",
    [
      "bash",
      "-c",
      `o=$(mktemp); $BIN watch "$MOCK/static" --interval=5m --format=markdown >"$o" 2>&1 & pid=$!; for i in $(seq 1 45); do grep -qE "unchanged|CHANGED" "$o" 2>/dev/null && break; sleep 1; done; kill -TERM $pid 2>/dev/null; wait $pid; echo WATCH_EXIT_$?; rm -f "$o"`,
    ],
    { substrings: ["WATCH_EXIT_0"] },
    { url: `${MOCK}/static` },
  ),
);

export { tests };
