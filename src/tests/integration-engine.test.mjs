// SPDX-License-Identifier: MIT
// Integration tests for the tier escalation engine — end-to-end with mock HTTP server.
// ponytail: uses real HTTP via mock server, mocked quality assessment to control escalation.

import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer, FIXTURES } from './helpers/mock-server.mjs';

let server;
let baseUrl;

before(async () => {
  server = await createMockServer();
  baseUrl = server.url;
});

after(async () => {
  await server.close();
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

  it('blocks SSRF redirect to private IP', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    await assert.rejects(() => fetchUltraLight(`${baseUrl}/redirect-ssrf`), /SSRF blocked/);
  });

  it('rejects binary content', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    await assert.rejects(() => fetchUltraLight(`${baseUrl}/image`), /Binary content detected/);
  });

  it('getRetryCount matches tier expectations', async () => {
    const { getRetryCount } = await import('../lib/engine.mjs');
    assert.equal(getRetryCount('ultralight'), 2);
    assert.equal(getRetryCount('light'), 2);
    assert.equal(getRetryCount('balanced'), 1);
    assert.equal(getRetryCount('heavy'), 1);
  });

  it('TIER_ORDER is correct', async () => {
    const { TIER_ORDER } = await import('../lib/engine.mjs');
    assert.deepEqual(TIER_ORDER, ['ultralight', 'light', 'balanced', 'heavy']);
  });

  it('resolveTier returns hint tier index', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    assert.equal(resolveTier('http://example.com/page', { 'example.com': 'balanced' }), 2);
  });

  it('resolveTier returns 3 (all tiers) when no hint matches', async () => {
    const { resolveTier } = await import('../lib/engine.mjs');
    assert.equal(resolveTier('http://other.com/page', {}), 3);
  });
});
