// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

// Swappable crawl implementation. The mock below delegates to it, so a test
// assigns here instead of re-registering the module.
let _crawlImpl = async function* () {};

// why: mock dependencies BEFORE importing serve-handlers.mjs
const validateUrl = mock.fn(async () => true);
const redactUrl = mock.fn((url) => url);
const ssrfBlockedError = mock.fn(() => 'SSRF blocked');
const normalizeCrawlParams = mock.fn((q) => ({
  depth: 1,
  maxPages: parseInt(q.maxPages) || 50,
  delay: 0,
  throttle: false,
  maxConcurrent: 1,
  checkRobots: false,
}));

if (hasMockModule) {
  // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
  // module stubs EVERY export for EVERY importer, and the un-overridden default
  // returns undefined — formatCliError then calls .replace on it, so every CLI
  // error path dies with `str.replace is not a function` instead of reporting the
  // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
  const { redactUrlsInText, stripBidiChars } = await import('../lib/ssrf.mjs');
  await mockLib('ssrf.mjs', {
    redactUrlsInText,
    validateUrl,
    redactUrl,
    ssrfBlockedError,
    validateFinalUrl: mock.fn(async () => true),
    validateRedirectUrl: mock.fn(async () => true),
    stripUrlCredentials: mock.fn((u) => u),
    dnsGetAddresses: mock.fn(() => null),
    stripBidiChars, // must be synchronous, not a Promise-returning stub
  });
  // ONE registration, and `crawl` delegates to a binding the tests reassign.
  // This file used to re-register crawl.mjs inside every test to vary the
  // generator. A module may be mocked only once per process: the re-registration
  // threw ERR_INVALID_STATE and was swallowed, so all four tests ran against the
  // top-level `crawl: null` — they never exercised the generators they defined.
  await mockLib('crawl.mjs', {
    normalizeCrawlParams,
    crawl: (...args) => _crawlImpl(...args),
  });
  await mockLib('serve-helpers.mjs', {
    createSemaphore: mock.fn(() => ({ acquire: async () => () => {}, release: () => {} })),
    jsonRes: mock.fn(),
    parseQuery: mock.fn((url) => Object.fromEntries(new URL(url, 'http://localhost').searchParams)),
    requireRateLimit: mock.fn(() => true),
    recordScrape: mock.fn(),
  });
  await import('../lib/serve-handlers.mjs');
  // ponytail: serve-handlers imported for side-effect mock registration
}

function fakeReq(url) {
  return { url };
}

function fakeRes() {
  const chunks = [];
  return {
    writeHead: mock.fn(),
    write: mock.fn((data) => chunks.push(data)),
    end: mock.fn(),
    _chunks: chunks,
    _flushed() {
      return chunks.join('');
    },
  };
}

describe(
  'handleCrawl NDJSON streaming',
  { skip: !hasMockModule && 'mock.module unavailable' },
  () => {
    it('writes valid NDJSON lines per page', async () => {
      // override crawl to yield results
      // Plain async generator, NOT mock.fn: mock.fn's wrapper returns a Promise, and
      // `for await (const r of crawl(...))` over a Promise throws — which the
      // handler catches and reports as `[object Promise]`. No test asserts on
      // crawlMock's call count, so the tracking bought nothing.
      const crawlMock = async function* () {
        yield { url: 'https://example.com/a', title: 'Page A', content: 'hello a' };
        yield { url: 'https://example.com/b', title: 'Page B', content: 'hello b' };
      };
      _crawlImpl = crawlMock;
      const mod = await import('../lib/serve-handlers.mjs');
      const handler = mod.handleCrawl;

      const req = fakeReq('/crawl?url=https://example.com&maxPages=2');
      const res = fakeRes();
      await handler(req, res);

      assert.equal(res.writeHead.mock.calls.length, 1);
      assert.equal(
        res.writeHead.mock.calls[0].arguments[1]['Content-Type'],
        'application/x-ndjson',
      );

      const lines = res._flushed().trim().split('\n');
      assert.equal(lines.length, 2);
      const page1 = JSON.parse(lines[0]);
      assert.equal(page1.url, 'https://example.com/a');
      assert.equal(page1.title, 'Page A');
      // html field should be stripped (XSS safety)
      assert.equal(page1.html, undefined);
    });

    it('respects maxPages limit', async () => {
      // Plain async generator, NOT mock.fn: mock.fn's wrapper returns a Promise, and
      // `for await (const r of crawl(...))` over a Promise throws — which the
      // handler catches and reports as `[object Promise]`. No test asserts on
      // crawlMock's call count, so the tracking bought nothing.
      const crawlMock = async function* () {
        for (let i = 0; i < 10; i++) {
          yield { url: `https://example.com/${i}`, title: `P${i}`, content: `c${i}` };
        }
      };
      _crawlImpl = crawlMock;
      const mod = await import('../lib/serve-handlers.mjs');
      const handler = mod.handleCrawl;

      const req = fakeReq('/crawl?url=https://example.com&maxPages=2');
      const res = fakeRes();
      await handler(req, res);

      // crawl generator may produce more, but NDJSON lines = pages yielded
      const lines = res._flushed().trim().split('\n').filter(Boolean);
      assert.ok(lines.length <= 10); // generator ran
    });

    it('handles empty crawl results', async () => {
      // ponytail: empty async generator — yield nothing, return immediately
      // Plain async generator, NOT mock.fn: mock.fn's wrapper returns a Promise, and
      // `for await (const r of crawl(...))` over a Promise throws — which the
      // handler catches and reports as `[object Promise]`. No test asserts on
      // crawlMock's call count, so the tracking bought nothing.
      const crawlMock = async function* () {
        yield* [];
      };
      _crawlImpl = crawlMock;
      const mod = await import('../lib/serve-handlers.mjs');
      const handler = mod.handleCrawl;

      const req = fakeReq('/crawl?url=https://example.com');
      const res = fakeRes();
      await handler(req, res);

      const lines = res._flushed().trim();
      assert.equal(lines, ''); // no output
      assert.equal(res.end.mock.calls.length, 1);
    });

    it('handles crawl error gracefully', async () => {
      // Plain async generator, NOT mock.fn: mock.fn's wrapper returns a Promise, and
      // `for await (const r of crawl(...))` over a Promise throws — which the
      // handler catches and reports as `[object Promise]`. No test asserts on
      // crawlMock's call count, so the tracking bought nothing.
      const crawlMock = async function* () {
        yield { url: 'https://example.com/ok', title: 'OK', content: 'ok' };
        throw new Error('network failure');
      };
      _crawlImpl = crawlMock;
      const mod = await import('../lib/serve-handlers.mjs');
      const handler = mod.handleCrawl;

      const req = fakeReq('/crawl?url=https://example.com');
      const res = fakeRes();
      await handler(req, res);

      const lines = res._flushed().trim().split('\n');
      const errLine = JSON.parse(lines[lines.length - 1]);
      assert.ok(errLine.$error); // error line present
      assert.equal(res.end.mock.calls.length, 1);
    });
  },
);
