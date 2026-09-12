// SPDX-License-Identifier: MIT
// Phase 1I — Reference, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-i-v4 tests/phase1-battery-i.mjs
// wikipedia URL reused verbatim from v3 battery-b for comparability.
// britannica ruling: no "web scraping" article exists (search-verified
// 2026-09-12); kept the brief's topic URL — domain is Cloudflare-walled at
// both tiers, so rows record honest refusals; substring = site name.
const S = (name, url, tier, extra = [], expect = {}) => ({
  name,
  feature: "scrape",
  url,
  tier,
  browser: tier === "balanced" || tier === "heavy",
  cmd: ["$BIN", "scrape", url, `--tier=${tier}`, ...extra],
  expect,
});

// Per-site core expectation: a substring ANY tier must find in markdown.
const MUST = {
  "https://en.wikipedia.org/wiki/Web_scraping": "scraping",
  "https://en.wiktionary.org/wiki/scraping": "scraping",
  "https://www.britannica.com/topic/web-scraping": "Britannica",
};

const AUTO_MIN = 3000; // encyclopedia articles are text-rich

const tests = [];
for (const [url, sub] of Object.entries(MUST)) {
  tests.push(
    S(`${url} auto`, url, "auto", [], { headings: true, minChars: AUTO_MIN }),
  );
  tests.push(
    S(`${url} ultralight`, url, "ultralight", [], {
      substrings: [sub],
      headings: true,
    }),
  );
  tests.push(
    S(`${url} light`, url, "light", [], { substrings: [sub], headings: true }),
  );
  tests.push(
    S(`${url} balanced`, url, "balanced", [], { headings: true, minChars: 50 }),
  );
  tests.push(
    S(`${url} metadata`, url, "auto", ["--metadata", "--format=json"], {
      json: true,
    }),
  );
  tests.push(
    S(`${url} selector`, url, "light", ["--selector", "h1"], { minChars: 3 }),
  );
  tests.push(
    S(`${url} robots`, url, "auto", ["--check-robots"], {
      headings: true,
      minChars: 50,
    }),
  );
}
export { tests };
