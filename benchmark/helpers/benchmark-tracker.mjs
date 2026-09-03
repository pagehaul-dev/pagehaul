// SPDX-License-Identifier: MIT
/**
 * BenchmarkTracker — accumulates per-tier measurements and supports baseline comparison.
 *
 * Used by benchmark/bench.mjs. Pure data class — no network calls except saveBaseline/compareBaseline (fs only).
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_PATH = join(__dirname, "..", ".baselines.json");

const REGRESSION_THRESHOLD = 0.2; // 20% — regressions beyond this flag a failure

class BenchmarkTracker {
  /** @type {Record<string, { timeMs: number[], memoryDeltaMB: number[], qualityScore: (number|null)[] }>} */
  #data = {};

  /**
   * Record one measurement for a tier.
   * @param {string} tierName
   * @param {{ timeMs: number, memoryDeltaMB: number, qualityScore: number|null }} sample
   */
  record(tierName, { timeMs, memoryDeltaMB, qualityScore }) {
    if (!this.#data[tierName]) {
      this.#data[tierName] = {
        timeMs: [],
        memoryDeltaMB: [],
        qualityScore: [],
      };
    }
    const d = this.#data[tierName];
    d.timeMs.push(timeMs);
    d.memoryDeltaMB.push(memoryDeltaMB);
    d.qualityScore.push(qualityScore);
  }

  /**
   * Return aggregated stats for a tier.
   * @param {string} tierName
   * @returns {{ time: { avg: number, min: number, max: number, p95: number }, memory: { avg: number }, quality: { avg: number|null }, iterations: number } | null}
   */
  stats(tierName) {
    const d = this.#data[tierName];
    if (!d || d.timeMs.length === 0) return null;

    const sorted = [...d.timeMs].sort((a, b) => a - b);
    const p95Idx = Math.ceil(sorted.length * 0.95) - 1;
    const avg = (arr) =>
      Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 100) / 100;

    return {
      time: {
        avg: avg(d.timeMs),
        min: sorted[0],
        max: sorted[sorted.length - 1],
        p95: sorted[p95Idx],
      },
      memory: {
        avg: avg(d.memoryDeltaMB),
      },
      quality: {
        avg: d.qualityScore.some((s) => s !== null)
          ? avg(d.qualityScore.filter((s) => s !== null))
          : null,
      },
      iterations: d.timeMs.length,
    };
  }

  /**
   * Compare current results against saved baseline.
   * @returns {{ hasBaseline: boolean, regressions: Array<{ tier: string, metric: string, current: number, baseline: number, regressionPct: number }> }}
   */
  compareBaseline() {
    try {
      const raw = readFileSync(BASELINE_PATH, "utf8");
      const baseline = JSON.parse(raw);
      const regressions = [];

      for (const tierName of Object.keys(this.#data)) {
        const current = this.stats(tierName);
        const base = baseline[tierName];
        if (!current || !base) continue;

        // Check time regression
        if (
          base.time?.avg &&
          current.time.avg > base.time.avg * (1 + REGRESSION_THRESHOLD)
        ) {
          const pct = Math.round(
            ((current.time.avg - base.time.avg) / base.time.avg) * 100,
          );
          regressions.push({
            tier: tierName,
            metric: "time",
            current: current.time.avg,
            baseline: base.time.avg,
            regressionPct: pct,
          });
        }

        // Check memory regression
        if (
          base.memory?.avg != null &&
          current.memory.avg > base.memory.avg * (1 + REGRESSION_THRESHOLD)
        ) {
          const pct = Math.round(
            ((current.memory.avg - base.memory.avg) / base.memory.avg) * 100,
          );
          regressions.push({
            tier: tierName,
            metric: "memory",
            current: current.memory.avg,
            baseline: base.memory.avg,
            regressionPct: pct,
          });
        }
      }

      return { hasBaseline: true, regressions };
    } catch {
      return { hasBaseline: false, regressions: [] };
    }
  }

  /**
   * Save current results as the new baseline.
   */
  saveBaseline() {
    const baseline = {};
    for (const tierName of Object.keys(this.#data)) {
      baseline[tierName] = this.stats(tierName);
    }
    mkdirSync(dirname(BASELINE_PATH), { recursive: true });
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify(baseline, null, 2) + "\n",
      "utf8",
    );
  }
}

/**
 * Fuzzy text similarity — Jaccard on whitespace-split tokens, 0-1 scale.
 * Used by bench.mjs to compare scraped output against golden files.
 *
 * @param {string} actual
 * @param {string} expected
 * @returns {number} similarity score 0-1
 */
function fuzzySimilarity(actual, expected) {
  const tokenize = (s) => new Set(s.toLowerCase().split(/\s+/).filter(Boolean));
  const a = tokenize(actual);
  const b = tokenize(expected);
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

export { BenchmarkTracker, fuzzySimilarity };
