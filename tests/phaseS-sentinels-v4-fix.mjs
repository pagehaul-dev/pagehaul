// SPDX-License-Identifier: MIT
// Phase S post-fix re-check (campaign v4, prep-fix V2r). The 2 rows that
// tripped the sentinel gate (reddit challenge-as-content at exit 0), copied
// verbatim from tests/phaseS-sentinels.mjs (rows 3 + 5). Run AFTER the V2r
// fix lands + the packed binary is rebuilt — expect honest [CONTENT_BLOCKED]
// refusals at exit != 0, never the challenge page at exit 0.
// Run: PAGEHAUL_BIN=<packed-bin> node tests/live-harness.mjs phaseS sentinels-v4-fix tests/phaseS-sentinels-v4-fix.mjs
export const tests = [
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
];
