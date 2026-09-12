// SPDX-License-Identifier: MIT
// Phase 1F — Forums, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-f-v4 tests/phase1-battery-f.mjs
// stackoverflow URL reused verbatim from v3 battery-b for comparability.
// superuser question picked live 2026-09-12 (homepage + search — SO network
// serves this box a challenge wall on both tiers; see ledger).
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
  "https://news.ycombinator.com": "Hacker News",
  "https://lobste.rs/": "Lobsters",
  "https://stackoverflow.com/questions/231767/the-python-yield-keyword-explained":
    "Stack Overflow",
  "https://superuser.com/questions/171917/force-a-program-to-run-without-administrator-privileges-or-uac":
    "Super User",
};

const AUTO_MIN = 50; // short question pages are legitimate content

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
