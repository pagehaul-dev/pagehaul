// SPDX-License-Identifier: MIT
// Phase 1 gate: browser canary — balanced tier must work on easy static sites
// before the full matrix runs. 3 identical systemic failures → HALT campaign.
export const tests = [
  {
    name: "canary 1: httpbin /html balanced tier",
    feature: "scrape",
    url: "https://httpbin.org/html",
    tier: "balanced",
    browser: true,
    cmd: ["$BIN", "scrape", "https://httpbin.org/html", "--tier=balanced"],
    expect: { substrings: ["Herman Melville", "Moby-Dick"], headings: true },
  },
  {
    name: "canary 2: example.com balanced tier",
    feature: "scrape",
    url: "https://example.com",
    tier: "balanced",
    browser: true,
    cmd: ["$BIN", "scrape", "https://example.com", "--tier=balanced"],
    expect: { substrings: ["Example Domain"], headings: true, minChars: 100 },
  },
  {
    name: "canary 3: httpbin /html heavy tier (stealth)",
    feature: "scrape",
    url: "https://httpbin.org/html",
    tier: "heavy",
    browser: true,
    cmd: ["$BIN", "scrape", "https://httpbin.org/html", "--tier=heavy"],
    expect: { substrings: ["Herman Melville"], headings: true },
  },
];
