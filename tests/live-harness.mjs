#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Campaign v2 live-test harness — spawns pagehaul invocations, measures them,
// appends atomic JSONL results, assigns verdicts. Reused by phases 0-3.
//
// Usage: node tests/live-harness.mjs <phase> <batch-file.mjs|-> (batch file exports
// { tests: [{ name, cmd (array, may include $BIN placeholder), expect }]
//   expect: { substrings?: string[], json?: true, noScript?: true, citationFooter?: true,
//             headings?: true, exitOk?: true (default), exitFail?: true }
// })
// Env: PAGEHAUL_BIN (binary under test — installed global path for phases 1-3)
// Results: tests/live-results/<phase>-<batch>.jsonl (append; truncated final line tolerated by readers)

import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RESULTS_DIR = resolve(ROOT, "tests/live-results");
mkdirSync(RESULTS_DIR, { recursive: true });

export const BIN = process.env.PAGEHAUL_BIN || "node";
const HARD_TIMEOUT_HTTP = 90_000;
const HARD_TIMEOUT_BROWSER = 180_000;

// ---- verdict helpers -------------------------------------------------------

export function freeRamKb() {
  try {
    const meminfo = readFileSync("/proc/meminfo", "utf8");
    const avail = /^MemAvailable:\s+(\d+) kB/m.exec(meminfo)?.[1];
    return avail ? Number(avail) : null;
  } catch {
    return null;
  }
}

export function oomKills() {
  // spawn without shell — fixed argv, no interpolation (security hook rule).
  // dmesg may require root; absence of data is not zero kills.
  return new Promise((resolveP) => {
    const out = { stdout: "" };
    const c = spawn("dmesg", ["-T"], { stdio: ["ignore", "pipe", "ignore"] });
    c.stdout.on("data", (d) => {
      if (out.stdout.length < 2_000_000) out.stdout += d;
    });
    c.on("error", () => resolveP(null));
    c.on("close", () =>
      resolveP(
        (out.stdout.match(/oom-killer|Out of memory|Killed process/gi) || [])
          .length,
      ),
    );
  });
}

// ---- runner ----------------------------------------------------------------

/**
 * Run one invocation. Returns a result record (also appended to JSONL).
 * verdict: pass | fail-product | fail-site-block | fail-environment | flaky (assigned by caller via rerun)
 */
export async function runTest(t, phase, batch) {
  const bin = process.env.PAGEHAUL_BIN; // undefined → cmd must be a plain array
  // Substitute $BIN both as whole-argv elements AND inside bash -c strings.
  // Long bash scripts embed $BIN inline ($BIN-mcp, "$BIN serve") — plain
  // element replacement misses those and bash runs an empty command.
  const cmd = bin
    ? t.cmd.map((a) =>
        a === "$BIN"
          ? bin
          : typeof a === "string"
            ? a.replaceAll("$BIN", bin).replaceAll("$BIN-mcp", `${bin}-mcp`)
            : a,
      )
    : t.cmd;
  const isBrowser =
    t.tier === "balanced" || t.tier === "heavy" || t.browser === true;
  const hardMs =
    t.hardMs || (isBrowser ? HARD_TIMEOUT_BROWSER : HARD_TIMEOUT_HTTP);
  const t0 = Date.now();

  const rec = {
    ts: new Date().toISOString(),
    phase,
    batch,
    name: t.name,
    url: t.url || null,
    feature: t.feature || "scrape",
    tier: t.tier || "auto",
    cmd: cmd.join(" "),
  };

  if (isBrowser) {
    rec.freeRamKbBefore = freeRamKb();
    rec.oomKillsBefore = await oomKills();
  }

  let r;
  try {
    r = await spawnWithTimeout(cmd, hardMs, t);
  } catch (e) {
    rec.verdict = "fail-environment";
    rec.errCode = "HARNESS_SPAWN_ERROR";
    rec.error = String(e.message || e).slice(0, 300);
    appendJsonl(phase, batch, rec);
    return rec;
  }
  const ms = Date.now() - t0;

  rec.exit = r.exit;
  rec.ms = ms;
  rec.timedOut = r.timedOut;
  rec.chars = r.stdout.length;
  rec.freeRamKbAfter = isBrowser ? freeRamKb() : undefined;
  if (isBrowser) rec.oomKillsAfter = await oomKills();

  rec.verdict = judge(t, {
    stdout: r.stdout,
    stderr: r.stderr,
    exit: r.exit,
    timedOut: r.timedOut,
    ms,
  });
  if (rec.verdict !== "pass") {
    rec.errSnippet = (r.stderr || r.stdout).slice(-400);
  }
  if (isBrowser) rec.oomKillsAfter = oomKills();

  appendJsonl(phase, batch, rec);
  return rec;
}

function spawnWithTimeout(cmd, hardMs, t) {
  return new Promise((resolveP) => {
    const child = spawn(cmd[0], cmd.slice(1), {
      cwd: t.cwd || ROOT,
      env: { ...process.env, ...(t.env || {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        /* process already gone — timeout still recorded */
      }
    }, hardMs);
    child.stdout.on("data", (d) => {
      if (stdout.length < 20_000_000) stdout += d;
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 200_000) stderr += d;
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolveP({ stdout, stderr: stderr + String(e), exit: 127, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveP({ stdout, stderr, exit: code, timedOut });
    });
  });
}

/** Assign a verdict from a single run. Caller re-runs failures once for flaky detection. */
export function judge(t, { stdout, stderr, exit, timedOut }) {
  if (timedOut) return "fail-environment"; // hard wrapper fired — could be env hang; rerun decides
  if (t.expect?.exitFail) {
    if (exit !== 0) {
      // why (council v3): expected-code matching — any clean [CODE] must NOT
      // pass an exitFail test. The F2 regression class is "wrong code emitted";
      // a vacuous "clean error = pass" rule would rubber-stamp it.
      if (t.expect.codes) {
        const out = stderr + "\n" + stdout;
        const hit = t.expect.codes.some((c) => out.includes(`[${c}]`));
        return hit ? "pass" : "fail-product";
      }
      return classifyFailure(t, stderr, stdout, exit);
    }
    return "fail-product"; // expected a failure, got success (silent failure!)
  }
  if (exit !== 0) return classifyFailure(t, stderr, stdout, exit);
  const e = t.expect || {};
  for (const s of e.substrings || []) {
    if (!stdout.includes(s)) return "fail-product";
  }
  if (e.json && !isJsonLike(stdout)) return "fail-product";
  if (e.noScript && /<script[\s>]/i.test(stdout)) return "fail-product";
  if (e.citationFooter && !/## References/.test(stdout)) return "fail-product";
  if (e.headings && !/^#{1,6} /m.test(stdout)) return "fail-product";
  if (e.minChars && stdout.length < e.minChars) return "fail-product";
  // Fidelity floor — catches stub-pass (e.g. amazon 578 chars vs 34.5K baseline)
  if (e.fidelityFloor && stdout.length < 0.15 * e.fidelityFloor.baselineChars)
    return "pass-degraded";
  return "pass";
}

// Site-side blocks are availability findings, not product bugs.
// Product timeouts are fail-product; harness timeouts are fail-environment.
function classifyFailure(t, stderr, stdout, _exit) {
  const out = stderr + "\n" + stdout;
  const e = t.expect || {};
  void e; // fidelity floor deliberately NOT evaluated here — see judge()
  if (/\[WAF_BLOCKED\]/.test(out)) return "fail-site-block";
  if (
    /\[CAPTCHA|captcha challenge|geo\.captcha-delivery|challenge platform|Just a moment/i.test(
      out,
    )
  )
    return "fail-site-block";
  if (
    /\[DNS_LOOKUP_FAILED\]|\[NETWORK_ERROR\]|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/.test(
      out,
    )
  )
    return "fail-environment";
  if (/\[NOT_FOUND\]/.test(out)) return "pass"; // 404 correctly surfaced
  if (/\[ROBOTS_BLOCKED\]|\[CRAWL_ABORTED\]/.test(out)) return "pass"; // robots compliance correctly surfaced — CRAWL_ABORTED is the
  // real code cli-handlers.mjs:88 emits; ROBOTS_BLOCKED was a phantom contract
  if (/\[TIER_EXCEEDED\]|\[TIMEOUT_ERROR\]|\[WAF_BLOCKED\]/.test(out))
    return "fail-product";
  return "fail-product";
}

function isJsonLike(s) {
  const trimmed = s.trim();
  if (!trimmed) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    // allow leading stderr-free non-JSON noise? No — JSON format must be pure JSON.
    return false;
  }
}

// ---- JSONL ------------------------------------------------------------------

function appendJsonl(phase, batch, rec) {
  const file = resolve(RESULTS_DIR, `${phase}-${batch}.jsonl`);
  // atomic per line: single appendFileSync of one complete line
  appendFileSync(file, JSON.stringify(rec) + "\n", { encoding: "utf8" });
}

export function resultsFile(phase, batch) {
  return resolve(RESULTS_DIR, `${phase}-${batch}.jsonl`);
}

/** Read a JSONL tolerating a truncated final line (OOM/kill mid-write). */
export function readJsonl(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const lines = raw.split("\n").filter((l) => l.trim());
  const out = [];
  let truncated = 0;
  for (const line of lines) {
    try {
      out.push(JSON.parse(line));
    } catch {
      truncated++;
    }
  }
  if (truncated) out.push({ _truncatedLines: truncated });
  return out;
}

// ---- per-domain pacing --------------------------------------------------------

const lastHitByDomain = new Map();

export async function pace(url) {
  if (!url) return;
  let host;
  try {
    host = new URL(url).host;
  } catch {
    return;
  }
  const last = lastHitByDomain.get(host) || 0;
  const wait = 2000 + Math.random() * 3000 - (Date.now() - last);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastHitByDomain.set(host, Date.now());
}

// ---- runtime guards (council v4: RSS gate, kill-switch, domain circuits) ----

const KILLSWITCH_DOMAINS = 4;
const KILLSWITCH_WINDOW_MS = 30 * 60_000;
const DOMAIN_CIRCUIT_BLOCKS = 3;
const RSS_MIN_KB = 1_000_000; // 1GB MemAvailable before any browser row

export function newGuardState() {
  return {
    siteBlocks: [], // {host, ts}
    domainBlocks: new Map(), // host -> count
    deadDomains: new Set(),
    killed: false,
  };
}

export function noteSiteBlock(state, url, now = Date.now()) {
  let host;
  try {
    host = new URL(url).host;
  } catch {
    return { tripped: false, domainDead: false };
  }
  state.siteBlocks = state.siteBlocks.filter(
    (h) => now - h.ts < KILLSWITCH_WINDOW_MS,
  );
  state.siteBlocks.push({ host, ts: now });
  const count = (state.domainBlocks.get(host) || 0) + 1;
  state.domainBlocks.set(host, count);
  const domainDead = count >= DOMAIN_CIRCUIT_BLOCKS;
  if (domainDead) state.deadDomains.add(host);
  const distinct = new Set(state.siteBlocks.map((h) => h.host));
  if (distinct.size >= KILLSWITCH_DOMAINS) state.killed = true;
  return { tripped: state.killed, domainDead };
}

export async function waitForRam(minKb, maxWaitMs = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxWaitMs) {
    const avail = freeRamKb();
    if (avail !== null && avail >= minKb) return true;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  const avail = freeRamKb();
  return avail !== null && avail >= minKb;
}

export function recordSkip(t, phase, batch, reason) {
  appendJsonl(phase, batch, {
    ts: new Date().toISOString(),
    phase,
    batch,
    name: t.name,
    url: t.url || null,
    feature: t.feature || "scrape",
    tier: t.tier || "auto",
    cmd: "skipped",
    verdict: `skipped-${reason}`,
  });
}

// ---- CLI when run directly -----------------------------------------------------

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // Two forms:
  //   <phase> <batch-file.mjs>            → batch name from filename
  //   <phase> <batch-name> <batch-file.mjs>→ explicit batch name
  const [phase, a1, a2] = process.argv.slice(2);
  const batch = a2 ? a1 : a1 ? basenameNoExt(a1) : null;
  const batchFile = a2 || a1;
  if (phase === "selftest") {
    const s = newGuardState();
    const now = 1_000_000;
    // 3 blocks on one domain → domain dead, no kill-switch
    for (let i = 0; i < 3; i++) {
      const r = noteSiteBlock(s, "https://a.example.com/x", now);
      if (i === 2 && !r.domainDead)
        throw new Error("FAIL: 3rd block must kill domain");
    }
    if (s.deadDomains.size !== 1 || s.killed)
      throw new Error("FAIL: single domain must not trip kill-switch");
    // 4 distinct domains within window → kill-switch
    noteSiteBlock(s, "https://b.example.com/x", now);
    noteSiteBlock(s, "https://c.example.com/x", now);
    const r4 = noteSiteBlock(s, "https://d.example.com/x", now);
    if (!r4.tripped || !s.killed)
      throw new Error("FAIL: 4 distinct domains in window must trip");
    // window expiry: blocks older than 30 min don't count
    const s2 = newGuardState();
    noteSiteBlock(s2, "https://a.example.com/x", 0);
    noteSiteBlock(s2, "https://b.example.com/x", 0);
    noteSiteBlock(s2, "https://c.example.com/x", 0);
    const rOld = noteSiteBlock(s2, "https://d.example.com/x", 31 * 60_000);
    if (rOld.tripped) throw new Error("FAIL: expired blocks must not count");
    console.log("selftest OK");
    process.exit(0);
  }
  if (phase === "summary") {
    // Digest of every campaign-v4 JSONL for consolidation intake.
    // Tally semantics follow the rerun contract above: a rerun sequence
    // appends the original fail row, a "<name> [rerun]" row, and (when the
    // rerun passes) a `flaky` upgrade row carrying the ORIGINAL name — that
    // upgrade row is the final classification. Group by base name (strip the
    // " [rerun]" suffix) per file and keep the LAST occurrence; raw row
    // counts would double-count every rerun sequence.
    // File filter: batch names carry "-v4" (battery-c-v4, v4-parity, …) so
    // the file always CONTAINS "-v4" — but only some end in exactly
    // "-v4.jsonl". endsWith would miss phase1-battery-*-v4.jsonl and every
    // phase2/3/4 file.
    const files = readdirSync(RESULTS_DIR).filter(
      (f) => f.endsWith(".jsonl") && f.includes("-v4"),
    );
    const byName = new Map();
    for (const f of files) {
      for (const rec of readJsonl(resolve(RESULTS_DIR, f))) {
        if (!rec?.verdict || rec._truncatedLines) continue;
        const base = String(rec.name || "").replace(/ \[rerun\]$/, "");
        byName.set(`${f} :: ${base}`, rec);
      }
    }
    const counts = {};
    const fails = [];
    const skips = [];
    for (const [key, rec] of byName) {
      counts[rec.verdict] = (counts[rec.verdict] || 0) + 1;
      if (rec.verdict === "fail-product")
        fails.push(
          `${key} :: ${(rec.errSnippet || "").slice(0, 160).replace(/\n/g, " ")}`,
        );
      if (String(rec.verdict).startsWith("skipped-"))
        skips.push(`${rec.verdict} :: ${key}`);
    }
    console.log(`files: ${files.length}`);
    console.log(JSON.stringify(counts, null, 2));
    console.log(`\nFAIL-PRODUCT (${fails.length}):`);
    console.log(fails.join("\n"));
    console.log(`\nSKIPPED (${skips.length}):`);
    console.log(skips.join("\n"));
    process.exit(0);
  }
  if (!phase || !batchFile) {
    console.error(
      "usage: node tests/live-harness.mjs <phase> <batch-name> <batch.mjs>",
    );
    console.error("  batch module exports { tests: [...] }");
    process.exit(2);
  }
  const tests = (await import(pathToFileURL(resolve(batchFile)).href)).tests;
  let npass = 0;
  const counts = {};
  const guard = newGuardState();
  for (const t of tests) {
    if (guard.killed) {
      recordSkip(t, phase, batch, "killswitch");
      console.error(`  [skipped-killswitch] ${t.name}`);
      continue;
    }
    if (t.url) {
      try {
        if (guard.deadDomains.has(new URL(t.url).host)) {
          recordSkip(t, phase, batch, "circuit");
          console.error(`  [skipped-circuit] ${t.name}`);
          continue;
        }
      } catch {
        /* unparseable URL — runTest/classify will surface it */
      }
    }
    const isBrowserRow =
      t.tier === "balanced" || t.tier === "heavy" || t.browser === true;
    if (isBrowserRow && !(await waitForRam(RSS_MIN_KB))) {
      recordSkip(t, phase, batch, "lowram");
      console.error(
        `  [skipped-lowram] ${t.name} (MemAvailable < 1GB after 120s wait)`,
      );
      continue;
    }
    await pace(t.url);
    const rec = await runTest(t, phase, batch);
    if (rec.verdict === "fail-site-block" && t.url) {
      const g = noteSiteBlock(guard, t.url);
      if (g.tripped)
        console.error(
          `KILLSWITCH: ≥${KILLSWITCH_DOMAINS} distinct domains site-blocked within 30min — pausing batch`,
        );
    }
    // One rerun for product/env failures — NEVER for site-blocks (correct
    // behavior, not flake). Rerun skipped if the domain already carries ≥2
    // blocks (council: a rerun must not trip the breaker it is measured by).
    let rerunBlocks = 0;
    if (t.url) {
      try {
        rerunBlocks = guard.domainBlocks.get(new URL(t.url).host) || 0;
      } catch {
        /* ignore */
      }
    }
    if (
      (rec.verdict === "fail-product" || rec.verdict === "fail-environment") &&
      rerunBlocks < 2
    ) {
      await pace(t.url);
      const rec2 = await runTest(
        { ...t, name: `${t.name} [rerun]` },
        phase,
        batch,
      );
      // Row shape on rerun-pass: original fail row + `[rerun]` pass row (both
      // appended by runTest) + this flaky-upgrade row (rerunResolved: true) —
      // summary readers count the upgrade row for final classifications.
      if (rec2.verdict === "pass") {
        rec.verdict = "flaky";
        appendJsonl(phase, batch, {
          ...rec,
          verdict: "flaky",
          rerunResolved: true, // flaky upgrade row: original fail row + [rerun] pass row above are the evidence
        });
      }
    }
    counts[rec.verdict] = (counts[rec.verdict] || 0) + 1;
    if (rec.verdict === "pass") npass++;
    console.error(
      `  [${rec.verdict}] ${t.name} (${rec.ms}ms, exit ${rec.exit})`,
    );
  }
  console.error(
    `\n${phase}/${batch}: ${npass}/${tests.length} pass; verdicts: ${JSON.stringify(counts)}`,
  );
}

function basenameNoExt(p) {
  const base = p.split("/").pop();
  return base.replace(/\.\w+$/, "");
}
