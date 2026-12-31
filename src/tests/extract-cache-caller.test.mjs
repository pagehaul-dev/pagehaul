// SPDX-License-Identifier: MIT
// The cache module has thorough coverage in cache.test.mjs. What it never had is
// coverage of its ONE caller.
//
// why this file exists: `git log -S getCached` returns zero commits for
// scrape.mjs, lib/scrape.mjs, cli-handlers.mjs and dispatch.mjs. Nothing in the
// scrape path has ever consulted the cache. Six assertions claimed otherwise —
// they asserted runScrape returned 'CACHED_CONTENT' and that setCache was called
// once per scrape — and they were deleted, because the behavior they named does
// not exist to be covered.
//
// Deleting them exposed the real gap: fetchAndExtract is the cache's only caller,
// and every suite that referenced fetchAndExtract MOCKED it (mcp-happy,
// scrape-dispatch, serve-handlers). So `cache.test.mjs` proved the cache works
// and no test proved anything uses it. Delete the getCached line in extract.mjs
// and the whole suite stays green — the LRU silently stops doing its job and
// nothing observes it.
//
// These pins import the real modules. fetch.mjs is mocked (network), cache.mjs is
// NOT — that is the point.

import { describe, it, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let fetchAndExtract, clearCache, getCached;
const _fetchLight = mock.fn(async () => '<html><h1>Real Page</h1><p>Body text here</p></html>');
const _fetchUltraLight = mock.fn(async () => '<html><h1>Ultra</h1></html>');

if (hasMockModule) {
  // why plain delegating functions, not mock.fn handles: mock.module re-wraps
  // what it is given, so a handle passed inline is not the object the product
  // ends up calling — .mock is missing on it. Every other suite in this repo
  // delegates for the same reason; the counters live on the binding, not the
  // export.
  await mockLib('fetch.mjs', {
    fetchLight: (...a) => _fetchLight(...a),
    fetchUltraLight: (...a) => _fetchUltraLight(...a),
  });

  ({ clearCache, getCached } = await import('../lib/cache.mjs'));
  ({ fetchAndExtract } = await import('../lib/extract.mjs'));
}

const URL_A = 'https://cache-caller-pin.example.com/a';

describe("fetchAndExtract is the cache's only caller", () => {
  beforeEach(() => {
    if (!hasMockModule) return;
    clearCache();
    _fetchLight.mock.resetCalls();
    _fetchUltraLight.mock.resetCalls();
  });

  // why: the contract is that a second call for the same URL does NOT refetch.
  // Asserting it from the fetch side (callCount) rather than the cache side
  // (getCached returns X) is deliberate — the caller could satisfy the latter
  // while still fetching, and that is the regression worth catching.
  it('a repeated extract does not refetch the URL', async () => {
    if (!hasMockModule) return;
    const spec = 'title=h1';
    const first = await fetchAndExtract(URL_A, spec, { timeout: 5000 });
    assert.equal(_fetchLight.mock.callCount(), 1, 'first call must fetch');
    assert.ok(first, 'first call must return a result');

    const second = await fetchAndExtract(URL_A, spec, { timeout: 5000 });
    assert.equal(_fetchLight.mock.callCount(), 1, 'second call must be served from cache');
    assert.deepEqual(
      second.fields ?? second,
      first.fields ?? first,
      'cached result must match the first fetch',
    );
  });

  // The family rule: the sibling direction. If only the read is pinned, a
  // deleted setCache turns the second call into a silent refetch that still
  // returns correct output — green, and the cache now grows to zero entries.
  it('the fetched HTML is written to the cache', async () => {
    if (!hasMockModule) return;
    assert.equal(getCached(URL_A), null, 'starts empty');
    await fetchAndExtract(URL_A, 'title=h1', { timeout: 5000 });
    const stored = getCached(URL_A);
    assert.ok(
      stored !== null && stored.includes('Real Page'),
      `fetchAndExtract must store the fetched HTML, got ${JSON.stringify(stored)}`,
    );
  });

  // A cache keyed on something unstable would pass the two pins above on a single
  // URL and miss on the second, which is the common way a cache quietly stops
  // being a cache. Two distinct URLs must both miss.
  it('distinct URLs are cached independently', async () => {
    if (!hasMockModule) return;
    const urlB = 'https://cache-caller-pin.example.com/b';
    await fetchAndExtract(URL_A, 'title=h1', { timeout: 5000 });
    await fetchAndExtract(urlB, 'title=h1', { timeout: 5000 });
    assert.equal(
      _fetchLight.mock.callCount(),
      2,
      "a different URL must not hit the first URL's entry",
    );
  });

  // PR-E2: cache is skipped when a cookie jar is set — a shared cache would leak
  // user state across multi-user isolation boundaries.
  it('skips cache read and write when _jar is set', async () => {
    if (!hasMockModule) return;
    clearCache();
    assert.equal(getCached(URL_A), null, 'starts empty');
    const jar = new Map();
    await fetchAndExtract(URL_A, 'title=h1', { timeout: 5000, _jar: jar });
    assert.equal(_fetchLight.mock.callCount(), 1, 'must fetch with _jar set (no cache read)');
    // second call with same jar must refetch — no cache write happened
    await fetchAndExtract(URL_A, 'title=h1', { timeout: 5000, _jar: jar });
    assert.equal(_fetchLight.mock.callCount(), 2, 'must refetch with _jar set (no cache write)');
    assert.equal(getCached(URL_A), null, 'nothing was written to cache with _jar');
  });

  // PR-E2: cache is skipped when a proxy is set — proxied content must not be
  // served from a shared cache (exposing one user's proxied content to another).
  it('skips cache read and write when proxy is set', async () => {
    if (!hasMockModule) return;
    clearCache();
    assert.equal(getCached(URL_A), null, 'starts empty');
    await fetchAndExtract(URL_A, 'title=h1', { timeout: 5000, proxy: 'http://proxy.example:8080' });
    assert.equal(_fetchLight.mock.callCount(), 1, 'must fetch with proxy set (no cache read)');
    await fetchAndExtract(URL_A, 'title=h1', { timeout: 5000, proxy: 'http://proxy.example:8080' });
    assert.equal(_fetchLight.mock.callCount(), 2, 'must refetch with proxy set (no cache write)');
    assert.equal(getCached(URL_A), null, 'nothing was written to cache with proxy');
  });
});
