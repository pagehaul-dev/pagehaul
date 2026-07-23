// SPDX-License-Identifier: MIT
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';

// Mock validateUrl so local mock server URLs pass SSRF checks.
const realSsrf = await import('../../lib/ssrf.mjs');
mock.module('../../lib/ssrf.mjs', {
  exports: {
    ...realSsrf,
    validateUrl: mock.fn(async () => true),
  },
});

describe('PT-013: Per-tier latency SLOs', () => {
  let server;
  let scrapeUrl;

  before(async () => {
    server = await createMockServer();
    // Warm module graph so import costs don't inflate first-call latency.
    const mod = await import('../../lib/scrape.mjs');
    scrapeUrl = mod.scrapeUrl;
    await scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown');
  });

  after(() => {
    server?.close();
  });

  it('ultralight tier responds within 500ms', async () => {
    const start = Date.now();
    const result = await scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown');
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 500, `ultralight took ${elapsed}ms, expected <500ms`);
    assert.ok(result.content, 'should return content');
  });

  it('light tier responds within 500ms', async () => {
    const start = Date.now();
    const result = await scrapeUrl(`${server.url}/html`, 'light', 'markdown');
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 500, `light took ${elapsed}ms, expected <500ms`);
    assert.ok(result.content, 'should return content');
  });

  it('ultralight p95 over 5 runs within 500ms', async () => {
    const times = [];
    for (let i = 0; i < 5; i++) {
      const start = Date.now();
      await scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown');
      times.push(Date.now() - start);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)];
    assert.ok(p95 < 500, `ultralight p95 was ${p95}ms, expected <500ms`);
  });
});
