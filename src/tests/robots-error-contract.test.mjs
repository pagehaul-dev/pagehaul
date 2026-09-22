// SPDX-License-Identifier: MIT
// F24 pin: WAF_BLOCKED from robots/sitemap fetches propagates — blocked ≠ absent.
// why: wikipedia --map with a 403 sitemap: robots.mjs catch-all swallowed the
// inner WAF_BLOCKED into an empty-sitemap default, and cli-handlers printed
// uncoded "no URLs found" — the caller couldn't tell "no sitemap declared"
// from "sitemap blocked" (F24, v4 campaign).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// SEC-AUDIT: bypass SSRF validation for 127.0.0.1 mock server URLs.
// NODE_ENV must be set to allow the bypass in non-production environments.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { fetchSitemap } = await import('../lib/robots.mjs');

let server;
let baseUrl;

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/sitemap.xml') {
      res.writeHead(403, { 'content-type': 'text/plain' });
      res.end('Forbidden');
    } else if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
});

describe('robots error contract: WAF_BLOCKED propagates (F24)', () => {
  it('fetchSitemap: 403 sitemap → throws PagehaulError WAF_BLOCKED', async () => {
    await assert.rejects(
      () => fetchSitemap(`${baseUrl}/sitemap.xml`, { timeout: 5000 }),
      (err) => {
        assert.equal(err.name, 'PagehaulError', `got ${err.name}: ${err.message}`);
        assert.equal(err.code, 'WAF_BLOCKED', '403 should surface as WAF_BLOCKED');
        return true;
      },
    );
  });

  it('fetchSitemap: non-WAF failure → returns [] (permissive default preserved)', async () => {
    // Non-existent path returns 404 → non-coded failure → permissive default (empty array).
    // F24 only rethrows WAF_BLOCKED; non-coded failures keep the existing behavior.
    const urls = await fetchSitemap(`${baseUrl}/nonexistent-sitemap.xml`, { timeout: 5000 });
    assert.ok(Array.isArray(urls), 'should return an array');
    assert.equal(urls.length, 0, 'non-coded failure should return empty array');
  });
});
