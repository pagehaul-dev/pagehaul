// SPDX-License-Identifier: MIT
// Phase 1D — News sites, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-d-v4 tests/phase1-battery-d.mjs
// Reuters uses v3's exact /world/ section front (battery-b v1-replay row) — a
// section front is always current, so "fresh at run time" and "v3-comparable"
// resolve to the same URL. Picked/decided 2026-09-12.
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
  "https://apnews.com/": "AP",
  "https://www.theguardian.com/world": "Guardian",
  "https://www.bbc.com/news": "BBC",
  "https://www.aljazeera.com/news/": "Al Jazeera",
  "https://www.reuters.com/world/": "Reuters",
};

const AUTO_MIN = 3000; // news fronts are content-rich (v1 measured 23.7K–126K)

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
