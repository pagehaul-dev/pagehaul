// SPDX-License-Identifier: MIT
// INC-29: extract.mjs `fetchAndExtract()` does not forward `skipThrottle` from its
// opts to `fetchLight`/`fetchUltraLight`. Single-scrape entry points set
// `skipThrottle: true` (throttle only matters for crawl politeness), but extract
// silently drops it, so every extract call throttles unnecessarily.
// Pin: mock fetchLight/fetchUltraLight, capture the opts object passed to them,
// assert skipThrottle is forwarded when set and absent when not.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';
import { clearCache } from '../lib/cache.mjs';

let fetchAndExtract;
const _html = '<html><h1>Real Page</h1><p>Body text here</p></html>';
let _capturedLightOpts = null;
let _capturedUltraOpts = null;
let _lightCallCount = 0;
let _ultraCallCount = 0;

let _fetchLightImpl = async (url, opts) => {
  _lightCallCount++;
  _capturedLightOpts = opts;
  return _html;
};
let _fetchUltraLightImpl = async (url, opts) => {
  _ultraCallCount++;
  _capturedUltraOpts = opts;
  return _html;
};
const _fetchLight = async (url, opts) => _fetchLightImpl(url, opts);
const _fetchUltraLight = async (url, opts) => _fetchUltraLightImpl(url, opts);

if (hasMockModule) {
  await mockLib('fetch.mjs', {
    fetchLight: (...a) => _fetchLight(...a),
    fetchUltraLight: (...a) => _fetchUltraLight(...a),
  });
  ({ fetchAndExtract } = await import('../lib/extract.mjs'));
}

const URL = 'https://skip-throttle.example.com/page';

describe('INC-29: fetchAndExtract forwards skipThrottle to fetch tier', () => {
  beforeEach(() => {
    if (!hasMockModule) return;
    _capturedLightOpts = null;
    _capturedUltraOpts = null;
    _lightCallCount = 0;
    _ultraCallCount = 0;
    clearCache();
    _fetchLightImpl = async (url, opts) => {
      _lightCallCount++;
      _capturedLightOpts = opts;
      return _html;
    };
    _fetchUltraLightImpl = async (url, opts) => {
      _ultraCallCount++;
      _capturedUltraOpts = opts;
      return _html;
    };
  });

  it('skipThrottle: true is forwarded to fetchLight', async () => {
    if (!hasMockModule) return;
    await fetchAndExtract(URL, 'title=h1', { timeout: 5000, skipThrottle: true });
    assert.equal(_lightCallCount, 1, 'fetchLight called once');
    assert.equal(
      _capturedLightOpts.skipThrottle,
      true,
      'skipThrottle: true must be forwarded to fetchLight',
    );
  });

  it('skipThrottle: false is forwarded to fetchLight', async () => {
    if (!hasMockModule) return;
    await fetchAndExtract(URL, 'title=h1', { timeout: 5000, skipThrottle: false });
    assert.equal(
      _capturedLightOpts.skipThrottle,
      false,
      'skipThrottle: false must be forwarded to fetchLight',
    );
  });

  it('skipThrottle absent when not set in opts', async () => {
    if (!hasMockModule) return;
    await fetchAndExtract(URL, 'title=h1', { timeout: 5000 });
    assert.equal(
      _capturedLightOpts.skipThrottle,
      undefined,
      'skipThrottle must be undefined when not set',
    );
  });

  it('skipThrottle forwarded to fetchUltraLight on light-tier fallback', async () => {
    if (!hasMockModule) return;
    _fetchLightImpl = async () => {
      _lightCallCount++;
      throw new Error('light tier down');
    };
    await fetchAndExtract(URL, 'title=h1', { timeout: 5000, skipThrottle: true });
    assert.equal(_lightCallCount, 1, 'fetchLight called once before fallback');
    assert.equal(_ultraCallCount, 1, 'fetchUltraLight called on fallback');
    assert.equal(
      _capturedUltraOpts.skipThrottle,
      true,
      'skipThrottle: true must be forwarded to fetchUltraLight on fallback',
    );
  });

  it('proxy is forwarded to fetchLight', async () => {
    if (!hasMockModule) return;
    const proxy = 'http://proxy.example.com:3128';
    await fetchAndExtract(URL, 'title=h1', { timeout: 5000, proxy });
    assert.equal(_capturedLightOpts.proxy, proxy, 'proxy must be forwarded to fetchLight');
  });

  it('proxy is forwarded to fetchUltraLight on light-tier fallback', async () => {
    if (!hasMockModule) return;
    const proxy = 'http://proxy.example.com:3128';
    _fetchLightImpl = async () => {
      _lightCallCount++;
      throw new Error('light tier down');
    };
    await fetchAndExtract(URL, 'title=h1', { timeout: 5000, proxy });
    assert.equal(
      _capturedUltraOpts.proxy,
      proxy,
      'proxy must be forwarded to fetchUltraLight on fallback',
    );
  });

  it('proxy is undefined when not set in opts', async () => {
    if (!hasMockModule) return;
    await fetchAndExtract(URL, 'title=h1', { timeout: 5000 });
    assert.equal(_capturedLightOpts.proxy, undefined, 'proxy must be undefined when not set');
  });
});
