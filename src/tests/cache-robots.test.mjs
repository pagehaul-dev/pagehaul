// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUrl } from '../lib/cache.mjs';

// SEC-AUDIT: mock validateUrl to bypass DNS resolution — prevents flaky tests
// (robots.mjs:61 calls validateUrl which does real DNS; DNS cache poisoning
// between tests causes intermittent failures within 500ms windows)
import { hasMockModule } from './helpers/skip-no-mock-module.mjs';
import { mockLib } from './helpers/module-mock.mjs';

let fetchRobotsTxt, isAllowed;
if (hasMockModule) {
  await mockLib('ssrf.mjs', {
    validateUrl: async () => true,
    validateFinalUrl: async () => true,
    redactUrl: (url) => url,
    resolveAndPin: async () => ({ ok: true, ip: null }),
    assertProxyUrlSafe: async () => undefined,
  });

  {
    const mod = await import('../lib/robots.mjs');
    fetchRobotsTxt = mod.fetchRobotsTxt;
    isAllowed = mod.isAllowed;
  }
}

// ─── Cache ──────────────────────────────────────────────────────────────────

// ─── URL Normalization ───────────────────────────────────────────────────────

describe('normalizeUrl', () => {
  it('strips trailing slash', () => {
    if (!hasMockModule) return;
    assert.equal(normalizeUrl('https://example.com/path/'), 'https://example.com/path');
  });

  it('strips fragment', () => {
    if (!hasMockModule) return;
    assert.equal(normalizeUrl('https://example.com/path#section'), 'https://example.com/path');
  });

  it('sorts query params', () => {
    if (!hasMockModule) return;
    assert.equal(normalizeUrl('https://example.com/?b=2&a=1'), 'https://example.com/?a=1&b=2');
  });

  it('removes www prefix', () => {
    if (!hasMockModule) return;
    assert.equal(normalizeUrl('https://www.example.com/'), 'https://example.com');
  });

  it('lowercases hostname', () => {
    if (!hasMockModule) return;
    assert.equal(normalizeUrl('https://EXAMPLE.COM/'), 'https://example.com');
  });

  it('strips trailing question mark', () => {
    if (!hasMockModule) return;
    assert.equal(normalizeUrl('https://example.com/path?'), 'https://example.com/path');
  });

  it('produces same key for equivalent URLs', () => {
    if (!hasMockModule) return;
    const a = normalizeUrl('https://www.Example.com/path/?b=2&a=1#frag');
    const b = normalizeUrl('https://example.com/path/?a=1&b=2');
    assert.equal(a, b);
  });

  it('returns original on invalid URL', () => {
    if (!hasMockModule) return;
    assert.equal(normalizeUrl('not-a-url'), 'not-a-url');
  });
});

// ─── Robots ──────────────────────────────────────────────────────────────────

describe('fetchRobotsTxt', () => {
  it('parses robots.txt content', async () => {
    if (!hasMockModule) return;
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
    if (!hasMockModule) return;
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const rules = await fetchRobotsTxt('https://no-robots.example.net/robots.txt');
    assert.deepEqual(rules.disallow, []);
    assert.deepEqual(rules.allow, []);
    assert.equal(rules.sitemap, null);
  });

  it('caches by domain', async () => {
    if (!hasMockModule) return;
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
    if (!hasMockModule) return;
    assert.ok(isAllowed('https://example.com/page', { disallow: [], allow: [], sitemap: null }));
  });

  it('allows URL not matching any disallow', () => {
    if (!hasMockModule) return;
    assert.ok(
      isAllowed('https://example.com/about', {
        disallow: ['/admin', '/private'],
        allow: [],
        sitemap: null,
      }),
    );
  });

  it('blocks URL matching disallow', () => {
    if (!hasMockModule) return;
    assert.ok(
      !isAllowed('https://example.com/admin', { disallow: ['/admin'], allow: [], sitemap: null }),
    );
  });

  it('allow overrides disallow for same prefix', () => {
    if (!hasMockModule) return;
    assert.ok(
      isAllowed('https://example.com/admin/public', {
        disallow: ['/admin'],
        allow: ['/admin/public'],
        sitemap: null,
      }),
    );
  });

  it('blocks sub-paths of disallow', () => {
    if (!hasMockModule) return;
    assert.ok(
      !isAllowed('https://example.com/admin/settings', {
        disallow: ['/admin'],
        allow: [],
        sitemap: null,
      }),
    );
  });
});
