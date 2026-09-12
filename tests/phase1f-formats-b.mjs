// SPDX-License-Identifier: MIT
// Phase 1F-B — format stratification, challenge-blocker sites 1 (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1f formats-b-v4 tests/phase1f-formats-b.mjs
// Split ruling: see phase1f-formats-a.mjs header. This group: v3 challenge
// domains (imdb AWS WAF, reddit prove-humanity, old.reddit network-security)
// plus reuters (401 wall — placed LAST: 4 distinct blocked domains trips the
// kill-switch, so reuters' html/citation rows will record as skipped-killswitch;
// reuters has the least marginal format signal — 401s are format-independent,
// already taxonomyed as finding 7 from a full 7-row phase1 battery).
// Expected shape per brief: "citation rows on blocked sites will refuse
// honestly — that's the expected shape."
const URLS = [
  "https://www.imdb.com/title/tt0111161/",
  "https://www.reddit.com/r/programming/",
  "https://old.reddit.com/r/programming/",
  "https://www.reuters.com/world/",
];

const F = (url, fmt, expect) => ({
  name: `${url} ${fmt}`,
  url,
  tier: "auto",
  feature: "format",
  browser: false,
  cmd: ["$BIN", "scrape", url, `--format=${fmt}`],
  expect,
});

const tests = [];
for (const url of URLS) {
  tests.push(F(url, "json", { json: true }));
  tests.push(F(url, "html", { noScript: true, minChars: 50 }));
  tests.push(F(url, "citation", { minChars: 50 }));
}
export { tests };
