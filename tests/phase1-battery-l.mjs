// SPDX-License-Identifier: MIT
// Phase 1L — Lifestyle, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-l-v4 tests/phase1-battery-l.mjs
// URLs picked live 2026-09-12:
//   allrecipes recipe/10813 best-chocolate-chip-cookies (canonical classic)
//   seriouseats the-pizza-lab-three-doughs-to-know (evergreen article)
//   tripadvisor Eiffel Tower attraction page (g187147-d188151)
//   lonelyplanet articles/best-fall-road-trips-usa-and-canada (homepage link)
//   booking.com hotel/fr/grand-du-palais-royal (Paris, search-picked)
// Pick probes: lonelyplanet passes ultralight (38,919 ch); allrecipes/
// seriouseats/tripadvisor WAF 403 at ultralight; booking empty shell.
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
  "https://www.allrecipes.com/recipe/10813/best-chocolate-chip-cookies/":
    "Allrecipes",
  "https://www.seriouseats.com/the-pizza-lab-three-doughs-to-know":
    "Serious Eats",
  "https://www.tripadvisor.com/Attraction_Review-g187147-d188151-Reviews-Eiffel_Tower-Paris_Ile_de_France.html":
    "Tripadvisor",
  "https://www.lonelyplanet.com/articles/best-fall-road-trips-usa-and-canada":
    "Lonely Planet",
  "https://www.booking.com/hotel/fr/grand-du-palais-royal.html": "Booking.com",
};

const AUTO_MIN = 2000; // recipes/attractions/hotels are text+nav rich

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
