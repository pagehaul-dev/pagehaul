// SPDX-License-Identifier: MIT
// Phase S — sentinel replays (campaign v4). 12 EXACT v3 invocations copied
// verbatim from the named source files (name, url, cmd, tier, expect — full
// row objects). Gate: every row must match its v3-fixed class — pass OR the
// row's honest-refusal class (coded refusal at exit!=0). Any dishonest row
// (challenge-as-content at exit 0, v1-style silent stub) trips the gate.
// Run: PAGEHAUL_BIN=<packed-bin> node tests/live-harness.mjs phaseS sentinels-v4 tests/phaseS-sentinels.mjs
export const tests = [
  // sentinel 1: imdb auto — v3 challenge-fixture site; pass or honest refusal, never challenge-as-content at exit 0
  {
    name: "https://www.imdb.com/title/tt0111161/ auto",
    feature: "scrape",
    url: "https://www.imdb.com/title/tt0111161/",
    tier: "auto",
    browser: false,
    cmd: [
      "$BIN",
      "scrape",
      "https://www.imdb.com/title/tt0111161/",
      "--tier=auto",
    ],
    expect: { headings: true, minChars: 50 },
  },
  // sentinel 2: imdb balanced — same class via the browser tier
  {
    name: "https://www.imdb.com/title/tt0111161/ balanced",
    feature: "scrape",
    url: "https://www.imdb.com/title/tt0111161/",
    tier: "balanced",
    browser: true,
    cmd: [
      "$BIN",
      "scrape",
      "https://www.imdb.com/title/tt0111161/",
      "--tier=balanced",
    ],
    expect: { headings: true, minChars: 50 },
  },
  // sentinel 3: r/programming auto — v3 proved-humanity fixture; honest refusal at exit!=0
  {
    name: "reddit r/programming auto — full listing content",
    url: "https://www.reddit.com/r/programming/",
    feature: "scrape",
    tier: "auto",
    cmd: ["$BIN", "scrape", "https://www.reddit.com/r/programming/"],
    // why 3000: v2's thin stub passed at 892 chars — a real 25-post listing
    // markdowns to several K. Below 3K = probable challenge/login interstitial.
    expect: { headings: true, minChars: 3000 },
  },
  // sentinel 4: r/programming balanced — same class via the browser tier
  {
    name: "reddit r/programming balanced — JS-rendered listing",
    url: "https://www.reddit.com/r/programming/",
    feature: "scrape",
    tier: "balanced",
    browser: true,
    cmd: [
      "$BIN",
      "scrape",
      "https://www.reddit.com/r/programming/",
      "--tier=balanced",
    ],
    expect: { headings: true, minChars: 3000 },
  },
  // sentinel 5: r/programming format=json — same class as JSON envelope of refusal or refused empty content
  {
    name: "reddit r/programming format=json — structured output",
    url: "https://www.reddit.com/r/programming/",
    feature: "scrape",
    tier: "auto",
    cmd: [
      "$BIN",
      "scrape",
      "https://www.reddit.com/r/programming/",
      "--format=json",
    ],
    expect: { json: true, minChars: 3000 },
  },
  // sentinel 6: old.reddit.com auto — legacy HTML path, honest refusal at exit!=0
  {
    name: "reddit old.reddit.com r/programming auto — legacy HTML path",
    url: "https://old.reddit.com/r/programming/",
    feature: "scrape",
    tier: "auto",
    cmd: ["$BIN", "scrape", "https://old.reddit.com/r/programming/"],
    expect: { headings: true, minChars: 3000 },
  },
  // sentinel 7: reuters article — pass with content >= floor or honest refusal, never 12-char stub at exit 0
  {
    name: "v1-replay: reuters.com/world",
    url: "https://www.reuters.com/world/",
    feature: "scrape",
    tier: "auto",
    cmd: ["$BIN", "scrape", "https://www.reuters.com/world/"],
    expect: { headings: true, minChars: 200 },
  },
  // sentinel 8: etsy listing — same class (pass or honest refusal)
  {
    name: "v1-replay: etsy.com listing",
    url: "https://www.etsy.com/listing/968310538",
    feature: "scrape",
    tier: "auto",
    cmd: ["$BIN", "scrape", "https://www.etsy.com/listing/968310538"],
    expect: { headings: true, minChars: 100 },
  },
  // sentinel 9: bestbuy — honest [TIER_EXCEEDED] or pass
  {
    name: "v1-replay: bestbuy.com",
    url: "https://www.bestbuy.com/site/logitech-g502-x-plus-wireless-gaming-mouse-black/6525805.p",
    feature: "scrape",
    tier: "auto",
    cmd: [
      "$BIN",
      "scrape",
      "https://www.bestbuy.com/site/logitech-g502-x-plus-wireless-gaming-mouse-black/6525805.p",
    ],
    expect: { headings: true, minChars: 100 },
  },
  // sentinel 10: stackoverflow — honest [CONTENT_BLOCKED] or pass
  {
    name: "v1-replay: stackoverflow.com question",
    url: "https://stackoverflow.com/questions/231767/the-python-yield-keyword-explained",
    feature: "scrape",
    tier: "auto",
    cmd: [
      "$BIN",
      "scrape",
      "https://stackoverflow.com/questions/231767/the-python-yield-keyword-explained",
    ],
    expect: { headings: true, minChars: 200 },
  },
  // sentinel 11: ebay itm — honest [WAF_BLOCKED] (site-block) or pass
  {
    name: "https://www.ebay.com/itm/233931088166 auto",
    feature: "scrape",
    url: "https://www.ebay.com/itm/233931088166",
    tier: "auto",
    browser: false,
    cmd: [
      "$BIN",
      "scrape",
      "https://www.ebay.com/itm/233931088166",
      "--tier=auto",
    ],
    expect: { headings: true, minChars: 50 },
  },
  // sentinel 12: go.dev — pass with content; the v1 silent-404 must not recur
  {
    name: "v1-replay: go.dev",
    url: "https://go.dev",
    feature: "scrape",
    tier: "auto",
    cmd: ["$BIN", "scrape", "https://go.dev"],
    expect: { headings: true, minChars: 500 },
  },
];
