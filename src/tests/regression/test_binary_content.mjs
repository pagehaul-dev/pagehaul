// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockServer } from '../helpers/mock-server.mjs';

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
