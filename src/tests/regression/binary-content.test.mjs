// SPDX-License-Identifier: MIT
// why: binary content throws UNSUPPORTED_CONTENT_TYPE (FL-24) — not FETCH_FAILED.
// Agents parse error codes programmatically and retry FETCH_FAILED; they should
// NOT retry an UNSUPPORTED_CONTENT_TYPE.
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
const { validatePath, stripUrlCredentials, redactUrlsInText, resolveAndPin } =
  await import('../../lib/ssrf.mjs');

// SSRF mock: allow mock server URLs (127.0.0.1) through validation.
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    validateRedirectUrl: async () => true,
    resolveAndPin: async () => ({ ok: true, pin: null }),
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

describe('C1 regression: Binary content detection (FL-24)', () => {
  let mock;

  before(async () => {
    // ponytail: /image route already exists in mock-server with image/png
    mock = await createMockServer();
  });

  after(() => {
    mock?.close();
  });

  it('throws UNSUPPORTED_CONTENT_TYPE on binary content, not FETCH_FAILED', async () => {
    if (!hasMockModule) return;
    // ponytail: test fetch layer directly — scrapeUrl adds SSRF which blocks localhost
    // fetchRaw uses a different body-reading path (streaming reader, no assertNotBinary)
    // per design for metadata fetches (robots/sitemap), so it's excluded from this family test.
    const { fetchUltraLight, fetchLight } = await import('../../lib/fetch.mjs');
    const impls = [
      { name: 'fetchUltraLight', fn: fetchUltraLight },
      { name: 'fetchLight', fn: fetchLight },
    ];
    for (const { name, fn } of impls) {
      await assert.rejects(
        () => fn(`${mock.url}/image`),
        (err) => {
          assert.equal(
            err.code,
            'UNSUPPORTED_CONTENT_TYPE',
            `${name} should throw UNSUPPORTED_CONTENT_TYPE, not FETCH_FAILED`,
          );
          assert.match(err.message, /^Unsupported content-type: image\/png/);
          assert.match(err.fullMessage, /Suggestion: Pagehaul is an HTML scraper/);
          return true;
        },
      );
    }
  });
});
