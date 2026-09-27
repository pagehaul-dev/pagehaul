// SPDX-License-Identifier: MIT
// SEC-044 pin: MCP crawl caps results at 50 pages / 10MB cumulative JSON.
// why: the crawl handler strips `html` per page and accumulates `totalBytes` to
// bound memory, but the cap had no regression test — removing the break would
// return an unbounded result set to an MCP client with no error. Asserts the
// RESULT-COUNT cap (deterministic, server-driven) rather than the 10MB cap,
// which would need a 10MB fixture and a slow crawl for no extra signal: both
// live in the same `if`, so a regression in one breaks the other.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// SEC-AUDIT: bypass SSRF validation for the 127.0.0.1 mock server.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { handleRequest } = await import('../lib/mcp.mjs');

const CRAWL_MAX_RESULTS = 50;

// One hub page linking to 120 siblings — more than the cap allows, so the
// handler must break before exhausting the frontier.
const LINK_COUNT = 120;

let fixture;
let fixtureUrl;

// Each page must clear TWO gates or autoEscalate refuses it at every tier and
// the crawl yields 0 pages — the cap is never reached and the pin passes
// vacuously: (1) MIN_VALID_HTML_LENGTH = 500 bytes, else hasRealContent is
// false and the score is forced to 0; (2) scoreContent >= 40, else it
// escalates. Real prose with margin on both, not a stub <p>.
const PROSE = `The retrieval pipeline reads a document, strips the navigation
  chrome, and hands the remaining article body to the formatter. What survives
  that pass is the content a downstream consumer actually wants: paragraphs,
  headings, and the tables that sit between them. Anything shorter than the
  quality floor is treated as an interstitial rather than an article, and the
  scraper escalates to a heavier tier rather than returning a stub. The same
  floor keeps a consent banner from being mistaken for the document body,
  which is the failure this whole scoring pass exists to prevent. Every page
  in this fixture is written to clear it comfortably rather than sit on the
  boundary, because a fixture that merely grazes the threshold fails for a
  reason that has nothing to do with the behavior under test.`;

before(async () => {
  const siblings = Array.from(
    { length: LINK_COUNT },
    (_v, i) => `<a href="/page-${i}.html">page ${i}</a>`,
  ).join('\n');
  fixture = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    if (req.url === '/' || req.url === '/index.html') {
      res.end(
        `<html><body><article><h1>Fixture hub</h1><p>${PROSE}</p>${siblings}</article></body></html>`,
      );
    } else {
      res.end(`<html><body><article><p>${PROSE}</p></article></body></html>`);
    }
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  fixtureUrl = `http://127.0.0.1:${fixture.address().port}`;
});

after(() => fixture?.close());

// Strip the UNTRUSTED-EXTERNAL-DATA framing that _frameContent adds (SEC-049).
function _stripFraming(text) {
  return text.replace(/^\[BEGIN-[^\]]*\][^\n]*\n?/, '').replace(/\n?--END-[^\n]*--$/, '');
}

describe('MCP crawl: result cap (SEC-044)', () => {
  it('caps results at 50 pages even when the frontier has more', async () => {
    const raw = await handleRequest({
      method: 'tools/call',
      params: {
        name: 'crawl',
        arguments: { url: fixtureUrl, maxPages: 200, depth: 2, tier: 'light' },
      },
      id: 1,
    });
    const resp = JSON.parse(raw);
    const text = _stripFraming(resp.result.content[0].text);
    const results = JSON.parse(text);

    assert.ok(Array.isArray(results), 'crawl result must be an array');
    assert.ok(
      results.length <= CRAWL_MAX_RESULTS,
      `crawl returned ${results.length} results, must be ≤ ${CRAWL_MAX_RESULTS}`,
    );
    // The frontier had more than the cap allows — otherwise this test would pass
    // vacuously on an empty result and prove nothing.
    assert.ok(
      results.length > 1,
      `crawl returned ${results.length} results — too few to prove the cap (test is vacuous)`,
    );
  });

  it('strips the html field from every result', async () => {
    const raw = await handleRequest({
      method: 'tools/call',
      params: {
        name: 'crawl',
        arguments: { url: fixtureUrl, maxPages: 5, depth: 1, tier: 'light' },
      },
      id: 2,
    });
    const resp = JSON.parse(raw);
    const results = JSON.parse(_stripFraming(resp.result.content[0].text));
    for (const r of results) {
      assert.ok(
        !('html' in r),
        'each crawl result must have the html field stripped (SEC-044 memory cap)',
      );
    }
  });
});
