// SPDX-License-Identifier: MIT
// Phase 1J — Government, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-j-v4 tests/phase1-battery-j.mjs
// All homepages (brief: gov.uk, usa.gov, nasa.gov homepage — sitemap 301 is
// Task 10's map row — who.int).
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
  "https://www.gov.uk/": "GOV.UK",
  "https://www.usa.gov/": "USA.gov",
  "https://www.nasa.gov/": "NASA",
  "https://www.who.int/": "WHO",
};

const AUTO_MIN = 1000; // gov homepages are nav-heavy but content-bearing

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
