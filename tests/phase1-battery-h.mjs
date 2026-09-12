// SPDX-License-Identifier: MIT
// Phase 1H — Video, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-h-v4 tests/phase1-battery-h.mjs
// URLs picked live 2026-09-12:
//   youtube watch?v=gQf4Vya5PbI — top trending video (FX trailer, 6.6M/48h)
//   vimeo.com/1181640742       — "2026 Staff Video" (staff-pick indexed live)
//   dailymotion.com/           — homepage (brief names the site, not a video)
//   sufjanstevens.bandcamp.com — artist page (clean pick; boniver/discover
//                                serve a "Client Challenge" at exit 0 — see
//                                ledger finding 10, probe files /tmp/pick-bc*.md)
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
  "https://www.youtube.com/watch?v=gQf4Vya5PbI": "YouTube",
  "https://vimeo.com/1181640742": "Vimeo",
  "https://www.dailymotion.com/": "Dailymotion",
  "https://sufjanstevens.bandcamp.com/": "Sufjan",
};

const AUTO_MIN = 1000; // watch pages are embed-noise-heavy; gate scores recorded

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
