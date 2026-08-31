#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul Token Savings
 *
 * Measures how much LLM context pagehaul's output formats save versus the raw
 * HTML of a page. Token count is estimated with the standard approximation
 * tokens ≈ chars ÷ 4 (OpenAI/Anthropic use ~3-4 chars/token for English).
 *
 * Produces five representations of one page and compares them:
 *   - raw       the unmodified HTML fetched from the URL
 *   - markdown  pagehaul `--format=markdown` (Readability + Turndown)
 *   - citation  pagehaul `--format=citation` (markdown with deduplicated reference footer)
 *   - cleaned   cheerio cleanHtml (strip script/style/nav/ads)
 *   - json      pagehaul `--format=json` (title, content, textContent, links)
 *
 * Usage:
 *   node benchmark/token-savings.mjs --url=<url>
 *   node benchmark/token-savings.mjs --html=<path>   # read raw HTML from file
 *   node benchmark/token-savings.mjs --url=<url1> --url=<url2>   # multiple
 *
 * The --html path avoids network flakiness when re-auditing a fixed sample.
 */

import { readFileSync } from "node:fs";
import { fetchLight, fetchUltraLight } from "../src/lib/fetch.mjs";
import { formatOutput, cleanHtml } from "../src/lib/format.mjs";
import { redactUrl } from "../src/lib/ssrf.mjs";

// ─── CLI Flags ────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const urlArgs = args
  .filter((a) => a.startsWith("--url="))
  .map((a) => a.split("=")[1]);
const htmlArgs = args
  .filter((a) => a.startsWith("--html="))
  .map((a) => a.split("=")[1]);

if (urlArgs.length === 0 && htmlArgs.length === 0) {
  console.error(
    "Usage: node benchmark/token-savings.mjs --url=<url> | --html=<path> [repeatable]",
  );
  process.exit(1);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Fetch raw HTML — light (native fetch) first, fall back to ultralight (impit). */
async function fetchRaw(url) {
  try {
    return await fetchLight(url, { noRotateUA: true, timeout: 20000 });
  } catch (err) {
    // why: light crashes on HTTPS in some environments (undici assert) — ultralight is the fallback
    return fetchUltraLight(url, { noRotateUA: true, timeout: 20000 });
  }
}

const estimateTokens = (text) => Math.round(text.length / 4);

function fmtTokens(n) {
  return n.toLocaleString("en-US");
}

async function analyze(label, source, html, url) {
  const md = await formatOutput(html, url, "markdown");
  const citation = await formatOutput(html, url, "citation");
  const clean = cleanHtml(html);
  const json = await formatOutput(html, url, "json");

  const rows = [
    {
      format: "raw",
      chars: html.length,
      tokens: estimateTokens(html),
      pctOfRaw: 100,
    },
    {
      format: "markdown",
      chars: md.length,
      tokens: estimateTokens(md),
      pctOfRaw: Math.round((md.length / html.length) * 100),
    },
    {
      format: "citation",
      chars: citation.length,
      tokens: estimateTokens(citation),
      pctOfRaw: Math.round((citation.length / html.length) * 100),
    },
    {
      format: "cleaned HTML",
      chars: clean.length,
      tokens: estimateTokens(clean),
      pctOfRaw: Math.round((clean.length / html.length) * 100),
    },
    {
      format: "json",
      chars: json.length,
      tokens: estimateTokens(json),
      pctOfRaw: Math.round((json.length / html.length) * 100),
    },
  ];

  console.log(`## ${label}`);
  console.log(`- Source: ${source}`);
  if (url) console.log(`- URL: ${redactUrl(url)}`);
  console.log("");
  console.log(
    "| Format | Chars | Est. Tokens (÷4) | % of Raw | Savings vs Raw |",
  );
  console.log(
    "|--------|-------|------------------|----------|-----------------|",
  );
  for (const r of rows) {
    const savings = 100 - r.pctOfRaw;
    console.log(
      `| ${r.format} | ${fmtTokens(r.chars)} | ${fmtTokens(r.tokens)} | ${r.pctOfRaw}% | ${savings >= 0 ? `${savings}% saved` : `${-savings}% larger`} |`,
    );
  }
  // Citation is markdown-derivative — show savings over markdown specifically
  const citVsMd = Math.round((1 - citation.length / md.length) * 100);
  if (citVsMd > 0) {
    console.log(
      `- Citation vs Markdown: ${citVsMd}% smaller (link deduplication)`,
    );
  } else if (citVsMd < 0) {
    console.log(
      `- Citation vs Markdown: ${-citVsMd}% larger (low link density — references footer dominates)`,
    );
  } else {
    console.log(`- Citation vs Markdown: same size (no links in content)`);
  }
  console.log("");
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
  console.log("# pagehaul Token Savings");
  console.log(`- Node: ${process.version}`);
  console.log(`- Date: ${new Date().toISOString()}`);
  console.log(`- Token estimate: chars ÷ 4 (standard approximation)`);
  console.log("");

  const DEFAULT_URL = urlArgs[0] || "https://httpbin.org/html";

  // --html files (no network) — most reliable for repeatable audits
  for (const file of htmlArgs) {
    const html = readFileSync(file, "utf8");
    await analyze(
      `Local HTML sample — ${file.split("/").pop()}`,
      file,
      html,
      DEFAULT_URL,
    );
  }

  // --url fetches (live network)
  for (const url of urlArgs) {
    const html = await fetchRaw(url);
    await analyze(`Live fetch — ${redactUrl(url)}`, url, html, url);
  }

  console.log("---");
  console.log("*Generated by pagehaul benchmark/token-savings.mjs*");
}

// why: formatOutput(format='json') can leave the process alive after completion
// (readability worker / happy-dom handle). Same escape hatch as the test runner's
// --test-force-exit — a one-shot CLI benchmark must exit.
main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Token savings failed:", err.message);
    process.exit(1);
  });
