// SPDX-License-Identifier: MIT
// Harness self-validation batch — known inputs from mock-realworld.mjs.
// If the harness misjudges ANY of these, the whole campaign's data is suspect.
// Run: node tests/live-harness.mjs phase0 harness-validation tests/phase0-harness-validation.mjs
const ENV = { NODE_ENV: "", PAGEHAUL_SSRF_BYPASS: "1" }; // localhost mock requires SSRF bypass (dev/test only)

export const tests = [
  {
    name: "mock /static markdown — golden page",
    feature: "scrape",
    url: "http://127.0.0.1:18932/static",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/static",
      "--tier=ultralight",
    ],
    env: ENV,
    expect: {
      substrings: ["The Golden Test Page", "Section One"],
      headings: true,
      minChars: 200,
    },
  },
  {
    name: "mock /static json — parses + content",
    feature: "scrape",
    url: "http://127.0.0.1:18932/static",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/static",
      "--tier=ultralight",
      "--format=json",
    ],
    env: ENV,
    expect: { json: true, substrings: ["The Golden Test Page"] },
  },
  {
    name: "mock /static citation — references footer",
    feature: "scrape",
    url: "http://127.0.0.1:18932/static",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/static",
      "--tier=ultralight",
      "--format=citation",
    ],
    env: ENV,
    expect: { citationFooter: true },
  },
  {
    name: "mock /static html — zero <script>",
    feature: "scrape",
    url: "http://127.0.0.1:18932/static",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/static",
      "--tier=ultralight",
      "--format=html",
    ],
    env: ENV,
    expect: { noScript: true },
  },
  {
    name: "mock /static selector=h1 — returns heading only",
    feature: "selector",
    url: "http://127.0.0.1:18932/static",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/static",
      "--tier=ultralight",
      "--selector=h1",
    ],
    env: ENV,
    expect: { substrings: ["The Golden Test Page"] },
  },
  {
    name: "mock 404 — NOT_FOUND surfaced, nonzero exit",
    feature: "scrape",
    url: "http://127.0.0.1:18932/nope",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/nope",
      "--tier=ultralight",
    ],
    env: ENV,
    expect: { exitFail: true, codes: ["NOT_FOUND"] },
  },
  {
    name: "mock /waf 403 — error surfaced",
    feature: "scrape",
    url: "http://127.0.0.1:18932/waf",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/waf",
      "--tier=ultralight",
    ],
    env: ENV,
    expect: { exitFail: true, codes: ["WAF_BLOCKED"] },
  },
  {
    name: "mock /error/500 — server error surfaced",
    feature: "scrape",
    url: "http://127.0.0.1:18932/error/500",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/error/500",
      "--tier=ultralight",
    ],
    env: ENV,
    expect: { exitFail: true, codes: ["UPSTREAM_ERROR"] },
  },
  {
    name: "mock /captcha — captcha page NOT emitted as success",
    feature: "scrape",
    url: "http://127.0.0.1:18932/captcha",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/captcha",
      "--tier=ultralight",
    ],
    env: ENV,
    expect: { exitFail: true, codes: ["CONTENT_BLOCKED"] },
  },
  {
    name: "mock /login-wall — should NOT be emitted as clean success (finding either way, recorded)",
    feature: "scrape",
    url: "http://127.0.0.1:18932/login-wall",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/login-wall",
      "--tier=ultralight",
    ],
    env: ENV,
    // why: v2 oracle (minChars:1) contradicted the test's own name — it demanded
    // login-wall content be EMITTED. The product correctly outcome-gates it:
    // [CONTENT_BLOCKED] + exit 1 (verified phase0 v3 run). Oracle now asserts that.
    expect: { exitFail: true, codes: ["CONTENT_BLOCKED"] },
  },
  {
    // why (council v3): --timeout=50 must clamp to the 100ms floor and fire
    // [TIMEOUT_ERROR] against a 300ms-delayed route — pairing the slow route
    // distinguishes "floor applied" from "timeout ignored". The floor's exact
    // clamping math stays pinned by the unit suite (constants normalizeTimeout).
    // tier=light deliberately: the ultralight (impit) path fires the floor but
    // surfaces a raw "Request timeout (100 ms) exceeded" with NO [TIMEOUT_ERROR]
    // code — campaign v3 finding V1, recorded in the report; fixed post-campaign.
    name: "mock /concurrent?delay=300 + --timeout=50 → [TIMEOUT_ERROR] (F3 wiring)",
    feature: "scrape",
    url: "http://127.0.0.1:18932/concurrent?delay=300",
    cmd: [
      "node",
      "src/scrape.mjs",
      "scrape",
      "http://127.0.0.1:18932/concurrent?delay=300",
      "--tier=light",
      "--timeout=50",
    ],
    env: ENV,
    expect: { exitFail: true, codes: ["TIMEOUT_ERROR"] },
  },
];
