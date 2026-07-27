// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fetchSitemap } from '../lib/robots.mjs';

const originalFetch = globalThis.fetch;

describe('fetchSitemap', () => {
  let savedFetch;

  before(() => {
    savedFetch = globalThis.fetch;
  });
  after(() => {
    globalThis.fetch = savedFetch;
  });

  it('returns URLs from valid sitemap XML', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () =>
        `<urlset><url><loc>https://example.com/p1</loc></url><url><loc>https://example.com/p2</loc></url></urlset>`,
    });
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, ['https://example.com/p1', 'https://example.com/p2']);
  });

  it('returns empty array on HTTP 404', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, []);
  });

  it('returns empty array on network error', async () => {
    globalThis.fetch = async () => {
      throw new Error('network fail');
    };
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, []);
  });

  it('returns empty array for sitemap with no loc tags', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => `<urlset></urlset>`,
    });
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, []);
  });
});
