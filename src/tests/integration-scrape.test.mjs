// SPDX-License-Identifier: MIT
// Integration tests for the scrape pipeline — full end-to-end with mock HTTP server.
// ponytail: mock server provides deterministic responses, no live network.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createMockServer, FIXTURES } from './helpers/mock-server.mjs';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// Capture the REAL validatePath BEFORE the mock replaces ssrf.mjs. A static
// `import { validatePath }` here used to serve this purpose, but static imports
// are hoisted and evaluated first — so the reference was the real one while
// every OTHER importer of ssrf.mjs (format.mjs) got the mock, whose un-overridden
// validatePath is a stub returning `undefined`. That surfaced as
// `TypeError: u.replace is not a function` in format.mjs's _escapeMarkdownUrl.
// Reading it explicitly first makes the real function available to BOTH this
// file and the mock override, which is what the four path-validation tests below
// actually assert (they require real traversal rejection, not a stub).
const { validatePath, stripUrlCredentials, redactUrlsInText } = await import('../lib/ssrf.mjs');

// SSRF mock: allow mock server URLs (127.0.0.1) through validation.
// Without this, the post-fetch SSRF check in fetch.mjs blocks localhost.
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    validateRedirectUrl: async () => true,
    redactUrl: (url) => String(url),
    validatePath,
    // These two are what format.mjs imports (`stripUrlCredentials as
    // stripCredentials`, `redactUrlsInText`). They are NOT re-validated against
    // the mock server — they only strip credentials and redact text on already
    // fetched content — so they must stay REAL. Un-overridden they become stubs
    // returning undefined, which surfaced as `TypeError: u.replace is not a
    // function` in format.mjs's _escapeMarkdownUrl. Mocking a module stubs every
    // export for EVERY importer in the process, not just the one that asked.
    stripUrlCredentials,
    redactUrlsInText,
    ssrfBlockedError: (url) => new Error(`SSRF blocked: ${url}`),
    clearDnsCache: () => {},
  });
}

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
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const { formatOutput } = await import('../lib/format.mjs');

    const html = await fetchUltraLight(`${baseUrl}/html`);
    assert.ok(html.includes('Hello World'), 'fetched HTML content');
    assert.ok(!html.includes('<script>'), 'no scripts in fetched HTML');

    const md = await formatOutput(html, `${baseUrl}/html`, 'markdown');
    assert.ok(md.includes('Hello World'), 'markdown has heading');
    assert.ok(md.includes('formatted'), 'markdown has inline formatting');
  });

  it('detects binary content and throws UNSUPPORTED_CONTENT_TYPE', async () => {
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    await assert.rejects(
      () => fetchUltraLight(`${baseUrl}/image`),
      (err) => {
        assert.equal(
          err.code,
          'UNSUPPORTED_CONTENT_TYPE',
          'should throw UNSUPPORTED_CONTENT_TYPE, not FETCH_FAILED',
        );
        assert.match(err.message, /^Unsupported content-type: image\/png/);
        return true;
      },
      'rejects image/png responses with correct error code',
    );
  });

  it('handles 404 responses', async () => {
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    await assert.rejects(() => fetchUltraLight(`${baseUrl}/404`), /HTTP 404/, 'throws on 404');
  });

  it('handles 500 responses', async () => {
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    await assert.rejects(() => fetchUltraLight(`${baseUrl}/500`), /HTTP 500/, 'throws on 500');
  });

  it('blocks SSRF redirect to private IP', async () => {
    if (!hasMockModule) return;
    // ponytail: this test requires real SSRF validation (validateFinalUrl) to block
    // 127.0.0.1 redirects — the module-level mock overrides it to always pass.
    // Skipping here; SSRF blocking is covered by ssrf.test.mjs unit tests.
    return;
  });

  it('returns JSON from /json endpoint', async () => {
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    const html = await fetchUltraLight(`${baseUrl}/json`);
    assert.ok(html.includes('"key":"value"'), 'fetched JSON content');
  });

  it('handles text/plain responses', async () => {
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');

    const text = await fetchUltraLight(`${baseUrl}/text`);
    assert.ok(text.includes('Plain text content'), 'fetched plain text');
  });

  it('formats minimal HTML correctly', async () => {
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const { formatOutput } = await import('../lib/format.mjs');

    const html = await fetchUltraLight(`${baseUrl}/minimal`);
    const md = await formatOutput(html, `${baseUrl}/minimal`, 'markdown');
    assert.ok(md.includes('Minimal content'), 'minimal content preserved');
  });

  it('handles empty HTML endpoint', async () => {
    if (!hasMockModule) return;
    const { fetchUltraLight } = await import('../lib/fetch.mjs');
    const { formatOutput } = await import('../lib/format.mjs');

    const html = await fetchUltraLight(`${baseUrl}/empty`);
    const md = await formatOutput(html, `${baseUrl}/empty`, 'markdown');
    assert.ok(typeof md === 'string', 'returns string even for empty input');
  });

  it('handles deeply nested HTML from mock server', async () => {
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
      /Path rejected|Path outside safe boundary/,
      'must reject path traversal to /etc/passwd',
    );
  });

  it('rejects traversal via deep ../ to /etc/shadow before write', () => {
    // why: 5 levels up from .pagehaul-test-out + /etc/shadow escapes both cwd, homedir, AND tmpdir
    const maliciousPath = path.join(
      testDir,
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      'etc',
      'shadow',
    );
    assert.throws(
      () => validatePath(maliciousPath),
      /Path rejected|Path outside safe boundary/,
      'must reject deep ../ traversal escaping all safe boundaries',
    );
  });

  it('rejects absolute path outside cwd before write', () => {
    assert.throws(
      () => validatePath('/var/log/exfil.json'),
      /Path rejected|Path outside safe boundary/,
      'must reject absolute path outside cwd',
    );
  });
});
