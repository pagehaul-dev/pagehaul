// SPDX-License-Identifier: MIT
// Phase 1R — Reddit battery (campaign v3). User-mandated coverage expansion:
// v2 tested r/programming once (892 chars — thin). 4 tests, floor minChars 3000
// (council: 800 was below the stub it must catch; 20K would false-fail a lean listing).
// Run: PAGEHAUL_BIN=<installed> node tests/live-harness.mjs phase1 reddit tests/phase1-reddit.mjs
export const tests = [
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
  {
    name: "reddit old.reddit.com r/programming auto — legacy HTML path",
    url: "https://old.reddit.com/r/programming/",
    feature: "scrape",
    tier: "auto",
    cmd: ["$BIN", "scrape", "https://old.reddit.com/r/programming/"],
    expect: { headings: true, minChars: 3000 },
  },
];
