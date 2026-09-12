// SPDX-License-Identifier: MIT
// Phase 1G — Social, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-g-v4 tests/phase1-battery-g.mjs
// x.com: public profile (NASA) — expect honest block or minimal content,
// behavior recorded (per plan). reddit/old.reddit NOT duplicated (sentinels).
// Per-site AUTO_MIN: mastodon 1000 (rich public timeline), x.com 50 (minimal).
const S = (name, url, tier, extra = [], expect = {}) => ({
  name,
  feature: "scrape",
  url,
  tier,
  browser: tier === "balanced" || tier === "heavy",
  cmd: ["$BIN", "scrape", url, `--tier=${tier}`, ...extra],
  expect,
});

// url -> [must-substring, autoMin]
const MUST = {
  "https://mastodon.social/": ["Mastodon", 1000],
  "https://x.com/NASA": ["NASA", 50],
};

const tests = [];
for (const [url, [sub, autoMin]] of Object.entries(MUST)) {
  tests.push(
    S(`${url} auto`, url, "auto", [], { headings: true, minChars: autoMin }),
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
