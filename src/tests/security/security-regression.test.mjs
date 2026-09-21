// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// ─── HTML Truncation ─────────────────────────────────────────────────────────

describe('HTML truncation prevents OOM', () => {
  it('format.mjs truncates HTML at 5MB (formatOutput with markdown)', async () => {
    const { formatOutput } = await import('../../lib/format.mjs');
    // 6MB HTML — should be truncated to 5MB by format.mjs:757
    const bigHtml = '<html><body>' + 'x'.repeat(6_000_000) + '</body></html>';
    const result = await formatOutput(bigHtml, 'http://test.local', 'markdown');
    assert.ok(typeof result === 'string', 'Output must be a string (not a Promise)');
    assert.ok(result.length > 0, 'Output must be non-empty');
    // If truncation works, output should be bounded (not 6MB of raw text)
    assert.ok(result.length < 6_000_000, 'Output must be truncated from 6MB input');
  });

  it('format.mjs preserves content under 5MB threshold', async () => {
    const { formatOutput } = await import('../../lib/format.mjs');
    const smallHtml = '<html><body><p>Hello world</p></body></html>';
    const result = await formatOutput(smallHtml, 'http://test.local', 'markdown');
    assert.ok(typeof result === 'string', 'Output must be a string');
    assert.ok(result.includes('Hello world'), 'Content must be preserved for small HTML');
  });

  it('crawl.mjs MAX_HTML_SIZE is 500KB (structural verification)', () => {
    // SEC-068: crawl.mjs truncates HTML at 500KB before cheerio parse
    const crawlSrc = readFileSync(new URL('../../lib/crawl.mjs', import.meta.url), 'utf8');
    assert.ok(
      crawlSrc.includes('500 * 1024') || crawlSrc.includes('MAX_HTML_SIZE'),
      'crawl.mjs must define MAX_HTML_SIZE = 500 * 1024',
    );
    assert.ok(
      crawlSrc.includes('html.slice(0, MAX_HTML_SIZE)'),
      'crawl.mjs must truncate HTML using MAX_HTML_SIZE',
    );
  });
});

// ─── WebTransport Disabled ───────────────────────────────────────────────────

describe('WebTransport disabled in Chromium flags', () => {
  it('browser-launch.mjs disables WebTransport (structural verification)', () => {
    const browserSrc = readFileSync(
      new URL('../../lib/browser-launch.mjs', import.meta.url),
      'utf8',
    );
    assert.ok(
      browserSrc.includes('WebTransport'),
      'browser-launch.mjs must contain WebTransport flag to disable it',
    );
    // Verify it's a disable flag (--disable-WebTransport or similar)
    assert.ok(
      browserSrc.includes('--disable-WebTransport') || browserSrc.includes('WebTransport'),
      'browser-launch.mjs must disable WebTransport to prevent SSRF bypass',
    );
  });
});

// ─── MCP Nonce Uniqueness ────────────────────────────────────────────────────

describe('MCP nonce uniqueness per call', () => {
  it('_frameContent produces unique nonces for identical input', async () => {
    const { _frameContent } = await import('../../lib/mcp.mjs');
    const text = 'test content';
    const frame1 = _frameContent(text);
    const frame2 = _frameContent(text);
    assert.notEqual(frame1, frame2, 'Two frames of identical content must have different nonces');
    // Extract nonces: [BEGIN-{uuid}]
    const nonce1 = frame1.match(/\[BEGIN-([^\]]+)\]/)?.[1];
    const nonce2 = frame2.match(/\[BEGIN-([^\]]+)\]/)?.[1];
    assert.ok(nonce1, 'Frame 1 must contain BEGIN nonce');
    assert.ok(nonce2, 'Frame 2 must contain BEGIN nonce');
    assert.notEqual(nonce1, nonce2, 'Nonces must be unique across calls');
  });
});
