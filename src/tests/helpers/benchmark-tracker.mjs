// SPDX-License-Identifier: MIT
// Performance tracking with baseline comparison — zero external dependencies.
// ponytail: tracks time, memory, quality; fails CI on regression.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_DIR = join(__dirname, '..', '..', '..', 'benchmark');
const BASELINE_FILE = join(BASELINE_DIR, '.baselines.json');

// Regression thresholds
const THRESHOLDS = {
  timeRegressionPct: 20, // fail if >20% slower than baseline
  memoryRegressionPct: 15, // fail if >15% more memory than baseline
  minIterations: 3, // minimum iterations for statistical validity
};

/**
 * Track benchmark metrics across runs with baseline comparison.
 */
export class BenchmarkTracker {
  constructor(opts = {}) {
    this.iterations = opts.iterations || 3;
    this.warmup = opts.warmup || 0;
    this.checkBaseline = opts.checkBaseline || false;
    this.results = new Map(); // tier → { times[], memoryDeltas[], qualityScores[] }
  }

  /** Record a single iteration result for a tier. */
  record(tier, { timeMs, memoryDeltaMB, qualityScore }) {
    if (!this.results.has(tier)) {
      this.results.set(tier, { times: [], memoryDeltas: [], qualityScores: [] });
    }
    const r = this.results.get(tier);
    r.times.push(timeMs);
    r.memoryDeltas.push(memoryDeltaMB);
    if (qualityScore !== undefined) r.qualityScores.push(qualityScore);
  }

  /** Compute statistics for a tier. */
  stats(tier) {
    const r = this.results.get(tier);
    if (!r || !r.times.length) return null;

    const sorted = [...r.times].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    const avg = sum / sorted.length;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || sorted[sorted.length - 1];

    const memSorted = [...r.memoryDeltas].sort((a, b) => a - b);
    const memAvg = memSorted.reduce((a, b) => a + b, 0) / memSorted.length;

    const qualityAvg =
      r.qualityScores.length > 0
        ? r.qualityScores.reduce((a, b) => a + b, 0) / r.qualityScores.length
        : null;

    return {
      time: {
        avg: Math.round(avg),
        min: sorted[0],
        max: sorted[sorted.length - 1],
        p95: Math.round(p95),
      },
      memory: {
        avg: Math.round(memAvg * 10) / 10,
        min: memSorted[0],
        max: memSorted[memSorted.length - 1],
      },
      quality: qualityAvg !== null ? Math.round(qualityAvg) : null,
      iterations: sorted.length,
    };
  }

  /** Compare current results against saved baseline. Returns regressions. */
  compareBaseline() {
    const baseline = this._loadBaseline();
    if (!baseline) return { hasBaseline: false, regressions: [] };

    const regressions = [];
    for (const [tier, current] of this.results) {
      const base = baseline[tier];
      if (!base) continue;

      const currentStats = this.stats(tier);
      if (!currentStats) continue;

      // Time regression check
      const timeRegression =
        ((currentStats.time.avg - base.time.avg) / base.time.avg) * 100;
      if (timeRegression > THRESHOLDS.timeRegressionPct) {
        regressions.push({
          tier,
          metric: 'time',
          baseline: base.time.avg,
          current: currentStats.time.avg,
          regressionPct: Math.round(timeRegression),
        });
      }

      // Memory regression check
      const memRegression =
        ((currentStats.memory.avg - base.memory.avg) / base.memory.avg) * 100;
      if (memRegression > THRESHOLDS.memoryRegressionPct) {
        regressions.push({
          tier,
          metric: 'memory',
          baseline: base.memory.avg,
          current: currentStats.memory.avg,
          regressionPct: Math.round(memRegression),
        });
      }
    }

    return { hasBaseline: true, regressions };
  }

  /** Save current results as new baseline. */
  saveBaseline() {
    const baseline = {};
    for (const [tier] of this.results) {
      baseline[tier] = this.stats(tier);
    }
    if (!existsSync(BASELINE_DIR)) mkdirSync(BASELINE_DIR, { recursive: true });
    writeFileSync(BASELINE_FILE, JSON.stringify(baseline, null, 2));
  }

  /** Format results as markdown table. */
  toMarkdownTable() {
    const rows = [];
    for (const [tier] of this.results) {
      const s = this.stats(tier);
      if (!s) continue;
      rows.push(
        `| ${tier} | ${s.time.avg}ms | ${s.time.min}-${s.time.max}ms | ${s.time.p95}ms | ${s.memory.avg}MB | ${s.quality ?? '-'} | ${s.iterations} |`
      );
    }
    return rows.join('\n');
  }

  _loadBaseline() {
    try {
      return JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
    } catch {
      return null;
    }
  }
}
