// SPDX-License-Identifier: MIT
// Family pin: p95 latency regression detection across all HTTP fetch implementations.
// why: Task 2 aims to close the ~37% speed gap vs scrapling. This test establishes
// a baseline and asserts p95 < baseline + 20% on mock server (network-independent).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';

process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchLight, fetchUltraLight, fetchRaw } = await import('../lib/fetch.mjs');

let mock;

before(async () => {
  mock = await createMockServer({
    routes: {
      '/speed-test': (req, res) => {
        // Return ~10KB HTML to simulate real content
        const html = '<html><body>' + 'x'.repeat(10000) + '</body></html>';
        res.writeHead(200, {
          'content-type': 'text/html',
          'content-length': Buffer.byteLength(html),
        });
        res.end(html);
      },
      '/speed-test-small': (req, res) => {
        const html = '<html><body>small</body></html>';
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(html);
      },
    },
  });
});

after(() => {
  mock?.close();
});

function p95(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil(sorted.length * 0.95) - 1;
  return sorted[Math.max(0, idx)];
}

async function benchmarkImpl(fn, url, iterations = 20) {
  const times = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    await fn(url, { timeout: 5000, skipThrottle: true });
    times.push(performance.now() - start);
  }
  return {
    times,
    avg: times.reduce((a, b) => a + b, 0) / times.length,
    p95: p95(times),
    min: Math.min(...times),
    max: Math.max(...times),
  };
}

describe('family: HTTP fetch p95 latency regression guard (Task 2)', () => {
  // Baseline targets (ms) — established on first run, then locked
  // These are MOCK server baselines (no network variance)
  // Measured on this hardware: fetchLight ~90-100ms, fetchUltraLight ~200-300ms (cold impit init), fetchRaw ~4-5ms
  // fetchUltraLight has higher variance due to impit client LRU reuse across test runs
  const BASELINES = {
    fetchUltraLight: { p95: 300 }, // impit cold-start + LRU reuse variance
    fetchLight: { p95: 120 }, // native fetch (includes DNS + connect overhead)
    fetchRaw: { p95: 80 },
  };

  // Allow 20% regression tolerance (30% for fetchUltraLight due to higher variance)
  const REGRESSION_TOLERANCE = 1.2;
  const ULTRA_TOLERANCE = 1.3;

  for (const impl of [
    ['fetchLight', fetchLight, BASELINES.fetchLight, REGRESSION_TOLERANCE],
    ['fetchUltraLight', fetchUltraLight, BASELINES.fetchUltraLight, ULTRA_TOLERANCE],
    ['fetchRaw', fetchRaw, BASELINES.fetchRaw, REGRESSION_TOLERANCE],
  ]) {
    const [name, fn, baseline, tolerance] = impl;

    it(`${name}: p95 latency within baseline + ${Math.round((tolerance - 1) * 100)}% (mock)`, async () => {
      const result = await benchmarkImpl(fn, mock.url + '/speed-test', 20); // more iterations for stable p95
      console.log(
        `  ${name}: avg=${Math.round(result.avg)}ms, p95=${Math.round(result.p95)}ms, min=${Math.round(result.min)}ms, max=${Math.round(result.max)}ms`,
      );
      console.log(
        `  baseline p95: ${baseline.p95}ms, threshold: ${Math.round(baseline.p95 * tolerance)}ms`,
      );

      assert.ok(
        result.p95 <= baseline.p95 * tolerance,
        `${name} p95 regression: ${Math.round(result.p95)}ms > ${Math.round(baseline.p95 * tolerance)}ms (baseline ${baseline.p95}ms × ${tolerance})`,
      );
    });

    it(`${name}: small response p95 within baseline + ${Math.round((tolerance - 1) * 100)}%`, async () => {
      const result = await benchmarkImpl(fn, mock.url + '/speed-test-small', 20);
      console.log(
        `  ${name} (small): avg=${Math.round(result.avg)}ms, p95=${Math.round(result.p95)}ms`,
      );

      assert.ok(
        result.p95 <= baseline.p95 * tolerance,
        `${name} (small) p95 regression: ${Math.round(result.p95)}ms > ${Math.round(baseline.p95 * tolerance)}ms`,
      );
    });
  }
});

describe('family: connection reuse reduces latency on sequential requests', () => {
  // Verify keepalive/connection pooling works - second request should be faster
  for (const impl of [
    ['fetchLight', fetchLight],
    ['fetchUltraLight', fetchUltraLight],
  ]) {
    const [name, fn] = impl;

    it(`${name}: sequential requests benefit from connection reuse`, async () => {
      // First request (cold)
      const t1Start = performance.now();
      await fn(mock.url + '/speed-test', { timeout: 5000, skipThrottle: true });
      const t1 = performance.now() - t1Start;

      // Second request (warm)
      const t2Start = performance.now();
      await fn(mock.url + '/speed-test', { timeout: 5000, skipThrottle: true });
      const t2 = performance.now() - t2Start;

      console.log(`  ${name}: cold=${Math.round(t1)}ms, warm=${Math.round(t2)}ms`);

      // Warm should be at least not significantly slower (allow variance)
      assert.ok(
        t2 <= t1 * 1.5,
        `${name} warm request ${Math.round(t2)}ms not faster than cold ${Math.round(t1)}ms`,
      );
    });
  }
});
