// SPDX-License-Identifier: MIT
// Integration tests for the scrape pipeline — full end-to-end with mock HTTP server.
// ponytail: mock server provides deterministic responses, no live network.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { createMockServer, FIXTURES } from './helpers/mock-server.mjs';
import { validatePath } from '../lib/ssrf.mjs';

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

// SEC-AUDIT: file-write path validation integration (MED-7)
// Tests that validatePath + fs.writeFileSync work together — the actual security
// property in scrape.mjs:224-227 where --out is validated before writing.
// ponytail: can't spawn CLI against 127.0.0.1 mock server (SSRF blocks loopback).
// Instead, test the validatePath → writeFileSync pipeline directly.
describe('integration: file-write path validation (MED-7)', () => {
  // why: validatePath only allows cwd and homedir — write test output to cwd subdirectory
  const testDir = path.join(process.cwd(), '.pagehaul-test-out');

  before(() => {
    if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
  });

  after(() => {
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  it('writes file to validated path within cwd', () => {
    const outFile = path.join(testDir, 'output.md');
    const resolved = validatePath(outFile);
    const content = '# Hello World\n\nThis is test output.';
    fs.writeFileSync(resolved, content, 'utf8');
    assert.ok(fs.existsSync(outFile), 'output file must exist');
    assert.equal(fs.readFileSync(outFile, 'utf8'), content, 'file content matches');
  });

  it('rejects traversal to /etc/passwd before write', () => {
    assert.throws(
      () => validatePath('/etc/passwd'),
      /Path outside safe boundary/,
      'must reject path traversal to /etc/passwd',
    );
  });

  it('rejects traversal via deep ../ to /tmp/exfil.json before write', () => {
    // why: 5 levels up from .pagehaul-test-out escapes both cwd and homedir
    const maliciousPath = path.join(testDir, '..', '..', '..', '..', '..', 'tmp', 'exfil.json');
    assert.throws(
      () => validatePath(maliciousPath),
      /Path outside safe boundary/,
      'must reject deep ../ traversal escaping homedir',
    );
  });

  it('rejects absolute path outside cwd before write', () => {
    assert.throws(
      () => validatePath('/var/log/exfil.json'),
      /Path outside safe boundary/,
      'must reject absolute path outside cwd',
    );
  });
});
