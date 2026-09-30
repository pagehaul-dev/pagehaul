// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
import { mockLib } from '../helpers/module-mock.mjs';

// Capture the REAL functions before the mock replaces ssrf.mjs. This file's
// static `import { validatePath }` was hoisted and evaluated first, so it held
// the real function while every other importer got the mock's stubs. Same fix as
// integration-scrape.test.mjs: read them explicitly, then hand the real ones to
// the override so the mock is not a downgrade for the rest of the process.
const { validatePath, stripUrlCredentials, redactUrlsInText } = await import('../../lib/ssrf.mjs');

// SSRF mock: allow mock server URLs (127.0.0.1) through validation.
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    validateRedirectUrl: async () => true,
    redactUrl: (url) => String(url),
    validatePath,
    // format.mjs imports these two; un-overridden they stub to undefined and
    // break markdown link rendering for any test in the process that formats.
    stripUrlCredentials,
    redactUrlsInText,
    ssrfBlockedError: (url) => new Error(`SSRF blocked: ${url}`),
    clearDnsCache: () => {},
  });
}

describe('C1 regression: Binary content detection', () => {
  let mock;

  before(async () => {
    // ponytail: /image route already exists in mock-server with image/png
    mock = await createMockServer();
  });

  after(() => {
    mock?.close();
  });

  it('throws on binary content instead of dumping raw bytes to stdout', async () => {
    if (!hasMockModule) return;
    // ponytail: test fetch layer directly — scrapeUrl adds SSRF which blocks localhost
    const { fetchUltraLight } = await import('../../lib/fetch.mjs');
    await assert.rejects(
      () => fetchUltraLight(`${mock.url}/image`),
      (err) => {
        assert.ok(
          err.message.includes('Binary content detected'),
          `Unexpected error: ${err.message}`,
        );
        return true;
      },
    );
  });
});
