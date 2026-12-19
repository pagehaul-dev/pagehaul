// SPDX-License-Identifier: MIT
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
import { mockLib } from '../helpers/module-mock.mjs';

// Mock the SSRF layers to allow the local mock server; preserve all other real
// exports so downstream modules (fetch.mjs) still resolve correctly.
//
// why FOUR layers and not one: SSRF is defense-in-depth, and each layer is a
// separate chokepoint that a loopback test has to satisfy. This file mocked
// validateUrl only; the rest stayed real, rejected the 127.0.0.1 server the
// suite starts itself, and made the `before` hook throw — which CANCELS every
// child, reporting `pass 0 / fail 0 / cancelled 2`, a TAP shape that reads as
// "no failures":
//   1. validateUrl         — pre-request
//   2. validateFinalUrl    — post-request on response.url, the DNS-rebinding
//                            check (fetch.mjs:472)
//   3. validateRedirectUrl — per-hop, inside followRedirects
//   4. resolveAndPin       — validates AND pins the IP for the undici dispatcher
//                            (fetch.mjs:696). Only reachable on the light tier;
//                            tier 0 uses impit, which has no pinning API, which
//                            is why only the light-tier cases failed at first.
// { ok: true, pin: null } is the shape resolveAndPin's own bypass path returns —
// no pin, so the dispatcher takes the shared-agent branch and the request still
// runs the real undici path minus the pinning. PAGEHAUL_SSRF_BYPASS is NOT set:
// the plan's scope boundary for this class forbids it, and mocking the function
// is what the other loopback suites do.
//
// The list is pinned by tests/performance/ssrf-mock-surface.test.mjs, which
// derives it from fetch.mjs's own import statement. Do not hand-edit it down.
const realSsrf = await import('../../lib/ssrf.mjs');
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    ...realSsrf,
    validateUrl: mock.fn(async () => true),
    validateFinalUrl: mock.fn(async () => true),
    validateRedirectUrl: mock.fn(async () => true),
    validateHeader: mock.fn(async () => true),
    resolveAndPin: mock.fn(async () => ({ ok: true, pin: null })),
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
