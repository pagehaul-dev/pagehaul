// SPDX-License-Identifier: MIT
// Integration tests for the scrape pipeline — full end-to-end with mock HTTP server.
// ponytail: mock server provides deterministic responses, no live network.

import { describe, it, before, after } from 'node:test';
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

describe('integration: scrape pipeline', () => {
  it('fetches and formats HTML as Markdown via mock server', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const { formatOutput } = await import('../lib/format.mjs');

    const html = await fetchUltraLight(`${baseUrl}/html`);
    assert.ok(html.includes('Hello World'), 'fetched HTML content');
    assert.ok(!html.includes('<script>'), 'no scripts in fetched HTML');

    const md = formatOutput(html, `${baseUrl}/html`, 'markdown');
    assert.ok(md.includes('Hello World'), 'markdown has heading');
    assert.ok(md.includes('formatted'), 'markdown has inline formatting');
  });

  it('detects binary content and throws', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    await assert.rejects(
      () => fetchUltraLight(`${baseUrl}/image`),
      /Binary content detected/,
      'rejects image/png responses',
    );
  });

  it('handles 404 responses', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    await assert.rejects(() => fetchUltraLight(`${baseUrl}/404`), /HTTP 404/, 'throws on 404');
  });

  it('handles 500 responses', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    await assert.rejects(() => fetchUltraLight(`${baseUrl}/500`), /HTTP 500/, 'throws on 500');
  });

  it('blocks SSRF redirect to private IP', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    // /redirect-ssrf → http://127.0.0.1/admin — should be blocked
    await assert.rejects(
      () => fetchUltraLight(`${baseUrl}/redirect-ssrf`),
      /SSRF blocked/,
      'blocks redirect to private IP',
    );
  });

  it('returns JSON from /json endpoint', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    const html = await fetchUltraLight(`${baseUrl}/json`);
    assert.ok(html.includes('"key":"value"'), 'fetched JSON content');
  });

  it('handles text/plain responses', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    const text = await fetchUltraLight(`${baseUrl}/text`);
    assert.ok(text.includes('Plain text content'), 'fetched plain text');
  });

  it('formats minimal HTML correctly', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const { formatOutput } = await import('../lib/format.mjs');

    const html = await fetchUltraLight(`${baseUrl}/minimal`);
    const md = formatOutput(html, `${baseUrl}/minimal`, 'markdown');
    assert.ok(md.includes('Minimal content'), 'minimal content preserved');
  });

  it('handles empty HTML endpoint', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const { formatOutput } = await import('../lib/format.mjs');

    const html = await fetchUltraLight(`${baseUrl}/empty`);
    const md = formatOutput(html, `${baseUrl}/empty`, 'markdown');
    assert.ok(typeof md === 'string', 'returns string even for empty input');
  });

  it('handles deeply nested HTML from mock server', async () => {
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const { formatOutput } = await import('../lib/format.mjs');

    // Mock server doesn't have a /deep route, so we test via cleanHtml directly
    const { cleanHtml } = await import('../lib/format.mjs');
    const deep = FIXTURES.deepHtml(30);
    const result = cleanHtml(deep);
    assert.ok(result.includes('Innermost'), 'innermost content survived deep nesting');
  });
});
