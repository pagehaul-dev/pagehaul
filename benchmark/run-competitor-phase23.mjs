#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Competitor C Phase 2+3 runner — crawl (manual BFS) + formats.
 *
 * Usage: node benchmark/run-competitor-phase23.mjs
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import harness from "./harness.mjs";
const { measureRun, benchRun, writeResult, RESULTS_DIR } = harness;

const __dirname = dirname(fileURLToPath(import.meta.url));
const VENV_PYTHON = resolve(__dirname, ".venv/bin/python3");

// ─── Phase 2: Crawl (manual BFS via Competitor C) ─────────────────────────────

async function runCrawl() {
  console.log("=== Competitor C Phase 2: Crawl BFS ===\n");

  const crawlConfigs = [
    {
      test: "wikipedia-depth2",
      desc: "Wikipedia crawl depth=2",
      seed: "https://en.wikipedia.org/wiki/Web_scraping",
      depth: 2,
    },
    {
      test: "japan-depth2",
      desc: "Japanese prefectures depth=2 frontier stress",
      seed: "https://en.wikipedia.org/wiki/List_of_Japanese_prefectures",
      depth: 2,
    },
  ];

  for (const cfg of crawlConfigs) {
    console.log(`  RUN ${cfg.test} ...`);
    const code = `
import json, sys
from urllib.parse import urljoin, urlparse
from competitor import Fetcher

f = Fetcher(auto_match=False)
visited = set()
frontier = ["${cfg.seed}"]
pages = []
max_pages = 50
max_depth = ${cfg.depth}

for depth in range(max_depth + 1):
    if not frontier or len(pages) >= max_pages:
        break
    next_frontier = []
    for url in frontier:
        if url in visited or len(pages) >= max_pages:
            continue
        visited.add(url)
        try:
            r = f.get(url)
            html = str(r.html_content) if hasattr(r, "html_content") else ""
            pages.append({"url": url, "depth": depth, "html_len": len(html), "status": r.status})
            # Extract links
            links = r.css("a[href]")
            for link in (links or []):
                href = link.attrib.get("href", "")
                if href.startswith("/"):
                    href = urljoin("${cfg.seed}", href)
                if href.startswith("http") and "wikipedia.org" in href and href not in visited:
                    next_frontier.append(href)
        except Exception as e:
            pages.append({"url": url, "depth": depth, "error": str(e)})
    frontier = next_frontier[:max_pages - len(pages)]

print(json.dumps({
    "pages_crawled": len(pages),
    "max_depth_reached": max((p["depth"] for p in pages), default=0),
    "total_html_bytes": sum(p.get("html_len", 0) for p in pages),
    "errors": sum(1 for p in pages if "error" in p),
    "sample_urls": [p["url"] for p in pages[:5]],
}))
`;
    const result = await measureRun(VENV_PYTHON, ["-c", code], {
      timeout: 180_000,
    });
    result.tool = "competitor";
    result.phase = 2;
    result.test = cfg.test;
    result.description = cfg.desc;
    writeResult("competitor", 2, cfg.test, "crawl", result);
    console.log(
      `  DONE ${cfg.test}: ${result.timing.wall_ms}ms, ok=${result.success}, chars=${result.output.chars}`,
    );
  }
}

// ─── Phase 3: Formats ───────────────────────────────────────────────────────

async function runFormats() {
  console.log("\n=== Competitor C Phase 3: Formats ===\n");

  const MOCK_URL = (() => {
    try {
      return readFileSync("/tmp/mock-url.txt", "utf8").trim();
    } catch {
      return null;
    }
  })();

  const urls = [
    { idx: 1, url: "https://httpbin.org/html" },
    { idx: 2, url: "https://en.wikipedia.org/wiki/Web_scraping" },
    { idx: 3, url: "https://news.ycombinator.com" },
    { idx: 4, url: MOCK_URL ? `${MOCK_URL}/spa` : null },
  ].filter((u) => u.url);

  const formats = [
    {
      name: "text",
      code: `r = f.get("{url}"); print(str(r.get_all_text())[:50000] if hasattr(r, 'get_all_text') else "")`,
    },
    {
      name: "html",
      code: `r = f.get("{url}"); print(str(r.html_content)[:50000] if hasattr(r, 'html_content') else "")`,
    },
    {
      name: "body",
      code: `r = f.get("{url}"); import sys; sys.stdout.buffer.write(r.body[:50000] if hasattr(r, 'body') and r.body else b"")`,
    },
    {
      name: "dict",
      code: `r = f.get("{url}"); print(json.dumps({"status": r.status, "url": str(r.url), "encoding": str(r.encoding) if hasattr(r, 'encoding') else "", "html_len": len(str(r.html_content)) if hasattr(r, 'html_content') else 0}))`,
    },
  ];

  for (const u of urls) {
    for (const fmt of formats) {
      const code = fmt.code.replace("{url}", u.url);
      const fullCode = `import json\nfrom competitor import Fetcher\nf = Fetcher(auto_match=False)\n${code}`;
      console.log(`  URL${u.idx} format=${fmt.name} ...`);
      const result = await benchRun(VENV_PYTHON, ["-c", fullCode], {
        iterations: 5,
        discardWarmup: 1,
        timeout: 60_000,
      });
      result.tool = "competitor";
      result.phase = 3;
      result.url_index = u.idx;
      result.url = u.url;
      result.format = fmt.name;
      writeResult("competitor", 3, u.idx, fmt.name, result);
      console.log(
        `  DONE ${fmt.name}: ${result.timing.median_ms}ms, chars=${result.output.chars}`,
      );
    }
  }
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log("Competitor C Phase 2+3 — crawl + formats\n");

  await runCrawl();
  await runFormats();

  // Count results
  const { readdirSync } = await import("node:fs");
  const files = readdirSync(RESULTS_DIR).filter(
    (f) =>
      f.startsWith("competitor-phase2") || f.startsWith("competitor-phase3"),
  );
  console.log(`\nTotal: ${files.length} Phase 2+3 result files`);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
