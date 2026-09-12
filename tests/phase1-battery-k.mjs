// SPDX-License-Identifier: MIT
// Phase 1K — Academic, full per-site matrix (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1 battery-k-v4 tests/phase1-battery-k.mjs
// arxiv + MDN URLs reused verbatim from v3 battery-b for comparability.
// pubmed pick (live 2026-09-12): PMID 38959592 — first result of an on-topic
// search ("Web scraping of user-simulated online nutrition information...").
// doi.org pick: the Attention paper's DataCite DOI (10.48550/arXiv.1706.03762)
// — resolves 301 to the arxiv abs page; redirect-follow expectation: content
// delivered (probe: 12244 chars at ultralight) OR coded honest error, both
// recorded — classification decides in the research loop.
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
  "https://arxiv.org/abs/1706.03762": "Attention",
  "https://pubmed.ncbi.nlm.nih.gov/38959592/": "PubMed",
  "https://doi.org/10.48550/arXiv.1706.03762": "Attention",
  "https://developer.mozilla.org/en-US/": "MDN",
};

const AUTO_MIN = 2000; // abstract pages are moderate-length text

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
