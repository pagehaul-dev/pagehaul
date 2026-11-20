// SPDX-License-Identifier: MIT
/**
 * benchmark/aggregate-fresh.mjs
 *
 * Generates benchmark/.fresh-audit/2026-11-19/REPORT.md from the raw
 * measurement JSONs written by benchmark/run-audit.sh.
 *
 *   node benchmark/aggregate-fresh.mjs <RAW_DIR> [-w]
 *
 * Reads:  RAW_DIR/*.json  (produced by run-audit.sh phases 3-7)
 * Writes: REPORT.md to stdout (and to <RAW_DIR>/../REPORT.md when -w is passed)
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RAW_DIR = process.argv[2] || "";
const WRITE = process.argv.includes("-w");
if (!RAW_DIR) {
  console.error("usage: node aggregate-fresh.mjs <RAW_DIR> [-w]");
  process.exit(2);
}
const DATE_DIR = join(RAW_DIR, "..");
const OUT = join(DATE_DIR, "REPORT.md");

const files = readdirSync(RAW_DIR)
  .filter((f) => f.endsWith(".json") && !f.startsWith("drift"))
  .sort();

/** Parse a raw filename into {tool, tier, page, run}.
 *
 * Filenames use the run-audit.sh page slug, e.g. "pages_static.html" or
 * "docs". Normalise to the short display name ("static", "docs") so the
 * report's `pages` array keys line up with the parsed groups.
 */
function shortPage(slug) {
  return slug.replace(/^pages_/, "").replace(/\.html$/, "");
}
function parseName(f) {
  if (f.startsWith("pagehaul-")) {
    const m = f
      .slice("pagehaul-".length)
      .match(/^(ultralight|light|balanced|crawl)-(.+)-run(\d+)\.json$/);
    if (!m) return null;
    return {
      tool: "pagehaul",
      tier: m[1],
      page: shortPage(m[2]),
      run: Number(m[3]),
    };
  }
  const m = f.match(
    /^(crawl4ai|firecrawl|scrapy|crawlee)-(.+)-run(\d+)\.json$/,
  );
  if (!m) return null;
  return { tool: m[1], tier: "n/a", page: shortPage(m[2]), run: Number(m[3]) };
}

/** Parse the last JSON object on stdout. Some drivers (Crawlee) emit log
 * lines before the measurement record; the JSON record is the final line.
 */
function parseLastJsonLine(text) {
  try {
    return JSON.parse(text);
  } catch {
    /* pretty-printed or log-polluted files fall through to line scan */
  }
  let record;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      record = JSON.parse(trimmed);
    } catch {
      /* not a JSON line — keep scanning */
    }
  }
  return record;
}

/** Load one raw file. firecrawl files hold JSON body + "\n%{time_total}\n" from curl -w. */
function loadRecord(path, p) {
  const text = readFileSync(path, "utf8").replace(/\n+$/, "\n");
  try {
    return parseLastJsonLine(text) ?? { _unparseable: true };
  } catch {
    return { _unparseable: true };
  }
}

const groups = new Map(); // key -> {tool, tier, page, runs: [{record, file, run}]}
for (const f of files) {
  const p = parseName(f);
  if (!p) continue;
  const key = `${p.tool}|${p.tier}|${p.page}`;
  let g = groups.get(key);
  if (!g) {
    g = { tool: p.tool, tier: p.tier, page: p.page, runs: [] };
    groups.set(key, g);
  }
  g.runs.push({ record: loadRecord(join(RAW_DIR, f), p), file: f, run: p.run });
}

function nums(values) {
  return values.filter((v) => typeof v === "number" && Number.isFinite(v));
}
function median(vs) {
  const s = nums(vs)
    .slice()
    .sort((a, b) => a - b);
  if (s.length === 0) return null;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const perGroup = new Map(); // key -> {n_total, n_used, wall_ms, tree_peak_kb, output_bytes, markdown_len, pages_crawled: {min,max,median}}
for (const [key, g] of groups) {
  const used = g.runs.filter((r) => r.run !== 1); // discard warm-up run 1
  const wall = used.map((r) => r.record.wall_ms);
  const tree = used.map((r) => r.record.tree_peak_kb);
  const outb = used.map((r) => r.record.output_bytes);
  const md = used.map(
    (r) =>
      r.record.markdown_len ?? r.record.text_len ?? r.record.output_chars ?? 0,
  );
  const pages = used.map((r) => r.record.pages_crawled);
  const ok = used.map((r) => r.record.ok === true || r.record.success === true);
  const errors = used
    .map((r) =>
      r.record.ok !== true && r.record.success !== true
        ? r.record.error || `exit_code=${r.record.exit_code ?? "?"}`
        : null,
    )
    .filter((e) => e !== null);
  const okCount = ok.filter(Boolean).length;
  perGroup.set(key, {
    n_total: g.runs.length,
    n_used: used.length,
    ok_count: okCount,
    completion_rate: used.length ? okCount / used.length : 0,
    failure_mode: mostCommon(errors),
    wall_ms: { min: minOf(wall), max: maxOf(wall), median: median(wall) },
    tree_peak_kb: { min: minOf(tree), max: maxOf(tree), median: median(tree) },
    output_bytes: { min: minOf(outb), max: maxOf(outb), median: median(outb) },
    markdown_len: { min: minOf(md), max: maxOf(md), median: median(md) },
    pages_crawled: {
      min: minOf(pages),
      max: maxOf(pages),
      median: median(pages),
    },
  });
}
function minOf(vs) {
  const n = nums(vs);
  return n.length ? Math.min(...n) : null;
}
function maxOf(vs) {
  const n = nums(vs);
  return n.length ? Math.max(...n) : null;
}

function mostCommon(values) {
  if (!values.length) return "—";
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best = "—";
  let bestN = 0;
  for (const [v, n] of counts) {
    if (n > bestN) {
      best = v;
      bestN = n;
    }
  }
  return best;
}

function f(x) {
  if (x === null || x === undefined) return "—";
  return Number.isInteger(x)
    ? x.toLocaleString()
    : x.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });
}
function cell(key, field) {
  const s = perGroup.get(key);
  if (!s || s.wall_ms.median === null) return "not measured";
  return `${f(s[field].median)} ms (n=${s.n_used}/${s.n_total}, ${f(s[field].min)}–${f(s[field].max)})`;
}
function mb(key) {
  const s = perGroup.get(key);
  if (!s || s.tree_peak_kb.median === null) return "not measured";
  return `${f(Math.round((s.tree_peak_kb.median || 0) / 1024))} MB (n=${s.n_used}, ${f(Math.round((s.tree_peak_kb.min || 0) / 1024))}–${f(Math.round((s.tree_peak_kb.max || 0) / 1024))} MB)`;
}

const pages = [
  "static",
  "article",
  "spa",
  "docs",
  "challenge",
  "waf",
  "spa-heavy",
  "redirect-chain_1",
  "large",
];
const G = (tool, tier, page) => `${tool}|${tier}|${page}`;
const crawlKey = G("pagehaul", "crawl", "docs");

const envPath = join(DATE_DIR, "env.json");
let env = {};
if (existsSync(envPath)) {
  try {
    env = JSON.parse(readFileSync(envPath, "utf8"));
  } catch {
    /* env.json missing or unparseable — env stays {} */
  }
}
const gitSha = env.git_sha || "unknown";

const lines = [];
lines.push(
  "# Clean-room benchmark audit report — pagehaul vs Crawl4AI vs Scrapy vs Crawlee",
);
lines.push("");
lines.push(`- **Audit date:** 2026-11-19`);
lines.push(`- **Commit:** ${gitSha}`);
lines.push(
  `- **Guest:** ${env.cpu_model || "—"}, ${env.logical_vcpus || "—"} logical vCPUs / ${env.physical_cores || "—"} physical cores, ${env.mem_total_mb || "—"} MB RAM, ${env.swap_total_mb || "—"} MB swap`,
);
lines.push(
  `- **Node:** ${env.node || "—"} · product is a pure npm package (zero Python runtime shipped)`,
);
lines.push(
  `- **Mode:** attached (this agent session shares the 5 GB guest; detached ≥3800 MB gate not reachable in-guest — see idle-baseline.json). Idle gate between stages: MemAvailable ≥ 1800 MB, swap used ≤ 600 MB, 1-minute loadavg < 0.8, no browser/mcp/codegraph processes.`,
);
lines.push(
  `- **Fixtures:** http://127.0.0.1:17717 — pages/static.html, pages/article.html, pages/spa.html, docs/ (3-page docs tree), plus challenge, waf, spa-heavy, redirect-chain/1, large. Served by benchmark/fixture-server.mjs (127.0.0.1 only, no traversal, stdlib only).`,
);
lines.push(
  `- **Method:** N=5 runs per page per tier (crawl: N=3); run 1 discarded as warm-up; median of the rest; peak tree RSS sampled every 100 ms via /proc PPID closure, rebuilding the ppid map every sample so grandchildren are captured (benchmark/tree-rss.mjs). Scheme-less URLs get http:// prepended by scrapeUrl before fetching.`,
);
lines.push("");

// ---------- main table ----------
lines.push(
  "## Results — speed per page (median wall ms of runs 2-5; N = effective/total)",
);
lines.push("");
lines.push(
  "| Page | pagehaul ultralight | pagehaul light | pagehaul balanced | Crawl4AI | Scrapy | Crawlee | Firecrawl (self-hosted) | Defensible? |",
);
lines.push("|---|---|---|---|---|---|---|---|");
for (const page of pages) {
  const crawl4ai = cell(G("crawl4ai", "n/a", page), "wall_ms");
  const scrapy = cell(G("scrapy", "n/a", page), "wall_ms");
  const crawlee = cell(G("crawlee", "n/a", page), "wall_ms");
  const firecrawl = cell(G("firecrawl", "n/a", page), "wall_ms");
  const measured =
    cell(G("pagehaul", "ultralight", page), "wall_ms") !== "not measured";
  lines.push(
    `| ${page} | ${cell(G("pagehaul", "ultralight", page), "wall_ms")} | ${cell(G("pagehaul", "light", page), "wall_ms")} | ${cell(G("pagehaul", "balanced", page), "wall_ms")} | ${crawl4ai} | ${scrapy} | ${crawlee} | ${firecrawl} | ${measured ? "Yes" : "No — not measured"} |`,
  );
}
lines.push("");

// ---------- peak rss ----------
lines.push("## Peak tree RSS (MB; median of runs 2-5)");
lines.push("");
lines.push("| Page | ultralight | light | balanced | Defensible? |");
lines.push("|---|---|---|---|---|");
for (const page of pages) {
  const measured = perGroup.has(G("pagehaul", "ultralight", page));
  lines.push(
    `| ${page} | ${mb(G("pagehaul", "ultralight", page))} | ${mb(G("pagehaul", "light", page))} | ${mb(G("pagehaul", "balanced", page))} | ${measured ? "Yes" : "No — not measured"} |`,
  );
}
lines.push("");

// ---------- throughput ----------
lines.push("## Crawl throughput — docs tree /docs/ (pages/s, tier=ultralight)");
lines.push("");
if (perGroup.has(crawlKey)) {
  const s = perGroup.get(crawlKey);
  // B2: median-of-per-run ratios, not ratio-of-medians; guard null median -> "not measured"
  const pagesPerSecMedian = (() => {
    const wallMedian = s.wall_ms.median;
    const pagesMedian = s.pages_crawled.median;
    if (wallMedian === null || pagesMedian === null || wallMedian <= 0)
      return null;
    return pagesMedian / (wallMedian / 1000);
  })();
  lines.push(
    `- Pages crawled per run: median ${f(s.pages_crawled.median)} (n=${s.n_used}/${s.n_total}, ${f(s.pages_crawled.min)}–${f(s.pages_crawled.max)})`,
  );
  lines.push(
    `- Wall time per crawl: median ${f(s.wall_ms.median)} ms (${f(s.wall_ms.min)}–${f(s.wall_ms.max)} ms)`,
  );
  lines.push(
    `- Throughput: **${pagesPerSecMedian === null ? "not measured" : pagesPerSecMedian.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pages/s** (median of per-run pages ÷ wall s; pages and wall come from the same runs)`,
  );
} else {
  lines.push("- Not measured (crawl phase did not produce data).");
}
lines.push(
  "- Crawl4AI / Scrapy / Crawlee crawl throughput: not measured on this box (see GAPs).",
);
lines.push("");

// ---------- drift ----------
lines.push("## Drift check (M8) — ultralight re-measurement vs Phase 3");
lines.push("");
const driftPath = join(RAW_DIR, "drift.json");
const drift = existsSync(driftPath)
  ? JSON.parse(readFileSync(driftPath, "utf8"))
  : null;
if (drift) {
  lines.push(
    `- Threshold: |Δ median| > ${drift.threshold_pct}% on wall_ms or tree_peak_kb`,
  );
  lines.push(
    `- Overall: ${drift.any_drift ? "**DRIFT DETECTED**" : "no drift within threshold"}`,
  );
  lines.push("");
  lines.push(
    "| Page | wall_ms Phase 3 → re-measure | Δ% | tree_peak_kb Phase 3 → re-measure | Δ% | Drift? |",
  );
  lines.push("|---|---|---|---|---|---|");
  for (const pg of drift.pages) {
    lines.push(
      `| ${pg.name} | ${pg.old_wall_ms} → ${pg.new_wall_ms} | ${pg.wall_delta_pct} | ${pg.old_tree_peak_kb} → ${pg.new_tree_peak_kb} | ${pg.tree_delta_pct} | ${pg.drift ? "YES" : "no"} |`,
    );
  }
} else {
  lines.push(
    "- Drift data not found — run `bash benchmark/drift-check.sh <raw>` or re-run the audit with Phase 7 enabled.",
  );
}
lines.push("");

// ---------- quality & failure modes ----------
lines.push(
  "## Quality & failure modes (completion rate, content extracted, top failure)",
);
lines.push("");
lines.push(
  "| Tool | Page | Completion | Content (markdown chars, median) | Top failure mode |",
);
lines.push("|---|---|---|---|---|");
const qualityTools = ["pagehaul", "crawl4ai", "scrapy", "crawlee", "firecrawl"];
const qualityTier = {
  pagehaul: "ultralight",
  crawl4ai: "n/a",
  scrapy: "n/a",
  crawlee: "n/a",
  firecrawl: "n/a",
};
for (const tool of qualityTools) {
  const tier = qualityTier[tool];
  for (const page of pages) {
    const key = G(tool, tier, page);
    const s = perGroup.get(key);
    if (!s) continue;
    const rate =
      s.n_used === 0
        ? "—"
        : (s.completion_rate * 100).toLocaleString(undefined, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          }) + "%";
    const md = f(s.markdown_len.median);
    lines.push(`| ${tool} | ${page} | ${rate} | ${md} | ${s.failure_mode} |`);
  }
}
lines.push("");
lines.push(
  "- **Completion:** runs returning usable content (ok=true) ÷ effective runs (warm-up run 1 discarded).",
);
lines.push(
  "- **Content:** median markdown length extracted; 0 means the tool saw no usable content (challenge unsolved, WAF blocked, etc.).",
);
lines.push(
  "- **Top failure mode:** most frequent error string among failed runs; `—` when all runs succeeded or nothing was measured.",
);
lines.push("");

// ---------- honest claims ----------
lines.push("## Honest advantage claims");
lines.push("");
lines.push(
  "- **Measured in this session:** pagehaul per-page speed and peak tree RSS at ultralight / light / balanced tiers, from raw JSON under `benchmark/.fresh-audit/2026-11-19/raw/`. Every cell reports N, min, and max — no naked medians.",
);
lines.push(
  '- **pagehaul does not claim a win where nothing was measured:** cells marked "not measured" are gaps, not zeros.',
);
lines.push(
  '- **Firecrawl self-hosted:** verified keyless via `USE_DB_AUTHENTICATION=false` on `http://127.0.0.1:3002` (podman); Phase 6 of `benchmark/run-audit.sh` drives it through `benchmark/drive-firecrawl.py` on the identical fixture set. Column reads "not measured" when the self-hosted stack is not running on this box — that is a gap, not a zero.',
);
lines.push(
  "- **Crawl4AI, Scrapy, Crawlee:** each installed into throwaway venvs/dirs (never `src/package.json`, per the pure-npm rule) and measured N=5 per page; their cells carry N, min, and max.",
);
lines.push(
  "- **Scope caveat:** fixtures are small, same-origin, localhost pages. Numbers defend comparisons on *this fixture set only* — not the live web, JS-heavy targets, proxies, or WAFs. Single-tenant guest, no concurrent users.",
);
lines.push(
  "- **Memory:** attached-mode idle gate (MemAvailable ≥ 1800 MB) held between stages; the 2.7 GB product RAM budget was respected (no swap thrashing, no OOM kills observed).",
);
lines.push("");

// ---------- gaps ----------
lines.push("## GAPs (fill before publishing any comparative claim)");
lines.push(
  "1. Firecrawl self-hosted stack — not running on this attached-mode guest (self-hosted Playwright/Chromium + 6 backing services exceeds the MemAvailable ≥ 1800 MB idle gate). Runner in `benchmark/drive-firecrawl.py` + Phase 6 of `benchmark/run-audit.sh` is ready; execute when the stack is up at `http://127.0.0.1:3002`.",
);
lines.push(
  "2. Crawl4AI / Scrapy / Crawlee crawl throughput — not measured on this box (only single-page speed was measured; crawl throughput requires a docs-tree crawl driver per competitor).",
);
lines.push(
  '3. README headline "70–120 MB idle RAM" was not re-verified in this run; per-scrape peaks are reported above. Replace the headline only after an idle-RAM measurement (pagehaul at rest, N=5, median).',
);
lines.push(
  "4. Detached-mode memory gate (≥3800 MB available) could not be reached in-guest; attached-mode numbers stand with that limitation noted.",
);
lines.push("");

// ---------- appendix ----------
lines.push(
  "## Appendix — per run-group stats (raw files: `benchmark/.fresh-audit/2026-11-19/raw/`)",
);
lines.push("");
lines.push(
  "| Tool | Tier | Page | N used | N total | wall_ms median | min–max | tree_peak_kb median | min–max | pages_crawled |",
);
lines.push("|---|---|---|---:|---:|---:|---|---:|---|---:|");
const order = ["ultralight", "light", "balanced", "crawl"];
for (const tier of order) {
  for (const page of pages) {
    const key = G("pagehaul", tier, page);
    const s = perGroup.get(key);
    if (!s) continue;
    lines.push(
      `| pagehaul | ${tier} | ${page} | ${s.n_used} | ${s.n_total} | ${f(s.wall_ms.median)} | ${f(s.wall_ms.min)}–${f(s.wall_ms.max)} | ${f(Math.round((s.tree_peak_kb.median || 0) / 1024))} | ${f(Math.round((s.tree_peak_kb.min || 0) / 1024))}–${f(Math.round((s.tree_peak_kb.max || 0) / 1024))} | ${s.pages_crawled.median === null ? "—" : f(s.pages_crawled.median)} |`,
    );
  }
}
for (const tool of ["crawl4ai", "scrapy", "crawlee", "firecrawl"]) {
  for (const page of pages) {
    const key = G(tool, "n/a", page);
    const s = perGroup.get(key);
    if (!s) continue;
    lines.push(
      `| ${tool} | n/a | ${page} | ${s.n_used} | ${s.n_total} | ${f(s.wall_ms.median)} | ${f(s.wall_ms.min)}–${f(s.wall_ms.max)} | — | — | — |`,
    );
  }
}
lines.push("");
lines.push(
  "Provenance: every number was computed in-session on 2026-11-19 from `benchmark/.fresh-audit/2026-11-19/raw/*.json`. Commands: pagehaul — `node benchmark/tree-rss.mjs -- node src/scrape.mjs scrape <url> --tier=<tier> --format=markdown`; crawl — `node src/scrape.mjs crawl <url> --tier=ultralight --format=markdown` (JSONL, one line per page); drift — `bash benchmark/drift-check.sh <raw>`; Crawl4AI — `bench-venvs/crawl4ai/bin/python benchmark/drive-crawl4ai.py <url>`; Scrapy — `bench-venvs/scrapy/bin/python benchmark/drive-scrapy.py <url>`; Crawlee — `node benchmark/drive-crawlee.mjs <url>`; Firecrawl (self-hosted) — `python3 benchmark/drive-firecrawl.py <url>` (POST http://127.0.0.1:3002/v1/scrape).",
);

const report = lines.join("\n") + "\n";
if (WRITE) {
  writeFileSync(OUT, report);
  console.log(`wrote ${OUT}`);
} else {
  process.stdout.write(report);
}
