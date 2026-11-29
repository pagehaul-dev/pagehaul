// SPDX-License-Identifier: MIT
// SEC-044 pin: MCP crawl strips `html` per page and bounds the accumulated result set.
//
// This file previously claimed to pin the 50-page cap behaviorally. It did not, and the
// pin was DECORATIVE — mutation-proven: deleting the handler's entire `if (...) break;`
// at mcp.mjs:628 left this file green. The cause is that `normalizeCrawlParams` clamps
// `maxPages` to `maxPagesCap = 50` (crawl.mjs:94) and the handler's own CRAWL_MAX_RESULTS
// is ALSO 50, so the count half of the handler cap is unreachable through the MCP path —
// `crawl()` stops first no matter what the caller asks for. The 10MB byte half is the
// only half that can fire, and hitting it needs a fixture far larger than this file
// should carry.
//
// So: the observable contract is pinned behaviorally below (bounded result set, html
// stripped), and the handler's own accumulation cap is pinned STRUCTURALLY, which is the
// only assertion that can fail when it is deleted. That split is deliberate and is the
// whole point — a pin that cannot fail is worse than no pin, because it manufactures
// confidence in a cap nobody is actually testing.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

// SEC-AUDIT: bypass SSRF validation for the 127.0.0.1 mock server.
process.env.NODE_ENV = 'test';
process.env.PAGEHAUL_SSRF_BYPASS = '1';

const { handleRequest } = await import('../lib/mcp.mjs');

const __dirname = dirname(fileURLToPath(import.meta.url));
// crawl handler (incl. its pinned accumulation cap) now lives in mcp-tool-handlers.mjs
// after the mcp-tools.mjs split (Task 12); mcp-tools.mjs is a barrel shim.
const MCP_SRC = readFileSync(join(__dirname, '..', 'lib', 'mcp-tool-handlers.mjs'), 'utf8');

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
  it('bounds the result set even when the caller asks for far more pages', async () => {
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

// The behavioral tests above cannot fail when the handler's cap is deleted — proven by
// mutation, and explained in the file header. This is the assertion that does.
describe('the handler keeps its own accumulation cap', () => {
  it('breaks on BOTH the result count and the cumulative byte count', () => {
    // Both halves, not one. The count half is currently unreachable (crawl() clamps to
    // the same 50 first) and the byte half needs a 10MB fixture to reach — so neither
    // can be pinned behaviorally without a test that costs more than the code it
    // guards. Pinning both terms structurally is the cheap honest alternative: it
    // fails the moment either is dropped, and it cannot pass vacuously.
    assert.match(
      MCP_SRC,
      /if \(\s*results\.length >= CRAWL_MAX_RESULTS\s*\|\|\s*totalBytes > CRAWL_MAX_BYTES\s*\)\s*break;/,
      'the crawl handler must break on BOTH the result count and the cumulative byte cap — ' +
        'removing either term ships an unbounded result set to an MCP client',
    );
  });

  it('accumulates totalBytes from the stripped payload, not the full page', () => {
    // The byte cap is only meaningful if it measures what actually ships. Accumulating
    // the pre-strip size would make the cap fire ~10x early on html-heavy pages.
    // M1 bidi stripping was added between delete and totalBytes — allow more slack.
    assert.match(
      MCP_SRC,
      /delete stripped\.html;[\s\S]{0,500}?totalBytes \+= json\.length;/,
      'totalBytes must be measured from the stripped JSON — the html field is deleted to ' +
        'save memory, so charging it to the cap makes the 10MB limit fire on far less data',
    );
  });
});
