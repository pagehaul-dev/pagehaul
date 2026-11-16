// SPDX-License-Identifier: MIT
// M4 pin: crawl done-log reports pagesFetched, not results.length.
// why: results.push is gated on `if (checkpoint)` — non-checkpoint crawls
// logged "0 pages fetched, N URLs visited" because the done-log read
// results.length instead of the independent counter (M4, v4 campaign).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { crawl } from '../lib/crawl.mjs';

// why loopback, not example.com: this pin asserts the done-log counter, and it stubs
// _autoEscalate, so it never needs the network for page content — but crawl() still
// runs validateUrl on the seed, and a public host makes the test hostage to resolver
// latency. Measured on this box: 2.2s–13.3s per lookup against a fail-closed 5s DNS
// timeout, which turned this red while nothing was broken.
process.env.PAGEHAUL_SSRF_BYPASS = '1';
const SEED = 'http://127.0.0.1:9/page-a';

const PAGE_A = `<html><body>
  <h1>Page A</h1>
  <a href="/page-b">Page B</a>
</body></html>`;

const PAGE_B = `<html><body>
  <h1>Page B</h1>
  <p>No more links.</p>
</body></html>`;

function mockAutoEscalate() {
  return async (url) => {
    const path = new URL(url).pathname;
    if (path === '/page-a' || path === '/') return PAGE_A;
    if (path === '/page-b') return PAGE_B;
    return '<html><body><p>empty</p></body></html>';
  };
}

describe('crawl done-log: pagesFetched (M4)', () => {
  it('2-page crawl without checkpoint → done-log says "2 pages fetched"', async () => {
    // why: without the fix, done-log read results.length (0 without checkpoint)
    // instead of pagesFetched counter (always incremented on successful fetch)
    const logs = [];
    const origError = console.error;
    console.error = (...args) => logs.push(args.join(' '));

    try {
      const gen = crawl(SEED, {
        _autoEscalate: mockAutoEscalate(),
        maxPages: 2,
        checkpoint: false, // non-checkpoint: results.push never fires
      });

      // drain the generator
      const results = [];
      for await (const r of gen) {
        results.push(r);
      }
    } finally {
      console.error = origError;
    }

    // The done-log line should say "2 pages fetched", not "0 pages fetched"
    const doneLine = logs.find((l) => l.includes('[crawl] done:'));
    assert.ok(doneLine, `should have a done log line — got: ${JSON.stringify(logs)}`);
    assert.ok(
      doneLine.includes('2 pages fetched'),
      `done-log should say "2 pages fetched" — got: ${doneLine}`,
    );
    assert.ok(
      !doneLine.includes('0 pages fetched'),
      `done-log must NOT say "0 pages fetched" — got: ${doneLine}`,
    );
  });
});
