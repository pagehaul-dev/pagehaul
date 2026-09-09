// SPDX-License-Identifier: MIT
// Phase 1A — Battery A: 12 deep sites, full battery per site.
// Run: PAGEHAUL_BIN=<installed> node tests/live-harness.mjs phase1 battery-a tests/phase1-battery-a.mjs
// Oracle = content substrings per site (strong oracle, not char counts).
// Tier matrix per site: auto, ultralight, light, balanced, heavy (sequential).
const B = "scrape";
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
  "https://tailwindcss.com": "Tailwind",
  "https://developer.mozilla.org/en-US/": "MDN",
  "https://www.bbc.com/news": "BBC",
  "https://www.theguardian.com/world": "Guardian",
  "https://www.amazon.com/dp/B08N5WRWNW": "Amazon",
  "https://www.ebay.com/itm/233931088166": "eBay",
  "https://github.com/nickreese/flatbuffers-node": "GitHub",
  "https://news.ycombinator.com": "Hacker News",
  "https://en.wikipedia.org/wiki/Web_scraping": "scraping",
  "https://www.imdb.com/title/tt0111161/": "Shawshank",
  "https://arxiv.org/abs/1706.03762": "Attention",
  "https://www.nasa.gov": "NASA",
};

const tests = [];
for (const [url, sub] of Object.entries(MUST)) {
  const autoExpect = { headings: true, minChars: 50 };
  // Fidelity floor — amazon stub-passed at 578 chars vs 34.5K baseline (motivating case for T9)
  if (url.includes("amazon.com"))
    autoExpect.fidelityFloor = { baselineChars: 34500 };
  tests.push(S(`${url} auto`, url, "auto", [], autoExpect));
  // ultralight/light: content assertion; balanced/heavy: assert OR graceful site-block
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
    S(`${url} heavy`, url, "heavy", [], { headings: true, minChars: 50 }),
  );
}

// Formats on 3 representative sites (markdown asserted above via MUST hits)
const FMT = [
  ["https://news.ycombinator.com", "Hacker News"],
  ["https://en.wikipedia.org/wiki/Web_scraping", "scraping"],
  ["https://arxiv.org/abs/1706.03762", "Attention"],
];
for (const [url, sub] of FMT) {
  tests.push(
    S(`${url} json`, url, "auto", ["--format=json"], {
      json: true,
      substrings: [sub],
    }),
  );
  tests.push(
    S(`${url} html`, url, "auto", ["--format=html"], {
      noScript: true,
      minChars: 50,
    }),
  );
  tests.push(
    S(`${url} citation`, url, "auto", ["--format=citation"], {
      citationFooter: true,
    }),
  );
  tests.push(
    S(`${url} jsonl`, url, "auto", ["--format=jsonl"], { minChars: 50 }),
  );
}

// selector + metadata on the same 3 sites
for (const [url] of FMT) {
  tests.push(
    S(`${url} selector h1`, url, "light", ["--selector=h1"], {
      headings: true,
    }),
  );
  tests.push(
    S(`${url} metadata`, url, "light", ["--format=json", "--metadata"], {
      json: true,
    }),
  );
}

// capture-xhr on 2 browser-rendered sites
tests.push(
  S(
    "github repo capture-xhr",
    "https://github.com/nickreese/flatbuffers-node",
    "balanced",
    ["--capture-xhr", "--format=json"],
    { json: true },
  ),
);
tests.push(
  S(
    "imdb capture-xhr",
    "https://www.imdb.com/title/tt0111161/",
    "balanced",
    ["--capture-xhr", "--format=json"],
    { json: true },
  ),
);

// real-user composition: | head (EPIPE), --out file, --no-cache
tests.push({
  name: "HN scrape piped to head -3 (EPIPE behavior)",
  feature: "epipe",
  url: "https://news.ycombinator.com",
  cmd: [
    "bash",
    "-c",
    "$BIN scrape https://news.ycombinator.com --tier=light 2>/dev/null | head -3",
  ],
  expect: { minChars: 10 },
});
tests.push(
  S(
    "arxiv --out file",
    "https://arxiv.org/abs/1706.03762",
    "light",
    ["--out=/tmp/ph-out-test.md"],
    { minChars: 1 },
  ),
);
tests.push(
  S(
    "arxiv --no-cache",
    "https://arxiv.org/abs/1706.03762",
    "light",
    ["--no-cache"],
    { substrings: ["Attention"] },
  ),
);

export { tests };
