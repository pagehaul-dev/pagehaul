// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { _setWorkerDispatchForTest } from '../lib/format.mjs';
import { scrapeUrl } from '../lib/scrape.mjs';

// why: markdown is the DEFAULT format and carries no in-band signal, so before this the only
// observable difference between a Readability extraction and a cheerio fallback was the bytes,
// and MCP consumers have no stderr to read. Pin the boolean on the shared result object — the
// same object both non-CLI entry points read.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';
delete process.env.NODE_ENV; // unset = local dev; ssrf.mjs refuses the bypass under any other value

describe('scrapeUrl degraded contract', () => {
  it('surfaces degraded extraction on the result object (all formats)', async () => {
    const body = 'article body '.repeat(40); // > 50 chars so the outcome gate does not refuse
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      // id="root" trips _looksLikeSPA, forcing the worker path on a small fixture
      res.end(`<html><body><div id="root"><p>${body}</p></div></body></html>`);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}/`;

    _setWorkerDispatchForTest(() => Promise.reject(new Error('simulated worker timeout')));
    try {
      // family loop — the JSON lane already had an envelope key; markdown had nothing
      for (const format of ['markdown', 'json']) {
        const out = await scrapeUrl(url, 'ultralight', format, { skipThrottle: true });
        assert.equal(out.degraded, true, `${format} lane must surface degraded extraction`);
      }

      // healthy extraction must not set it — otherwise the flag means nothing
      _setWorkerDispatchForTest(undefined);
      const clean = await scrapeUrl(url, 'ultralight', 'markdown', { skipThrottle: true });
      assert.equal(clean.degraded, undefined, 'clean extraction must not set degraded');
    } finally {
      _setWorkerDispatchForTest(undefined);
      await new Promise((r) => server.close(r));
    }
  });
});
