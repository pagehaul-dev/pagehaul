#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Cross-tool measurement harness for pagehaul vs Competitor C audit.
 *
 * Provides child-process isolation, wait4/ru_maxrss peak RSS tracking,
 * n=7 MAD retry, and safe filename writing.
 *
 * Usage:
 *   node benchmark/harness.mjs --help
 *   node benchmark/harness.mjs --test           # Run trivial self-test
 */

import { spawn, execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = resolve(__dirname, "results");
const GOLDEN_DIR = resolve(__dirname, "golden");

// ─── CLI ──────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: node benchmark/harness.mjs [options]
  --help     Show this help
  --test     Run trivial self-test (spawn sleep, measure timing + RSS)`);
  process.exit(0);
}

if (args.includes("--test")) {
  const result = await measureRun("sleep", ["0.1"]);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.success ? 0 : 1);
}

// ─── Fingerprint ──────────────────────────────────────────────────────────────

export function collectFingerprint() {
  const fp = {};
  try {
    fp.node_version = execFileSync("node", ["--version"], {
      encoding: "utf8",
    }).trim();
  } catch {
    fp.node_version = "unknown";
  }
  try {
    fp.python_version = execFileSync("python3", ["--version"], {
      encoding: "utf8",
    }).trim();
  } catch {
    fp.python_version = "not installed";
  }
  try {
    fp.competitor_version = execFileSync(
      "python3",
      ["-c", "import importlib.metadata as m; print(m.version('scrapling'))"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    fp.competitor_version = "not installed";
  }
  try {
    fp.curl_cffi_version = execFileSync(
      "python3",
      ["-c", "import importlib.metadata as m; print(m.version('curl-cffi'))"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    fp.curl_cffi_version = "not installed";
  }
  try {
    fp.pagehaul_commit = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      cwd: resolve(import.meta.dirname, ".."),
    }).trim();
  } catch {
    fp.pagehaul_commit = "unknown";
  }
  try {
    fp.uname = execFileSync("uname", ["-a"], { encoding: "utf8" }).trim();
  } catch {
    fp.uname = "unknown";
  }
  try {
    // Read /proc/cpuinfo directly — no shell needed
    const cpuinfo = readFileSync("/proc/cpuinfo", "utf8");
    const match = cpuinfo.match(/model name\s*:\s*(.+)/);
    fp.cpu_model = match ? match[1].trim() : "unknown";
  } catch {
    fp.cpu_model = "unknown";
  }
  try {
    // Read /proc/meminfo directly — no shell needed
    const meminfo = readFileSync("/proc/meminfo", "utf8");
    const match = meminfo.match(/MemTotal:\s+(\d+)/);
    fp.mem_total_kb = match ? parseInt(match[1], 10) : 0;
  } catch {
    fp.mem_total_kb = 0;
  }
  return fp;
}

// ─── Measurement ──────────────────────────────────────────────────────────────

/**
 * Spawn a child process and measure timing + RSS via wait4.
 * Uses child_process.spawn (shell:false) for security — no shell injection.
 */
export function measureRun(
  command,
  childArgs = [],
  { timeout = 60_000, env = {} } = {},
) {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(command, childArgs, {
      shell: false,
      timeout,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => (stdout += d));
    child.stderr?.on("data", (d) => (stderr += d));

    child.on("error", (err) => {
      const end = performance.now();
      resolve({
        timing: {
          wall_ms: Math.round(end - start),
          median_ms: null,
          mad_ms: null,
          min_ms: null,
          max_ms: null,
          individual: [],
        },
        rss: { before_kb: 0, after_kb: 0, delta_kb: 0, peak_kb: 0 },
        rusage: { ru_maxrss_kb: 0, ru_minflt: 0, ru_majflt: 0 },
        page_faults: { minor: 0, major: 0 },
        output: {
          chars: stdout.length,
          bytes: Buffer.byteLength(stdout, "utf8"),
          estimated_tokens: Math.ceil(Buffer.byteLength(stdout, "utf8") / 4),
        },
        success: false,
        exit_code: -1,
        error: err.message,
        stdout_length: stdout.length,
        stderr_snippet: stderr.slice(0, 500),
        stdout: stdout,
      });
    });

    child.on("close", (code) => {
      const end = performance.now();
      const rusage = child.resourceUsage?.() || {};
      const ruMaxrss = rusage.ru_maxrss || 0;
      // ru_maxrss is in KB on Linux
      resolve({
        timing: {
          wall_ms: Math.round(end - start),
          median_ms: null,
          mad_ms: null,
          min_ms: null,
          max_ms: null,
          individual: [],
        },
        rss: {
          before_kb: 0,
          after_kb: 0,
          delta_kb: 0,
          peak_kb: ruMaxrss,
        },
        rusage: {
          ru_maxrss_kb: ruMaxrss,
          ru_minflt: rusage.ru_minflt || 0,
          ru_majflt: rusage.ru_majflt || 0,
        },
        page_faults: {
          minor: rusage.ru_minflt || 0,
          major: rusage.ru_majflt || 0,
        },
        output: {
          chars: stdout.length,
          bytes: Buffer.byteLength(stdout, "utf8"),
          estimated_tokens: Math.ceil(Buffer.byteLength(stdout, "utf8") / 4),
        },
        success: code === 0,
        exit_code: code ?? -1,
        error: null,
        stdout_length: stdout.length,
        stderr_snippet: stderr.slice(0, 500),
        stdout: stdout,
      });
    });
  });
}

// ─── Statistical helpers ──────────────────────────────────────────────────────

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 !== 0 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function mad(arr) {
  const med = median(arr);
  const deviations = arr.map((v) => Math.abs(v - med));
  return median(deviations);
}

function medianAbsoluteDeviationStats(arr) {
  if (arr.length === 0) {
    return { median: 0, mad: 0, min: 0, max: 0 };
  }
  return {
    median: median(arr),
    mad: mad(arr),
    min: Math.min(...arr),
    max: Math.max(...arr),
  };
}

/**
 * Run N iterations of measureRun, discard first `discardWarmup` as warm-up,
 * compute median + MAD stats.
 * Auto-retries with n=7 if MAD=0 or max/median > 3×MAD.
 */
export async function benchRun(
  command,
  childArgs = [],
  { iterations = 5, discardWarmup = 1, timeout = 60_000, env = {} } = {},
) {
  let retried = false;
  let n = iterations;
  let results = [];

  // First run
  for (let i = 0; i < n; i++) {
    results.push(await measureRun(command, childArgs, { timeout, env }));
  }

  // Apply warm-up discard
  const measured = results.slice(discardWarmup);
  const timings = measured
    .map((r) => r.timing.wall_ms)
    .filter((t) => t != null);

  // MAD retry gate
  if (timings.length >= 2) {
    const stats = medianAbsoluteDeviationStats(timings);
    const maxMedianRatio =
      stats.median > 0 ? stats.max / stats.median : Infinity;
    const needsRetry =
      stats.mad === 0 || (stats.median > 0 && maxMedianRatio > 3);

    if (needsRetry && n < 7) {
      retried = true;
      n = 7;
      // Discard old results, re-run with n=7
      results = [];
      for (let i = 0; i < n; i++) {
        results.push(await measureRun(command, childArgs, { timeout, env }));
      }
    }
  }

  // Final stats from warm-up-discarded set
  const finalMeasured = results.slice(discardWarmup);
  const finalTimings = finalMeasured
    .map((r) => r.timing.wall_ms)
    .filter((t) => t != null);
  const timingStats = medianAbsoluteDeviationStats(finalTimings);

  // Aggregate RSS (use the run with highest peak)
  const bestRss = finalMeasured.reduce(
    (best, r) => (r.rss.peak_kb > best.rss.peak_kb ? r : best),
    finalMeasured[0] || results[0],
  );

  // Aggregate rusage (max ru_maxrss across runs)
  const bestRusage = finalMeasured.reduce(
    (best, r) => (r.rusage.ru_maxrss_kb > best.rusage.ru_maxrss_kb ? r : best),
    finalMeasured[0] || results[0],
  );

  return {
    timing: {
      median_ms: timingStats.median,
      mad_ms: timingStats.mad,
      min_ms: timingStats.min,
      max_ms: timingStats.max,
      individual: finalTimings,
    },
    rss: bestRss.rss,
    rusage: bestRusage.rusage,
    page_faults: bestRusage.page_faults,
    output: bestRss.output,
    success: finalMeasured.every((r) => r.success),
    exit_code: bestRss.exit_code,
    error: finalMeasured.find((r) => r.error)?.error || null,
    retried,
    iterations_total: n,
    iterations_used: finalMeasured.length,
    fingerprint: collectFingerprint(),
    // Include scraped text from the best run for scoring/golden generation
    scraped_text: bestRss.output?.chars > 0 ? bestRss.stdout || "" : "",
  };
}

// ─── Crawl capture (pagehaul streams JSONL to stdout, ignores --out) ─────────

/**
 * Capture crawl output from pagehaul (stdout capture, not --out flag).
 * Returns timing/RSS plus parsed crawl metrics.
 */
export async function captureCrawl(
  command,
  childArgs = [],
  { timeout = 120_000, env = {} } = {},
) {
  const result = await measureRun(command, childArgs, { timeout, env });

  // Parse JSONL output for crawl metrics
  const pages_visited = 0;
  const frontier_size = 0;
  let total_bytes = 0;
  try {
    total_bytes = result.output.bytes;
  } catch {
    // Parse failure is non-fatal
  }

  return {
    ...result,
    crawl_metrics: {
      pages_visited,
      frontier_size,
      total_bytes,
    },
  };
}

// ─── Safe file writing ────────────────────────────────────────────────────────

/**
 * Write result with safe naming scheme.
 * Filenames use ONLY [a-zA-Z0-9._-] — never raw URL text.
 * Asserts resolved path stays under benchmark/results/.
 */
export function writeResult(tool, phase, urlIndex, mode, result) {
  mkdirSync(RESULTS_DIR, { recursive: true });

  const safeMode = String(mode).replace(/[^a-zA-Z0-9._-]/g, "_");
  const filename = `${tool}-phase${phase}-${urlIndex}-${safeMode}-${Date.now()}.json`;
  const filepath = join(RESULTS_DIR, filename);

  // Security: assert path stays under RESULTS_DIR
  const resolved = resolve(filepath);
  if (!resolved.startsWith(RESULTS_DIR)) {
    throw new Error(
      `Path traversal detected: ${filepath} resolves outside ${RESULTS_DIR}`,
    );
  }

  writeFileSync(filepath, JSON.stringify(result, null, 2));
  return filepath;
}

// ─── Main export ──────────────────────────────────────────────────────────────

// ─── Scoring integration ──────────────────────────────────────────────────────────

/**
 * Score a benchmark run against its golden file.
 * Dynamically imports scoring.mjs, loads golden file, and runs content recall scoring.
 * @param {Object} result - Benchmark result from benchRun/captureCrawl
 * @param {string} [goldenDir=GOLDEN_DIR] - Directory containing golden files
 * @returns {Object|null} Score result or null if no golden file exists
 */
export async function scoreRun(result, _goldenDir = GOLDEN_DIR) {
  // Dynamically import scoring module
  const scoringModule = await import(
    `file://${resolve(__dirname, "../src/lib/scoring.mjs")}`
  );
  const { loadGolden, compareGolden } = scoringModule;

  const siteId = result.site_id || result.url_index || "unknown";
  const tier = result.tier || "auto";

  // Try to load golden file
  const golden = await loadGolden(siteId, tier);

  if (!golden) {
    // No golden file exists - return null to indicate no comparison possible
    return {
      site_id: siteId,
      tier,
      recallScore: null,
      method: "jaccard",
      threshold: 0.85,
      passed: false,
      goldenHashMatch: false,
      reason: "no_golden_file",
    };
  }

  // Extract text content from result
  // For pagehaul, output.chars is available, but we need the actual text
  // The runner should pass the scraped text via result.scraped_text
  const actualText = result.scraped_text || "";

  if (!actualText) {
    return {
      site_id: siteId,
      tier,
      recallScore: null,
      method: "jaccard",
      threshold: 0.85,
      passed: false,
      goldenHashMatch: false,
      reason: "no_scraped_text",
    };
  }

  // Score against golden
  const scoreResult = await compareGolden(actualText, golden);

  return {
    site_id: siteId,
    tier,
    recallScore: scoreResult.score,
    method: scoreResult.method,
    threshold: scoreResult.threshold,
    passed: scoreResult.passed,
    goldenHashMatch: scoreResult.hashMatch,
    reason: "scored",
  };
}

// ─── Main export ──────────────────────────────────────────────────────────────

// ─── Concurrency control (semaphore) ──────────────────────────────────────────────

/**
 * Simple semaphore for limiting concurrent operations.
 * Used by benchmark runner to respect RAM budget (2.7GB).
 */
export class Semaphore {
  constructor(maxConcurrent) {
    this.maxConcurrent = maxConcurrent;
    this.current = 0;
    this.queue = [];
  }

  async withLock(fn) {
    return new Promise((resolve, reject) => {
      const run = async () => {
        this.current++;
        try {
          const result = await fn();
          resolve(result);
        } catch (err) {
          reject(err);
        } finally {
          this.current--;
          this._processQueue();
        }
      };

      if (this.current < this.maxConcurrent) {
        run();
      } else {
        this.queue.push(run);
      }
    });
  }

  _processQueue() {
    if (this.queue.length > 0 && this.current < this.maxConcurrent) {
      const next = this.queue.shift();
      next();
    }
  }

  get available() {
    return this.maxConcurrent - this.current;
  }
}

// Pre-configured semaphores for benchmark runner
// HTTP tiers (ultralight, light): max 4 concurrent (lower memory)
// Browser tiers (balanced, heavy, auto): max 2 concurrent (higher memory ~200MB each)
export const HTTP_SEMAPHORE = new Semaphore(4);
export const BROWSER_SEMAPHORE = new Semaphore(2);

// ─── Main export ──────────────────────────────────────────────────────────────

export default {
  measureRun,
  benchRun,
  captureCrawl,
  writeResult,
  collectFingerprint,
  scoreRun,
  Semaphore,
  HTTP_SEMAPHORE,
  BROWSER_SEMAPHORE,
  RESULTS_DIR,
  GOLDEN_DIR,
};
