// SPDX-License-Identifier: MIT
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
import { mockLib } from '../helpers/module-mock.mjs';

// Mock the SSRF layers so local mock server URLs pass SSRF checks.
//
// why FOUR layers and not one: SSRF is defense-in-depth, and each is a separate
// chokepoint a loopback test must satisfy. This file mocked validateUrl only;
// the rest stayed real, rejected the 127.0.0.1 server the suite starts itself,
// and made the `before` hook throw — which CANCELS every child, so the suite
// reported `pass 0 / fail 0 / cancelled 2` and read as "no failures":
//   1. validateUrl         — pre-request
//   2. validateFinalUrl    — post-request on response.url, the DNS-rebinding
//                            check (fetch.mjs:472)
//   3. validateRedirectUrl — per-hop, inside followRedirects
//   4. resolveAndPin       — validates AND pins the IP for the undici dispatcher
//                            (fetch.mjs:696); only the light tier reaches it,
//                            since tier 0 uses impit, which has no pinning API
// { ok: true, pin: null } matches resolveAndPin's own bypass return, so the
// dispatcher takes the shared-agent branch and the real undici path still runs
// minus the pinning. PAGEHAUL_SSRF_BYPASS is deliberately NOT set.
//
// Pinned by tests/performance/ssrf-mock-surface.test.mjs, which derives the list
// from fetch.mjs's own import statement. Sibling of memory-budget.test.mjs; the
// two drift identically by design.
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
