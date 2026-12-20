// SPDX-License-Identifier: MIT
// INC-17: extract.mjs `fetchAndExtract()` calls `setCache(url, html)` at line 208
// BEFORE `detectWaf(html)` at line 210. WAF-challenge HTML gets cached, then
// subsequent calls for the same URL serve the challenge page from cache instead
// of refetching. Fix: run the WAF gate before setCache, and never cache
// WAF-challenge HTML.
// Pin: mock fetchLight to return WAF-challenge HTML, assert fetchAndExtract throws
// CONTENT_BLOCKED and nothing is cached.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
import { clearCache, getCached } from '../lib/cache.mjs';

let fetchAndExtract;
let _lightCallCount = 0;

const _wafHtml = '<html><body>Just a moment...</body></html>';
const _fetchLight = async () => {
  _lightCallCount++;
  return _wafHtml;
};
const _fetchUltraLight = async () => {
  return _wafHtml;
};

if (hasMockModule) {
  await mockLib('fetch.mjs', {
    fetchLight: (...a) => _fetchLight(...a),
    fetchUltraLight: (...a) => _fetchUltraLight(...a),
  });
  ({ fetchAndExtract } = await import('../lib/extract.mjs'));
}

const URL = 'https://waf-before-cache.example.com/challenge';

describe('INC-17: WAF gate before cache — challenge HTML never cached', () => {
  beforeEach(() => {
    if (!hasMockModule) return;
    clearCache();
    _lightCallCount = 0;
  });

  it('fetchAndExtract throws CONTENT_BLOCKED on WAF challenge', async () => {
    if (!hasMockModule) return;
    await assert.rejects(
      () => fetchAndExtract(URL, 'title=h1', { timeout: 5000 }),
      (err) => {
        assert.equal(err.code, 'CONTENT_BLOCKED', 'error code must be CONTENT_BLOCKED');
        return true;
      },
      'WAF-challenge HTML must throw CONTENT_BLOCKED',
    );
  });

  it('WAF-challenge HTML is not cached', async () => {
    if (!hasMockModule) return;
    try {
      await fetchAndExtract(URL, 'title=h1', { timeout: 5000 });
    } catch {
      // expected — CONTENT_BLOCKED thrown
    }
    assert.equal(getCached(URL), null, 'WAF-challenge HTML must not be stored in cache');
  });

  it('a second call refetches instead of serving cached challenge', async () => {
    if (!hasMockModule) return;
    try {
      await fetchAndExtract(URL, 'title=h1', { timeout: 5000 });
    } catch {
      // expected
    }
    try {
      await fetchAndExtract(URL, 'title=h1', { timeout: 5000 });
    } catch {
      // expected
    }
    assert.equal(_lightCallCount, 2, 'each call must refetch — nothing served from cache');
  });
});
