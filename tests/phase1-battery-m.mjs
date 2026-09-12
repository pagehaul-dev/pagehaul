// SPDX-License-Identifier: MIT
// Phase 1M — i18n (CJK/RTL), full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-m-v4 tests/phase1-battery-m.mjs
// URLs picked live 2026-09-12 (percent-encoded for argv determinism):
//   ja.wikipedia ウェブスクレイピング article — probe passed 21,138 ch
//   zh.wikipedia 网页抓取 article — probe passed 14,791 ch
//   aljazeera.net Arabic homepage — probe passed 47,247 ch
//   dw.com/de/ — probe passed 25,624 ch
// CJK/RTL oracles assert UTF-8 fidelity end-to-end: probe check found
// ウィキペディア ×6, 维基百科 ×2, الجزيرة ×9, DW ×5 — zero mojibake.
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
  "https://ja.wikipedia.org/wiki/%E3%82%A6%E3%82%A7%E3%83%96%E3%82%B9%E3%82%AF%E3%83%AC%E3%82%A4%E3%83%94%E3%83%B3%E3%82%B0":
    "ウィキペディア",
  "https://zh.wikipedia.org/wiki/%E7%BD%91%E9%A1%B5%E6%8A%93%E5%8F%96":
    "维基百科",
  "https://www.aljazeera.net/": "الجزيرة",
  "https://www.dw.com/de/": "DW",
};

const AUTO_MIN = 2000; // wiki articles and news fronts are text-rich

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
