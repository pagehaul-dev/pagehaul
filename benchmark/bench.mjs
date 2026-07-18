#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * pagehaul RAM Benchmark
 *
 * Measures per-tier memory usage (RSS) and timing.
 * Uses process.memoryUsage() for Node.js RSS measurement.
 * Browser tiers use CDP Performance.getMetrics for JSHeapUsedSize.
 *
 * Usage:
 *   node benchmark/bench.mjs                        # Live benchmark
 *   node benchmark/bench.mjs --url=<url>            # Custom URL
 *   node benchmark/bench.mjs --mock                 # Deterministic mock server
 *   node benchmark/bench.mjs --save-baseline        # Save results as baseline
 *   node benchmark/bench.mjs --check-baseline       # Fail if regression > 20%
 *   node benchmark/bench.mjs --iterations=<n>       # Custom iteration count
 */

import { performance } from 'perf_hooks';
import { fetchUltraLight, fetchLight } from '../src/lib/fetch.mjs';
import { scrapeBalanced, scrapeHeavy } from '../src/lib/browser.mjs';
import { assessContentQuality } from '../src/lib/quality.mjs';
import { formatOutput } from '../src/lib/format.mjs';
import { BenchmarkTracker } from '../src/tests/helpers/benchmark-tracker.mjs';

// ─── CLI Flags ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}`);
const flagVal = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

const USE_MOCK = flag('mock');
const SAVE_BASELINE = flag('save-baseline');
const CHECK_BASELINE = flag('check-baseline');
const ITERATIONS = parseInt(flagVal('iterations') || '3', 10);

const TIERS = [
  { name: 'ultralight', fn: fetchUltraLight, label: 'Tier 0: impit' },
  { name: 'light', fn: fetchLight, label: 'Tier 1: native fetch' },
  { name: 'balanced', fn: scrapeBalanced, label: 'Tier 2: Playwright' },
  { name: 'heavy', fn: scrapeHeavy, label: 'Tier 3: Playwright+stealth' },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getRSS() {
  return Math.round(process.memoryUsage().rss / 1024 / 1024);
}

function forceGC() {
  if (globalThis.gc) globalThis.gc();
}

async function benchTier(tier, url, tracker) {
  const rssBefore = getRSS();
  let lastHtml = '';
  let lastQuality = null;

  for (let i = 0; i < ITERATIONS; i++) {
    forceGC();
    const start = performance.now();
    try {
      lastHtml = await tier.fn(url, { timeout: 15000 });
      const timeMs = performance.now() - start;
      const rssAfter = getRSS();
      const qualityScore = assessContentQuality(lastHtml)?.contentScore ?? null;
      tracker.record(tier.name, { timeMs, memoryDeltaMB: rssAfter - rssBefore, qualityScore });
    } catch (err) {
      const timeMs = performance.now() - start;
      const rssAfter = getRSS();
      tracker.record(tier.name, { timeMs, memoryDeltaMB: rssAfter - rssBefore, qualityScore: null });
      lastHtml = `ERROR: ${err.message}`;
    }
  }

  forceGC();
  if (lastHtml && !lastHtml.startsWith('ERROR:')) {
    lastQuality = assessContentQuality(lastHtml);
  }

  const s = tracker.stats(tier.name);
  return {
    tier: tier.label,
    name: tier.name,
    rssBefore,
    rssAfter: rssBefore + (s?.memory.avg ?? 0),
    rssDelta: s?.memory.avg ?? 0,
    avgTime: s?.time.avg ?? 0,
    minTime: s?.time.min ?? 0,
    maxTime: s?.time.max ?? 0,
    p95Time: s?.time.p95 ?? 0,
    iterations: s?.iterations ?? ITERATIONS,
    contentScore: lastQuality?.contentScore ?? 'N/A',
    qualityPassed: lastQuality?.qualityPassed ?? 'N/A',
    htmlLength: lastHtml?.length ?? 0,
    error: lastHtml?.startsWith('ERROR:') ? lastHtml : null,
  };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  let testUrl = flagVal('url') || 'https://httpbin.org/html';
  let mockServer = null;

  if (USE_MOCK) {
    const { createMockServer } = await import('../src/tests/helpers/mock-server.mjs');
    mockServer = await createMockServer();
    testUrl = `${mockServer.url}/html`;
    process.stderr.write(`[mock] Server started at ${mockServer.url}\n`);
  }

  const tracker = new BenchmarkTracker({ iterations: ITERATIONS });

  console.log(`# pagehaul RAM Benchmark`);
  console.log(``);
  console.log(`- URL: ${USE_MOCK ? '(mock server)' : testUrl}`);
  console.log(`- Iterations: ${ITERATIONS}`);
  console.log(`- Node: ${process.version}`);
  console.log(`- Date: ${new Date().toISOString()}`);
  console.log(``);

  const results = [];

  for (const tier of TIERS) {
    process.stderr.write(`Benchmarking ${tier.name}...`);
    const result = await benchTier(tier, testUrl, tracker);
    results.push(result);
    process.stderr.write(` done (${result.avgTime}ms, ${result.rssDelta}MB delta)\n`);
  }

  // Output markdown table
  console.log(`## Results`);
  console.log(``);
  console.log(`| Tier | RSS Before | RSS After | RSS Delta | Avg Time | Min/Max | P95 | Content Score | Quality |`);
  console.log(`|------|-----------|-----------|-----------|----------|---------|-----|---------------|---------|`);

  for (const r of results) {
    const delta = r.rssDelta >= 0 ? `+${r.rssDelta}` : `${r.rssDelta}`;
    console.log(
      `| ${r.tier} | ${r.rssBefore}MB | ${Math.round(r.rssAfter)}MB | ${delta}MB | ${r.avgTime}ms | ${r.minTime}-${r.maxTime}ms | ${r.p95Time}ms | ${r.contentScore} | ${r.qualityPassed} |`,
    );
  }

  console.log(``);
  console.log(`## Details`);
  console.log(``);

  for (const r of results) {
    console.log(`### ${r.tier}`);
    console.log(``);
    if (r.error) {
      console.log(`- **Error:** ${r.error}`);
    } else {
      console.log(`- HTML length: ${r.htmlLength} chars`);
      console.log(`- Iterations: ${r.iterations}`);
    }
    console.log(``);
  }

  // Baseline comparison
  if (CHECK_BASELINE) {
    const { hasBaseline, regressions } = tracker.compareBaseline();
    if (!hasBaseline) {
      console.log(`\n⚠️  No baseline found — run with --save-baseline first\n`);
    } else if (regressions.length > 0) {
      console.log(`\n❌ REGRESSIONS DETECTED:\n`);
      for (const r of regressions) {
        console.log(`  ${r.tier} ${r.metric}: ${r.current} vs baseline ${r.baseline} (+${r.regressionPct}%)`);
      }
      process.exitCode = 1;
    } else {
      console.log(`\n✅ No regressions vs baseline\n`);
    }
  }

  // Save baseline
  if (SAVE_BASELINE) {
    tracker.saveBaseline();
    console.log(`\n💾 Baseline saved to benchmark/.baselines.json\n`);
  }

  // Cleanup
  if (mockServer) await mockServer.close();

  console.log(`---`);
  console.log(`*Generated by pagehaul benchmark/bench.mjs*`);
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
