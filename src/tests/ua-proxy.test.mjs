// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { randomUA } from '../lib/ua.mjs';
import { loadProxyList, createRotator, redactProxy } from '../lib/proxy.mjs';

// ─── UA Rotation ─────────────────────────────────────────────────────────────

describe('randomUA', () => {
  it('returns a non-empty string containing a browser identifier', () => {
    const ua = randomUA();
    assert.ok(typeof ua === 'string' && ua.length > 20, `Unexpected UA: ${ua}`);
  });

  it('returns different UAs across calls (statistical)', () => {
    const results = new Set(Array.from({ length: 20 }, () => randomUA()));
    assert.ok(results.size > 1, 'Expected at least 2 different UAs in 20 calls');
  });
});

// ─── Proxy Rotation ──────────────────────────────────────────────────────────

describe('loadProxyList', () => {
  it('parses comma-separated proxies', () => {
    const { urls } = loadProxyList('http://p1:8080,http://p2:8080');
    assert.deepEqual(urls, ['http://p1:8080', 'http://p2:8080']);
  });

  it('filters comments and empty lines from file', () => {
    const tmp = path.join(process.cwd(), `.test-proxies-${process.pid}.txt`);
    try {
      fs.writeFileSync(tmp, 'http://p1:8080\n# comment\n\nhttp://p2:8080');
      const { urls } = loadProxyList(tmp);
      assert.deepEqual(urls, ['http://p1:8080', 'http://p2:8080']);
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore cleanup error */
      }
    }
  });

  it('returns empty for null/undefined', () => {
    assert.deepEqual(loadProxyList(null).urls, []);
    assert.deepEqual(loadProxyList(undefined).urls, []);
  });

  it('returns empty for empty string', () => {
    assert.deepEqual(loadProxyList('').urls, []);
  });
});

describe('createRotator', () => {
  it('round-robins through proxies', () => {
    const rot = createRotator(['http://a', 'http://b', 'http://c']);
    assert.equal(rot.count, 3);
    assert.equal(rot.next(), 'http://a');
    assert.equal(rot.next(), 'http://b');
    assert.equal(rot.next(), 'http://c');
    assert.equal(rot.next(), 'http://a');
  });

  it('returns null for empty list', () => {
    const rot = createRotator([]);
    assert.equal(rot.count, 0);
    assert.equal(rot.next(), null);
  });

  it('returns null for null input', () => {
    const rot = createRotator(null);
    assert.equal(rot.count, 0);
    assert.equal(rot.next(), null);
  });
});

describe('redactProxy', () => {
  it('redacts credentials from proxy URL', () => {
    assert.equal(redactProxy('http://user:pass@host:8080'), 'http://***:***@host:8080/');
  });

  it('returns URL unchanged when no credentials', () => {
    assert.equal(redactProxy('http://host:8080'), 'http://host:8080');
  });

  it('returns "none" for null/undefined', () => {
    assert.equal(redactProxy(null), 'none');
    assert.equal(redactProxy(undefined), 'none');
  });

  it('returns "[invalid proxy URL]" for malformed URL', () => {
    assert.equal(redactProxy('not-a-url'), '[invalid proxy URL]');
  });

  it('redacts both fields when username is empty but password exists', () => {
    assert.equal(redactProxy('http://:pass@host:8080'), 'http://***:***@host:8080/');
  });
});
