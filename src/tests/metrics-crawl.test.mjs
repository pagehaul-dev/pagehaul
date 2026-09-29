// SPDX-License-Identifier: MIT
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

function createMockRes() {
  const headers = {};
  const chunks = [];
  let statusCode = null;
  return {
    setHeader(name, value) {
      headers[name] = value;
    },
    getHeaders() {
      return headers;
    },
    writeHead(status, headerObj) {
      statusCode = status;
      if (headerObj) Object.assign(headers, headerObj);
    },
    write(chunk) {
      chunks.push(String(chunk));
    },
    end(chunk) {
      if (chunk) chunks.push(String(chunk));
    },
    _getStatus() {
      return statusCode;
    },
    _getBody() {
      return chunks.join('');
    },
  };
}

function createMockReq(urlPath) {
  return {
    url: urlPath,
    method: 'GET',
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  };
}

describe('handleCrawl metrics', () => {
  if (!hasMockModule) {
    it.skip('mock.module() not available — Node 24.17+ required', () => {});
    return;
  }

  let handleCrawl;
  let recordScrapeMock;
  let crawlMock;

  // Register mocks BEFORE importing serve-handlers.mjs so mock.module can
  // intercept its static imports at load time.
  before(async () => {
    // validateUrl is stubbed because the real one does a DNS lookup — this test
    // asserts on metrics bookkeeping, and a live resolver would make it fail on
    // a machine with no network rather than on a real defect.

    // Read the REAL redaction helpers BEFORE the mock replaces ssrf.mjs. Mocking a
    // module stubs EVERY export for EVERY importer, and the un-overridden default
    // returns undefined — formatCliError then calls .replace on it, so every CLI
    // error path dies with `str.replace is not a function` instead of reporting the
    // error under test. Same defect T43 fixed in integration-scrape.test.mjs.
    const { redactUrlsInText, stripUrlCredentials } = await import('../lib/ssrf.mjs');
    await mockLib('ssrf.mjs', {
      redactUrlsInText,
      stripUrlCredentials,
      validateUrl: mock.fn(async () => true),
      validateFinalUrl: mock.fn(async () => true),
      validateRedirectUrl: mock.fn(async () => true),
      ssrfBlockedError: mock.fn((u) => `URL blocked by SSRF protection — ${u}`),
    });

    recordScrapeMock = mock.fn();
    // Derived surface, not a hand-written one: this file supplied 2 of
    // metrics.mjs's exports, and serve-handlers.mjs imports more, so the
    // missing names were a load-time SyntaxError — the file could not start,
    // let alone run.
    await mockLib('metrics.mjs', { recordScrape: recordScrapeMock });

    crawlMock = mock.fn();
    await mockLib('crawl.mjs', {
      normalizeCrawlParams: mock.fn(() => ({
        depth: 1,
        maxPages: 10,
        delay: 0,
        throttle: 0,
        maxConcurrent: 3,
        checkRobots: undefined,
      })),
      crawl: crawlMock,
    });
  });

  before(async () => {
    // Dynamic import after mocks are registered so mock.module intercepts
    // serve-handlers.mjs's static imports at load time.
    //
    // why handleCrawl and not serve.mjs: this file used to read
    // `serve.handleRequest`, which serve.mjs does not export — the load-time
    // SyntaxError above masked it, so the mistake was invisible for as long as
    // the mock stayed partial. handleCrawl is the function under test and it is
    // exported, so no production change is needed to reach it.
    ({ handleCrawl } = await import('../lib/serve-handlers.mjs'));
  });

  it('records ok on successful crawl', async () => {
    crawlMock.mock.mockImplementation(async function* () {
      yield { url: 'https://example.com/page', title: 'Test Page' };
    });
    recordScrapeMock.mock.resetCalls();

    const req = createMockReq('/crawl?url=https://example.com');
    const res = createMockRes();
    await handleCrawl(req, res);

    assert.equal(recordScrapeMock.mock.callCount(), 1);
    assert.equal(recordScrapeMock.mock.calls[0].arguments[0], 'ok');
  });

  it('records error on failed crawl', async () => {
    crawlMock.mock.mockImplementation(async function* () {
      yield; // satisfy require-yield; error is thrown on first iteration
      throw new Error('crawl failed');
    });
    recordScrapeMock.mock.resetCalls();

    const req = createMockReq('/crawl?url=https://example.com');
    const res = createMockRes();
    await handleCrawl(req, res);

    assert.equal(recordScrapeMock.mock.callCount(), 1);
    assert.equal(recordScrapeMock.mock.calls[0].arguments[0], 'error');
  });
});
