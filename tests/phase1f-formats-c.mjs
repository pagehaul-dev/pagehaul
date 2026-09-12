// SPDX-License-Identifier: MIT
// Phase 1F-C — format stratification, challenge-blocker sites 2 (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1f formats-c-v4 tests/phase1f-formats-c.mjs
// Split ruling: see phase1f-formats-a.mjs header. This group: etsy listing
// (WAF), britannica (Cloudflare Turnstile), allrecipes (403 WAF) — exactly 3
// distinct expected-block domains, under the kill-switch threshold, so all
// 9 rows run. Rows record honest refusals per the brief's expected shape.
const URLS = [
  "https://www.etsy.com/listing/968310538",
  "https://www.britannica.com/topic/web-scraping",
  "https://www.allrecipes.com/recipe/10813/best-chocolate-chip-cookies/",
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
