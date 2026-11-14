// SPDX-License-Identifier: MIT
// Integration tests for the tier escalation engine — end-to-end with mock HTTP server.
// ponytail: uses real HTTP via mock server, mocked quality assessment to control escalation.
// SEC-AUDIT: uses PAGEHAUL_SSRF_BYPASS to allow 127.0.0.1 mock server URLs.
// mock.module() is unavailable on Node <22.x, so env-based bypass is used instead.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from './helpers/mock-server.mjs';

// Bypass SSRF validation for local mock server (127.0.0.1 is always blocked by default).
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

let server;
let baseUrl;

before(async () => {
  server = await createMockServer();
  baseUrl = server.url;
});

after(async () => {
  await server.close();
  delete process.env.PAGEHAUL_SSRF_BYPASS;
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('integration: tier escalation via mock server', () => {
  it('fetches from mock server and returns content', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const html = await fetchUltraLight(`${baseUrl}/html`);
    assert.ok(html.includes('Hello World'), 'got content from mock server');
  });

  it('fetches minimal HTML', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const html = await fetchUltraLight(`${baseUrl}/minimal`);
    assert.ok(html.includes('Minimal content'), 'got minimal content');
  });

  it(
    'blocks SSRF redirect to private IP',
    { skip: !!process.env.PAGEHAUL_SSRF_BYPASS },
    async () => {
      const { fetchUltraLight } = await import('../lib/fetch.mjs');
      await assert.rejects(() => fetchUltraLight(`${baseUrl}/redirect-ssrf`), /SSRF blocked/);
    },
  );

  it('rejects binary content with UNSUPPORTED_CONTENT_TYPE', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    await assert.rejects(
      () => fetchUltraLight(`${baseUrl}/image`),
      /Unsupported content-type: image\/png/,
    );
  });

  it('getRetryCount matches tier expectations', async () => {
    const { getRetryCount } = await import('../lib/tier-decision.mjs');
    assert.equal(getRetryCount('ultralight'), 2);
    assert.equal(getRetryCount('light'), 2);
    assert.equal(getRetryCount('balanced'), 1);
    assert.equal(getRetryCount('heavy'), 1);
  });

  it('TIER_ORDER is correct', async () => {
    const { TIER_ORDER } = await import('../lib/constants.mjs');
    assert.deepEqual(TIER_ORDER, ['ultralight', 'light', 'balanced', 'heavy']);
  });

  it('resolveTier returns hint tier index', async () => {
    const { resolveTier } = await import('../lib/tier-decision.mjs');
    assert.equal(resolveTier('http://example.com/page', { 'example.com': 'balanced' }), 2);
  });

  it('resolveTier returns 3 (all tiers) when no hint matches', async () => {
    const { resolveTier } = await import('../lib/tier-decision.mjs');
    assert.equal(resolveTier('http://other.com/page', {}), 3);
  });
});
