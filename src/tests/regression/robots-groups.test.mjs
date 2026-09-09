// SPDX-License-Identifier: MIT
// ─── RFC 9309 robots.txt User-agent group scoping ───────────────────────────
// Regression: parser merged ALL groups into flat pool — cross-group rules
// competed and the longer-pattern-wins heuristic gave wrong results.
// RFC 9309 §2.2.2: consecutive User-agent lines form one group; only the
// matching group's rules apply.
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// Mock ssrf.mjs to avoid DNS — same pattern as cache-robots.test.mjs
import { hasMockModule } from '../helpers/skip-no-mock-module.mjs';
let fetchRobotsTxt, isAllowed;
if (hasMockModule) {
  mock.module('../../lib/ssrf.mjs', {
    exports: {
      validateUrl: async () => true,
      validateFinalUrl: async () => true,
      redactUrl: (url) => url,
    },
  });
  {
    const mod = await import('../../lib/robots.mjs');
    fetchRobotsTxt = mod.fetchRobotsTxt;
    isAllowed = mod.isAllowed;
  }
}

// ─── Fixtures ───────────────────────────────────────────────────────────────

// Google-style: Twitterbot gets Allow: /search; * gets Disallow: /search
const GOOGLE_SHAPE = `User-agent: Twitterbot
Allow: /search

User-agent: *
Disallow: /search
Allow: /info`;

// pagehaul-specific group wins over *
const PAGEHAUL_SPECIFIC = `User-agent: pagehaul
Allow: /docs/*
Disallow: /admin

User-agent: *
Disallow: /docs/*
Allow: /admin`;

// No pagehaul group — falls back to *
const WILDCARD_ONLY = `User-agent: *
Disallow: /groups
Allow: /public`;

// Rules before any User-agent line → implicit * group
const IMPLICIT_STAR = `Disallow: /secret
User-agent: Googlebot
Allow: /secret`;

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('RFC 9309 group scoping', () => {
  it('fetchRobotsTxt returns groups array', async () => {
    if (!hasMockModule) return;
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => GOOGLE_SHAPE,
    });
    const rules = await fetchRobotsTxt('https://example.com/robots.txt');
    assert.ok(Array.isArray(rules.groups), 'rules must have groups array');
    assert.ok(rules.groups.length >= 2, 'Google-shape has 2 groups');
  });

  it('flat disallow/allow contain ONLY the * group rules', async () => {
    if (!hasMockModule) return;
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => GOOGLE_SHAPE,
    });
    const rules = await fetchRobotsTxt('https://example.com/robots.txt');
    // * group: Disallow: /search, Allow: /info
    assert.ok(rules.disallow.includes('/search'), 'flat disallow has /search from * group');
    assert.ok(rules.allow.includes('/info'), 'flat allow has /info from * group');
    // Twitterbot group: Allow: /search — must NOT appear in flat arrays
    assert.ok(
      !rules.allow.includes('/search'),
      'flat allow must NOT contain cross-group rules (Twitterbot Allow: /search)',
    );
  });

  it('blocks cross-group leak: Twitterbot Allow /search does NOT override * Disallow /search', () => {
    if (!hasMockModule) return;
    // Manually constructed rules matching Google-shape parsing
    const rules = {
      groups: [
        { agents: ['twitterbot'], allow: ['/search'], disallow: [] },
        { agents: ['*'], allow: ['/info'], disallow: ['/search'] },
      ],
      disallow: ['/search'],
      allow: ['/info'],
      sitemap: null,
    };
    // pagehaul falls into * group — /search is disallowed
    assert.equal(isAllowed('https://example.com/search', rules), false);
    // /info is explicitly allowed
    assert.equal(isAllowed('https://example.com/info', rules), true);
  });

  it('pagehaul group wins over * when present', () => {
    if (!hasMockModule) return;
    const rules = {
      groups: [
        { agents: ['pagehaul'], allow: ['/docs/*'], disallow: ['/admin'] },
        { agents: ['*'], allow: ['/admin'], disallow: ['/docs/*'] },
      ],
      disallow: ['/docs/*'],
      allow: ['/admin'],
      sitemap: null,
    };
    // pagehaul group: Allow /docs/* → /docs/api.html is allowed
    assert.equal(isAllowed('https://example.com/docs/api.html', rules), true);
    // pagehaul group: Disallow /admin → /admin is blocked
    assert.equal(isAllowed('https://example.com/admin', rules), false);
  });

  it('falls back to * group when no pagehaul group exists', () => {
    if (!hasMockModule) return;
    const rules = {
      groups: [{ agents: ['*'], allow: [], disallow: ['/groups'] }],
      disallow: ['/groups'],
      allow: [],
      sitemap: null,
    };
    assert.equal(isAllowed('https://example.com/groups', rules), false);
    assert.equal(isAllowed('https://example.com/page', rules), true);
  });

  it('rules before first User-agent belong to implicit * group', async () => {
    if (!hasMockModule) return;
    globalThis.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => IMPLICIT_STAR,
    });
    const rules = await fetchRobotsTxt('https://example.com/robots.txt');
    // /secret disallowed by implicit * group; Googlebot Allow doesn't apply to pagehaul
    assert.equal(isAllowed('https://example.com/secret', rules), false);
  });
});
