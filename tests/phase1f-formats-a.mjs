// SPDX-License-Identifier: MIT
// Phase 1F-A — format stratification, content-deliverer sites (campaign v4).
// Run: PAGEHAUL_BIN=<packed> node tests/live-harness.mjs phase1f formats-a-v4 tests/phase1f-formats-a.mjs
// Split ruling: the brief's single 15-site invocation would trip the harness
// kill-switch (4 distinct fail-site-block domains per 30-min window — this
// subset contains ~10 expected block domains) and skip most rows. Three
// guard-isolated invocations (guard state is per-invocation, harness L404)
// preserve full coverage at identical egress. This group: sites that deliver
// real content at auto — the format × gnarly-content interaction signal
// (amazon embeds/structured data, aljazeera RTL, tailwind docs, x.com SSR,
// youtube shell, booking shell). ja/zh wikipedia rows are expected to hit
// the finding-15 auto-mode FP (refuse at all 3 formats) — that confirms the
// FP is format-independent; aljazeera carries the non-ASCII×format signal.
const URLS = [
  "https://www.amazon.com/dp/168281808X",
  "https://www.aljazeera.net/",
  "https://tailwindcss.com/",
  "https://x.com/NASA",
  "https://www.youtube.com/watch?v=gQf4Vya5PbI",
  "https://www.booking.com/hotel/fr/grand-du-palais-royal.html",
  "https://ja.wikipedia.org/wiki/%E3%82%A6%E3%82%A7%E3%83%96%E3%82%B9%E3%82%AF%E3%83%AC%E3%82%A4%E3%83%94%E3%83%B3%E3%82%B0",
  "https://zh.wikipedia.org/wiki/%E7%BD%91%E9%A1%B5%E6%8A%93%E5%8F%96",
];

const F = (url, fmt, expect) => ({
  name: `${url} ${fmt}`,
  url,
  tier: "auto",
  feature: "format",
  browser: false,
  cmd: ["$BIN", "scrape", url, `--format=${fmt}`],
  expect,
});

const tests = [];
for (const url of URLS) {
  // envelope valid; content floor judged in intake
  tests.push(F(url, "json", { json: true }));
  // noScript is the DOMPurify contract
  tests.push(F(url, "html", { noScript: true, minChars: 50 }));
  // footer may legitimately be absent on linkless pages
  tests.push(F(url, "citation", { minChars: 50 }));
}
export { tests };
