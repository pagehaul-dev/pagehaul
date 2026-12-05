// SPDX-License-Identifier: MIT
// Behavioral test for crawl.mjs WAF-challenge skip (SEC-AUDIT fix).
// A page whose body matches a WAF signature must be skipped BEFORE link extraction:
// it is not yielded to consumers and its links never enter the frontier.
// Uses the _autoEscalate injection seam so no network is touched.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { crawl } from '../lib/crawl.mjs';

const WAF_HTML =
  '<!doctype html><html><body><div id="cf-browser-verification"></div></body></html>';
const OK_HTML = '<!doctype html><html><body><a href="/waf">next</a>real content</body></html>';

function makeFakeFetch() {
  return async (url) => (url.endsWith('/waf') ? WAF_HTML : OK_HTML);
}

describe('crawl WAF-challenge skip', () => {
  it('does not yield a WAF-challenge page and does not follow its links', async () => {
    const logs = [];
    const yielded = [];
    for await (const page of crawl('https://example.com/', {
      _autoEscalate: makeFakeFetch(),
      checkRobots: false,
      maxDepth: 2,
      maxPages: 10,
      log: (m) => logs.push(m),
    })) {
      yielded.push(page.url);
    }
    assert.deepEqual(yielded, ['https://example.com/'], 'only the real page should be yielded');
    assert.ok(
      logs.some((m) => /WAF challenge page/.test(m)),
      `expected a WAF-skip log line, got: ${logs.join(' | ')}`,
    );
  });

  it('still crawls a non-WAF page that links to a WAF page', async () => {
    const yielded = [];
    for await (const page of crawl('https://example.com/', {
      _autoEscalate: makeFakeFetch(),
      checkRobots: false,
      maxDepth: 2,
      maxPages: 10,
      log: () => {},
    })) {
      yielded.push(page.url);
    }
    assert.ok(yielded.includes('https://example.com/'));
    assert.ok(!yielded.some((u) => u.endsWith('/waf')), 'WAF page must not be yielded');
  });
});
