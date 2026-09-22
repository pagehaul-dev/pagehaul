// SPDX-License-Identifier: MIT
// M2 pin: bulk_scrape all-fail sets isError — MCP clients see the failure.
// why: all-fail batches masqueraded as successful tool calls (M2, batch-B
// row, v4 campaign). isError only on ALL fail; partial success stays
// success-with-meta (§10 ruling).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// SEC-AUDIT: bypass SSRF validation for 127.0.0.1 mock server URLs.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { handleRequest } = await import('../lib/mcp.mjs');

let fixture;
let fixtureUrl;
let deadPort;

before(async () => {
  fixture = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><p>live</p></body></html>');
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  fixtureUrl = `http://127.0.0.1:${fixture.address().port}`;

  // Find a dead port — bind then close a server to guarantee nothing listens
  const probe = createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  deadPort = probe.address().port;
  probe.close();
});

after(() => fixture?.close());

function _parseResponse(raw) {
  return JSON.parse(raw);
}

// Strip content framing delimiters added by _frameContent (SEC-049)
function _stripFraming(text) {
  return text.replace(/^\[BEGIN-[^\]]*\][^\n]*\n?/, '').replace(/\n?--END-[^\n]*--$/, '');
}

describe('bulk_scrape: isError on all-fail (M2)', () => {
  it('all URLs fail → isError: true + meta shows all failed', async () => {
    const msg = {
      method: 'tools/call',
      params: {
        name: 'bulk_scrape',
        arguments: {
          urls: [`http://127.0.0.1:${deadPort}/a`, `http://127.0.0.1:${deadPort}/b`],
          tier: 'light',
        },
      },
      id: 1,
    };
    const raw = await handleRequest(msg);
    const resp = _parseResponse(raw);
    assert.equal(resp.jsonrpc, '2.0');
    assert.equal(resp.id, 1);
    // isError must be present and true
    assert.equal(resp.result.isError, true, 'all-fail should set isError: true');
    // content should still be present
    assert.ok(Array.isArray(resp.result.content), 'content should be an array');
    // meta should show 2 failed
    const body = JSON.parse(_stripFraming(resp.result.content[0].text));
    assert.equal(body.meta.total, 2);
    assert.equal(body.meta.failed, 2);
    assert.equal(body.meta.succeeded, 0);
  });

  it('mixed: 1 live + 1 dead → no isError (partial success)', async () => {
    const msg = {
      method: 'tools/call',
      params: {
        name: 'bulk_scrape',
        arguments: {
          urls: [fixtureUrl, `http://127.0.0.1:${deadPort}/c`],
          tier: 'light',
        },
      },
      id: 2,
    };
    const raw = await handleRequest(msg);
    const resp = _parseResponse(raw);
    // isError must NOT be present on partial success
    assert.ok(!('isError' in resp.result), 'partial success should NOT set isError');
    // meta should show 1 succeeded, 1 failed
    const body = JSON.parse(_stripFraming(resp.result.content[0].text));
    assert.equal(body.meta.total, 2);
    assert.equal(body.meta.failed, 1);
    assert.equal(body.meta.succeeded, 1);
  });
});
