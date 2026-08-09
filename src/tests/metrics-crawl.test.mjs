// SPDX-License-Identifier: MIT
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';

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

  let handleRequest;
  let recordScrapeMock;
  let crawlMock;

  // Register mocks BEFORE importing serve.mjs so mock.module can intercept
  // the static imports in serve.mjs at load time.
  before(() => {
    recordScrapeMock = mock.fn();
    mock.module('../lib/metrics.mjs', {
      exports: { recordScrape: recordScrapeMock, handleMetricsResponse: mock.fn() },
    });

    crawlMock = mock.fn();
    mock.module('../lib/crawl.mjs', {
      exports: {
        normalizeCrawlParams: mock.fn(() => ({
          depth: 1,
          maxPages: 10,
          delay: 0,
          throttle: 0,
          maxConcurrent: 3,
          checkRobots: undefined,
        })),
        crawl: crawlMock,
      },
    });
  });

  before(async () => {
    // Dynamic import after mocks are registered so mock.module intercepts
    // serve.mjs's static imports at load time.
    const serve = await import('../serve.mjs');
    handleRequest = serve.handleRequest;
  });

  it('records ok on successful crawl', async () => {
    crawlMock.mock.mockImplementation(async function* () {
      yield { url: 'https://example.com/page', title: 'Test Page' };
    });
    recordScrapeMock.mock.resetCalls();

    const req = createMockReq('/crawl?url=https://example.com');
    const res = createMockRes();
    await handleRequest(req, res);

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
    await handleRequest(req, res);

    assert.equal(recordScrapeMock.mock.callCount(), 1);
    assert.equal(recordScrapeMock.mock.calls[0].arguments[0], 'error');
  });
});
