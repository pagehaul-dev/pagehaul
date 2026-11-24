#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * benchmark/drive-pagehaul.mjs
 *
 * Drive pagehaul scrape against one URL; emit one JSON measurement object.
 * Calls scrapeUrl directly (in-process) so result.tier is accessible for
 * auto-escalation tracking. tree-rss --json-merge wraps this for RSS.
 *
 * Usage:
 *   node benchmark/drive-pagehaul.mjs <url> <tier>
 *
 * Emits: {tool, tier, url, ok, wall_ms, body_len, text_len, markdown_len,
 *         selected_tier, error}
 */

import { scrapeUrl } from "../src/lib/scrape.mjs";
import { closeWarmPool } from "../src/lib/browser.mjs";

const url = process.argv[2];
const tier = process.argv[3] || "auto";
const record = {
  tool: "pagehaul",
  tier,
  url,
  ok: false,
  wall_ms: 0,
  body_len: 0,
  text_len: 0,
  markdown_len: 0,
  selected_tier: null,
  error: null,
};

const t0 = Date.now();
try {
  // scrapeUrl signature: (url, tier, format, opts) — tier/format are positional.
  // checkRobots: false — competitor drivers don't check robots; fixture has none anyway.
  const result = await scrapeUrl(url, tier, "markdown", {
    skipThrottle: true,
    checkRobots: false,
  });
  record.wall_ms = Date.now() - t0;
  record.ok = true;
  record.selected_tier = result.tier || tier;
  const content = result.content || "";
  record.body_len = Buffer.byteLength(content, "utf8");
  record.text_len = content.length;
  record.markdown_len = content.length;
} catch (exc) {
  record.error = exc?.message ?? String(exc);
  record.wall_ms = Date.now() - t0;
}

// Warm-pool Chromium must be killed or the process won't exit cleanly.
try {
  await closeWarmPool();
} catch {
  /* best-effort */
}

process.stdout.write(JSON.stringify(record) + "\n");
// Explicit exit: browser-tier Chromium child processes can keep the event loop
// alive after closeWarmPool() when the scrape threw (forceKillChromium kills the
// browser, but the Playwright driver's transport handles may linger).
process.exit(0);
