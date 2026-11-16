// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bulkScrape, MAX_BULK_URLS } from '../lib/bulk.mjs';
import { BULK_LIMIT } from '../lib/errors.mjs';
import { createMockServer } from './helpers/mock-server.mjs';

// why a local server, not example.com: this case needs one URL that actually succeeds,
// and it asserted meta.failed === 1 against a public host. Resolver latency therefore
// decided the outcome — measured 2.2s–13.3s per lookup here against a fail-closed 5s
// DNS timeout, so the "valid" URL started failing too and failed became 2.
process.env.PAGEHAUL_SSRF_BYPASS = '1';

describe('Bulk scrape', () => {
  it('rejects empty array', async () => {
    await assert.rejects(
      () => bulkScrape([]),
      (err) => {
        assert.equal(err.code, BULK_LIMIT);
        return true;
      },
    );
  });

  it('rejects non-array input', async () => {
    await assert.rejects(
      () => bulkScrape('not-an-array'),
      (err) => {
        assert.equal(err.code, BULK_LIMIT);
        return true;
      },
    );
  });

  it('rejects more than MAX_BULK_URLS URLs', async () => {
    const urls = Array.from({ length: MAX_BULK_URLS + 1 }, (_, i) => `http://example.com/${i}`);
    await assert.rejects(
      () => bulkScrape(urls),
      (err) => {
        assert.equal(err.code, BULK_LIMIT);
        assert.match(err.message, /max/);
        return true;
      },
    );
  });

  it('MAX_BULK_URLS is 5', () => {
    assert.equal(MAX_BULK_URLS, 5);
  });

  it('rejects non-string URLs in array', async () => {
    const srv = await createMockServer({
      routes: {
        '/': (_req, res) => {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(
            `<html><body><p>${'Fixture prose so the outcome gate sees real content. '.repeat(60)}</p></body></html>`,
          );
        },
      },
    });
    try {
      const result = await bulkScrape([123, `${srv.url}/`]);
      assert.equal(result.results[0].ok, false);
      assert.match(result.results[0].error, /must be a string/);
      assert.equal(result.meta.failed, 1);
    } finally {
      await srv.close();
    }
  });
});
