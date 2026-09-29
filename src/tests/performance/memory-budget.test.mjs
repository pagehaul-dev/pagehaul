// SPDX-License-Identifier: MIT
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
import { mockLib } from '../helpers/module-mock.mjs';

// Mock only validateUrl to allow local mock server; preserve all other real exports
// so downstream modules (fetch.mjs) still resolve correctly.
const realSsrf = await import('../../lib/ssrf.mjs');
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    ...realSsrf,
    validateUrl: mock.fn(async () => true),
  });
}

describe('PT-001: Memory budget per tier', () => {
  let server;
  let scrapeUrl;

  before(async () => {
    if (!hasMockModule) return;
    server = await createMockServer();
    // Warm up: load module graph + first scrape so import costs are excluded from deltas
    const mod = await import('../../lib/scrape.mjs');
    scrapeUrl = mod.scrapeUrl;
    await scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown');
  });

  after(() => {
    server?.close();
  });

  const baselineRss = () => {
    global.gc?.();
    return process.memoryUsage().rss;
  };

  it('ultralight tier RSS delta < 5MB', async () => {
    if (!hasMockModule) return;
    const before = baselineRss();
    await scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown');
    const after = baselineRss();
    const deltaMb = (after - before) / (1024 * 1024);
    assert.ok(deltaMb < 5, `RSS delta ${deltaMb.toFixed(1)}MB exceeded 5MB limit`);
  });

  it('light tier RSS delta < 6MB', async () => {
    if (!hasMockModule) return;
    const before = baselineRss();
    await scrapeUrl(`${server.url}/html`, 'light', 'markdown');
    const after = baselineRss();
    const deltaMb = (after - before) / (1024 * 1024);
    assert.ok(deltaMb < 6, `RSS delta ${deltaMb.toFixed(1)}MB exceeded 6MB limit`);
  });
});
