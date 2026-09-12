// SPDX-License-Identifier: MIT
// Phase 1E — E-commerce, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-e-v4 tests/phase1-battery-e.mjs
// Product URLs picked live at run time (2026-09-12) — never stale:
//   amazon  dp/168281808X   — current #1 bestseller book ("Threshing", Empyrean)
//   walmart ip/…/11381374703 — Apple AirPods 4 (electronics category page pick)
//   newegg  p/N82E16823942001 — MCHOSE Ace68 Turbo keyboard (homepage pick)
// etsy/bestbuy reuse v3 battery-b URLs verbatim for v3→v4 comparability.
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
  "https://www.amazon.com/dp/168281808X": "Amazon",
  "https://www.walmart.com/ip/Apple-AirPods-4/11381374703": "Walmart",
  "https://www.newegg.com/p/N82E16823942001": "Newegg",
  "https://www.etsy.com/listing/968310538": "Etsy",
  "https://www.bestbuy.com/site/logitech-g502-x-plus-wireless-gaming-mouse-black/6525805.p":
    "Best Buy",
};

const AUTO_MIN = 2000; // e-commerce pages are mid-rich (v1: 2-35K measured)

const tests = [];
for (const [url, sub] of Object.entries(MUST)) {
  const autoExpect = { headings: true, minChars: AUTO_MIN };
  // Fidelity floor (v3 battery-a pattern) — amazon stub-passed at 578 chars
  // vs 34.5K baseline in v1; floor catches the stub-pass class.
  if (url.includes("amazon.com"))
    autoExpect.fidelityFloor = { baselineChars: 34500 };
  tests.push(S(`${url} auto`, url, "auto", [], autoExpect));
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
