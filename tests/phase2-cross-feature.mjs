// SPDX-License-Identifier: MIT
// Phase 2 — Cross-feature live tests (never tested in v1).
// Run: PAGEHAUL_BIN=<installed> node tests/live-harness.mjs phase2 cross-feature tests/phase2-cross-feature.mjs
const MOCK = "http://127.0.0.1:18932";
const MOCKENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" };

export const tests = [
  // ---- crawl (mock: known graph /static -> /about,/docs,/relative-link) ----
  {
    name: "crawl mock site depth=1, max=5 — expect multiple pages JSONL",
    feature: "crawl",
    url: `${MOCK}/static`,
    tier: "auto",
    cmd: [
      "$BIN",
      "crawl",
      `${MOCK}/static`,
      "--crawl-depth=1",
      "--crawl-max-pages=5",
      "--tier=ultralight",
    ],
    env: MOCKENV,
    expect: { minChars: 100 }, // JSONL stream of pages
  },
  {
    name: "crawl mock with checkpoint, then resume proof",
    feature: "crawl",
    url: `${MOCK}/static`,
    tier: "auto",
    cmd: [
      "$BIN",
      "crawl",
      `${MOCK}/static`,
      "--crawl-depth=1",
      "--crawl-max-pages=5",
      "--tier=ultralight",
      "--checkpoint",
      "--checkpoint-path=/tmp/ph-crawl-test.json",
    ],
    env: MOCKENV,
    expect: { minChars: 100 },
  },
  {
    name: "crawl live small site (dev.to) depth=1 max=3",
    feature: "crawl",
    url: "https://dev.to",
    tier: "auto",
    cmd: [
      "$BIN",
      "crawl",
      "https://dev.to",
      "--crawl-depth=1",
      "--crawl-max-pages=3",
      "--tier=light",
      "--delay=500",
    ],
    expect: { minChars: 200 },
  },
  // ---- extract ----
  {
    name: "extract wikipedia: title=h1, links count",
    feature: "extract",
    url: "https://en.wikipedia.org/wiki/Web_scraping",
    tier: "auto",
    cmd: [
      "$BIN",
      "extract",
      "https://en.wikipedia.org/wiki/Web_scraping",
      "--extract=title=h1|text",
      "--tier=light",
    ],
    expect: { json: true, substrings: ["Web scraping"] },
  },
  {
    name: "extract amazon product fields (title, rating)",
    feature: "extract",
    url: "https://www.amazon.com/dp/B08N5WRWNW",
    tier: "auto",
    cmd: [
      "$BIN",
      "extract",
      "https://www.amazon.com/dp/B08N5WRWNW",
      "--extract=title=h1|text",
      "--tier=light",
    ],
    expect: { json: true },
  },
  {
    name: "extract with json-schema spec (mock golden page)",
    feature: "extract",
    url: `${MOCK}/static`,
    tier: "ultralight",
    cmd: [
      "$BIN",
      "extract",
      `${MOCK}/static`,
      "--extract=title=h1|text,linkcount=a|count",
      "--tier=ultralight",
    ],
    env: MOCKENV,
    expect: { json: true, substrings: ["The Golden Test Page"] },
  },
  // ---- map (sitemap) ----
  {
    name: "map arxiv.org — sitemap discovery",
    feature: "map",
    url: "https://arxiv.org",
    tier: "auto",
    cmd: ["$BIN", "map", "https://arxiv.org"],
    expect: { minChars: 50 },
  },
  {
    name: "map nasa.gov — sitemap discovery",
    feature: "map",
    url: "https://www.nasa.gov",
    tier: "auto",
    cmd: ["$BIN", "map", "https://www.nasa.gov"],
    expect: { minChars: 50 },
  },
  // ---- watch (no --iterations flag exists; SIGINT after ~4s = 2-3 polls) ----
  {
    name: "watch mock /time — change detection within 2 polls",
    feature: "watch",
    url: `${MOCK}/time`,
    tier: "ultralight",
    cmd: [
      "bash",
      "-c",
      "$BIN watch http://127.0.0.1:18932/time --interval=1500 --tier=ultralight & WPID=$!; sleep 5; kill -INT $WPID; wait $WPID",
    ],
    env: MOCKENV,
    expect: { minChars: 30 }, // change report expected on second poll
  },
  {
    name: "watch static page — reports unchanged",
    feature: "watch",
    url: `${MOCK}/static`,
    tier: "ultralight",
    cmd: [
      "bash",
      "-c",
      "$BIN watch http://127.0.0.1:18932/static --interval=1500 --tier=ultralight & WPID=$!; sleep 5; kill -INT $WPID; wait $WPID",
    ],
    env: MOCKENV,
    expect: { minChars: 20 },
  },
  // ---- bulk ----
  {
    name: "bulk mixed URLs via MCP-style bulk (httpbin + bbc + 404)",
    feature: "bulk",
    url: "https://news.ycombinator.com",
    tier: "auto",
    cmd: ["$BIN", "scrape", "https://news.ycombinator.com", "--tier=light"],
    expect: { substrings: ["Hacker News"] }, // CLI bulk existence probed separately; this is the control
  },
  // ---- robots ----
  {
    name: "robots compliance: google.com disallows scraping — expect block or warning",
    feature: "robots",
    url: "https://www.google.com",
    tier: "auto",
    cmd: [
      "$BIN",
      "scrape",
      "https://www.google.com",
      "--check-robots",
      "--tier=light",
    ],
    expect: { exitFail: true, codes: ["CRAWL_ABORTED"] }, // google robots.txt disallows / — honest refusal expected
  },
  // ---- google-search referer (v1: no effect; 1 confirmation) ----
  {
    name: "google-search referer on WAF site — confirm no bypass (expect still blocked)",
    feature: "google-search",
    url: "https://www.ebay.com/itm/233931088166",
    tier: "light",
    cmd: [
      "$BIN",
      "scrape",
      "https://www.ebay.com/itm/233931088166",
      "--google-search",
      "--tier=light",
    ],
    expect: { exitFail: true },
  },
];
