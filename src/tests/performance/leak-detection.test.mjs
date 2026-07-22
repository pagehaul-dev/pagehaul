// SPDX-License-Identifier: MIT
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';

// Mock only validateUrl to allow local mock server; preserve all other real exports
// so downstream modules (fetch.mjs) still resolve correctly.
const realSsrf = await import('../../lib/ssrf.mjs');
mock.module('../../lib/ssrf.mjs', {
  exports: {
    ...realSsrf,
    validateUrl: mock.fn(async () => true),
  },
});

describe('PT-002: Sequential scrape leak detection', () => {
  let server;

  before(async () => {
    server = await createMockServer();
  });

  after(() => {
    server?.close();
  });

  it('RSS slope < 0.5MB/iteration over 30 sequential scrapes', async () => {
    const { scrapeUrl } = await import('../../lib/scrape.mjs');
    const samples = [];

    for (let i = 0; i < 30; i++) {
      global.gc?.();
      const before = process.memoryUsage().rss;
      await scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown');
      global.gc?.();
      const after = process.memoryUsage().rss;
      samples.push({ iteration: i, delta: after - before });
    }

    // Calculate linear regression slope (bytes per iteration)
    const n = samples.length;
    const sumX = samples.reduce((s, _, i) => s + i, 0);
    const sumY = samples.reduce((s, v) => s + v.delta, 0);
    const sumXY = samples.reduce((s, v, i) => s + i * v.delta, 0);
    const sumX2 = samples.reduce((s, _, i) => s + i * i, 0);
    const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
    const slopeMb = slope / (1024 * 1024);

    assert.ok(slopeMb < 0.5, `Memory leak detected: slope ${slopeMb.toFixed(3)}MB/iteration`);
  });
});
