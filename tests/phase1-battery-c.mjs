// SPDX-License-Identifier: MIT
// Phase 1C — Docs/dev sites, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-c-v4 tests/phase1-battery-c.mjs
// Tier matrix per site: auto (content-rich floor), ultralight/light (substring
// oracle), balanced, metadata-json, h1 selector, check-robots.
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
  "https://nodejs.org/en": "Node.js",
  "https://kotlinlang.org/docs/home.html": "Kotlin",
  "https://www.postgresql.org/docs/": "PostgreSQL",
  "https://tailwindcss.com/": "Tailwind",
  "https://go.dev/": "Go",
};

const AUTO_MIN = 3000; // docs pages are content-rich (v1: 8-15K measured)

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
