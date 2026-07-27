// SPDX-License-Identifier: MIT
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { getCacheKey, normalizeUrl } from '../lib/cache.mjs';

// SEC-AUDIT: mock validateUrl to bypass DNS resolution — prevents flaky tests
// (robots.mjs:61 calls validateUrl which does real DNS; DNS cache poisoning
// between tests causes intermittent failures within 500ms windows)
mock.module('../lib/ssrf.mjs', {
  exports: {
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    redactUrl: (url) => url,
  },
});

import { fetchRobotsTxt, isAllowed } from '../lib/robots.mjs';

// ─── Cache ──────────────────────────────────────────────────────────────────

describe('getCacheKey', () => {
  it('produces deterministic keys', () => {
    const key1 = getCacheKey('https://example.com', 'auto', 'markdown');
    const key2 = getCacheKey('https://example.com', 'auto', 'markdown');
    assert.equal(key1, key2);
  });

  it('produces different keys for different tiers', () => {
    const light = getCacheKey('https://example.com', 'light', 'markdown');
    const heavy = getCacheKey('https://example.com', 'heavy', 'markdown');
    assert.notEqual(light, heavy);
  });

  it('produces different keys for different formats', () => {
    const md = getCacheKey('https://example.com', 'auto', 'markdown');
    const json = getCacheKey('https://example.com', 'auto', 'json');
    assert.notEqual(md, json);
  });

  it('truncates to 64 characters', () => {
    const longUrl = 'https://example.com/' + 'a'.repeat(200);
    const key = getCacheKey(longUrl, 'auto', 'markdown');
    assert.ok(key.length <= 64, `Key length ${key.length} exceeds 64 chars`);
  });
});

// ─── URL Normalization ───────────────────────────────────────────────────────

describe('normalizeUrl', () => {
  it('strips trailing slash', () => {
    assert.equal(normalizeUrl('https://example.com/path/'), 'https://example.com/path');
  });

  it('strips fragment', () => {
    assert.equal(normalizeUrl('https://example.com/path#section'), 'https://example.com/path');
  });

  it('sorts query params', () => {
    assert.equal(normalizeUrl('https://example.com/?b=2&a=1'), 'https://example.com/?a=1&b=2');
  });

  it('removes www prefix', () => {
    assert.equal(normalizeUrl('https://www.example.com/'), 'https://example.com');
  });

  it('lowercases hostname', () => {
    assert.equal(normalizeUrl('https://EXAMPLE.COM/'), 'https://example.com');
  });

  it('strips trailing question mark', () => {
    assert.equal(normalizeUrl('https://example.com/path?'), 'https://example.com/path');
  });

  it('produces same key for equivalent URLs', () => {
    const a = normalizeUrl('https://www.Example.com/path/?b=2&a=1#frag');
    const b = normalizeUrl('https://example.com/path/?a=1&b=2');
    assert.equal(a, b);
  });

  it('returns original on invalid URL', () => {
    assert.equal(normalizeUrl('not-a-url'), 'not-a-url');
  });
});

// ─── Robots ──────────────────────────────────────────────────────────────────

describe('fetchRobotsTxt', () => {
  it('parses robots.txt content', async () => {
    // why: mock fetch to avoid network dependency — tests parsing logic, not network
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => 'User-agent: *\nDisallow: /admin\nDisallow: /private\nAllow: /public',
    });
    const rules = await fetchRobotsTxt('https://example.com/robots.txt');
    assert.ok(Array.isArray(rules.disallow));
    assert.ok(rules.disallow.length > 0);
    assert.ok(rules.disallow.some((r) => r.includes('/admin')));
  });

  it('returns empty rules for domains without robots.txt', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const rules = await fetchRobotsTxt('https://no-robots.example.net/robots.txt');
    assert.deepEqual(rules.disallow, []);
    assert.deepEqual(rules.allow, []);
    assert.equal(rules.sitemap, null);
  });

  it('caches by domain', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => 'User-agent: *\nDisallow: /search',
    });
    const a = await fetchRobotsTxt('https://www.google.com/search');
    const b = await fetchRobotsTxt('https://www.google.com/images');
    assert.strictEqual(a, b, 'Should return cached result for same domain');
  });
});

describe('isAllowed', () => {
  it('allows all when no rules', () => {
    assert.ok(isAllowed('https://example.com/page', { disallow: [], allow: [], sitemap: null }));
  });

  it('allows URL not matching any disallow', () => {
    assert.ok(
      isAllowed('https://example.com/about', {
        disallow: ['/admin', '/private'],
        allow: [],
        sitemap: null,
      }),
    );
  });

  it('blocks URL matching disallow', () => {
    assert.ok(
      !isAllowed('https://example.com/admin', { disallow: ['/admin'], allow: [], sitemap: null }),
    );
  });

  it('allow overrides disallow for same prefix', () => {
    assert.ok(
      isAllowed('https://example.com/admin/public', {
        disallow: ['/admin'],
        allow: ['/admin/public'],
        sitemap: null,
      }),
    );
  });

  it('blocks sub-paths of disallow', () => {
    assert.ok(
      !isAllowed('https://example.com/admin/settings', {
        disallow: ['/admin'],
        allow: [],
        sitemap: null,
      }),
    );
  });
});
