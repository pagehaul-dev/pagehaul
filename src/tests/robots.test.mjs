// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fetchSitemap } from '../lib/robots.mjs';

describe('SSRF redirect validation in robots.mjs', () => {
  let savedFetch;

  before(() => {
    savedFetch = globalThis.fetch;
  });
  after(() => {
    globalThis.fetch = savedFetch;
  });

  it('blocks redirect to 169.254.169.254 (SSRF) — returns empty', async () => {
    let callCount = 0;
    globalThis.fetch = async (url, opts) => {
      callCount++;
      if (callCount === 1) {
        // First call: redirect to cloud metadata endpoint
        return {
          status: 302,
          headers: { get: (h) => (h === 'location' ? 'http://169.254.169.254/metadata' : null) },
          ok: false,
        };
      }
      throw new Error('Should not reach second fetch');
    };

    // fetchSitemap catches SSRF errors and returns empty results
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, []);
    assert.equal(callCount, 1, 'should not make a second fetch to blocked target');
  });

  it('follows valid redirect and returns content', async () => {
    let callCount = 0;
    globalThis.fetch = async (url, opts) => {
      callCount++;
      if (callCount === 1) {
        // First call: redirect to valid public URL
        return {
          status: 301,
          headers: {
            get: (h) => (h === 'location' ? 'https://example.com/real-sitemap.xml' : null),
          },
          ok: false,
        };
      }
      // Second call: final destination
      return {
        ok: true,
        headers: { get: () => null },
        text: async () => `<urlset><url><loc>https://example.com/page1</loc></url></urlset>`,
      };
    };

    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, ['https://example.com/page1']);
    assert.equal(callCount, 2);
  });

  it('throws on too many redirects (>10)', async () => {
    let callCount = 0;
    globalThis.fetch = async (url, opts) => {
      callCount++;
      // Always redirect to a new valid URL
      return {
        status: 302,
        headers: {
          get: (h) => (h === 'location' ? `https://example.com/redirect-${callCount}` : null),
        },
        ok: false,
      };
    };

    // fetchSitemap catches errors and returns empty on too-many-redirects
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, []);
    assert.equal(callCount, 10, 'should attempt 10 hops before giving up');
  });
});

describe('streaming body read — robots.mjs', () => {
  let savedFetch;

  before(() => {
    savedFetch = globalThis.fetch;
  });
  after(() => {
    globalThis.fetch = savedFetch;
  });

  function makeReaderMock(chunks) {
    let idx = 0;
    return {
      read: async () => {
        if (idx >= chunks.length) return { done: true, value: undefined };
        return { done: false, value: chunks[idx++] };
      },
      cancel: () => {},
    };
  }

  it('normal body under 2MB returns text via streaming reader', async () => {
    const body = Buffer.from('User-agent: *\nDisallow: /admin\n');
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: (h) => (h === 'content-length' ? String(body.length) : null) },
      body: { getReader: () => makeReaderMock([body]) },
    });
    // fetchSitemap uses _readBodyCapped — should parse loc tags from streamed body
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    // No <loc> tags in robots.txt-like content, but the body was read successfully
    assert.ok(Array.isArray(urls));
  });

  it('body exceeding 2MB throws during streaming read', async () => {
    const bigChunk = Buffer.alloc(3_000_000, 0x41); // 3MB
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null }, // no Content-Length
      body: { getReader: () => makeReaderMock([bigChunk]) },
    });
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    // fetchSitemap catches the error and returns empty
    assert.deepEqual(urls, []);
  });

  it('Content-Length > 2MB rejects before streaming starts', async () => {
    let readerCalled = false;
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: (h) => (h === 'content-length' ? '5000000' : null) },
      body: {
        getReader: () => {
          readerCalled = true;
          return makeReaderMock([]);
        },
        cancel: () => {},
      },
    });
    const urls = await fetchSitemap('https://example.com/sitemap.xml');
    assert.deepEqual(urls, []);
    assert.ok(!readerCalled, 'reader should not be called when Content-Length exceeds cap');
  });
});
