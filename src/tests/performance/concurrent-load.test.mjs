// SPDX-License-Identifier: MIT
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
import { mockLib } from '../helpers/module-mock.mjs';

// Mock validateUrl so local mock server URLs pass SSRF checks.
const realSsrf = await import('../../lib/ssrf.mjs');
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    ...realSsrf,
    validateUrl: mock.fn(async () => true),
  });
}

const CONCURRENT = 10;

describe('PT-019: Concurrent load', () => {
  let server;
  let scrapeUrl;

  before(async () => {
    if (!hasMockModule) return;
    server = await createMockServer();
    // Warm module graph + first scrape so import costs don't skew results.
    const mod = await import('../../lib/scrape.mjs');
    scrapeUrl = mod.scrapeUrl;
    await scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown');
  });

  after(() => {
    server?.close();
  });

  it(`${CONCURRENT} concurrent ultralight scrapes all succeed`, async () => {
    if (!hasMockModule) return;
    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENT }, (_, i) =>
        scrapeUrl(`${server.url}/html`, 'ultralight', 'markdown')
          .then((r) => ({ ok: true, i, tier: r.tier }))
          .catch((e) => ({ ok: false, i, error: e.message })),
      ),
    );

    // Unwrap allSettled results — our catch handlers make every entry fulfilled.
    const settled = results.map((r) => r.value ?? { ok: false, error: r.reason?.message });
    const failures = settled.filter((r) => !r.ok);
    assert.equal(
      failures.length,
      0,
      `All ${CONCURRENT} requests should succeed. Failures: ${JSON.stringify(failures)}`,
    );
  });

  it(`${CONCURRENT} concurrent light scrapes all succeed`, async () => {
    if (!hasMockModule) return;
    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENT }, (_, i) =>
        scrapeUrl(`${server.url}/html`, 'light', 'markdown')
          .then((r) => ({ ok: true, i, tier: r.tier }))
          .catch((e) => ({ ok: false, i, error: e.message })),
      ),
    );

    const settled = results.map((r) => r.value ?? { ok: false, error: r.reason?.message });
    const failures = settled.filter((r) => !r.ok);
    assert.equal(
      failures.length,
      0,
      `All ${CONCURRENT} requests should succeed. Failures: ${JSON.stringify(failures)}`,
    );
  });
});
