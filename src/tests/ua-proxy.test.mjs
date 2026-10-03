// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { randomUA } from '../lib/ua.mjs';
import { loadProxyList, createRotator, redactProxy } from '../lib/proxy.mjs';
import { redactUrl, redactUrlsInText } from '../lib/ssrf.mjs';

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

  it('strips query secrets even when there are no credentials', () => {
    // why this replaced "returns URL unchanged when no credentials": that test
    // PINNED THE LEAK. Its name asserted the bypass as intended behaviour — a
    // credential-free proxy used to skip redaction entirely and come back
    // verbatim, query string and all. Normalising through `new URL` also means
    // the no-credential path now agrees with the credentialed one.
    assert.equal(redactProxy('http://host:8080'), 'http://host:8080/');
    assert.equal(redactProxy('http://host:8080?token=SECRET'), 'http://host:8080/');
    // non-special schemes keep an empty path as-is — no trailing slash is added
    assert.equal(redactProxy('socks5://host:1080#access_token=SECRET'), 'socks5://host:1080');
  });

  it('never emits a query string or fragment, on any redaction helper', () => {
    // why a FAMILY loop and not a redactProxy-only case: redactProxy drifted
    // precisely by being the one helper in the family not held to the shared
    // rule. `redactUrl` (ssrf.mjs) has always cleared search and hash; this one
    // never did, and nothing asserted they agreed. Pin the rule, loop the
    // implementations that must satisfy it — a fix that only pins the reported
    // call-site lets the sibling drift again, which is how this shipped.
    const IMPLS = [
      ['redactProxy', redactProxy],
      ['redactUrl', redactUrl],
      ['redactUrlsInText', redactUrlsInText],
    ];
    const INPUTS = [
      'http://user:pass@host:8080?token=SECRET&api_key=AKIA',
      'http://host:8080?token=SECRET',
      'socks5://host:1080#access_token=SECRET',
      'https://host/path?sig=SECRET#frag=SECRET',
    ];
    for (const [name, fn] of IMPLS) {
      for (const input of INPUTS) {
        const out = fn(input);
        assert.ok(
          !out.includes('SECRET') && !out.includes('AKIA'),
          `${name} leaked a secret: ${input} -> ${out}`,
        );
      }
    }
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
