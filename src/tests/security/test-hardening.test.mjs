// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateHeader } from '../../lib/ssrf.mjs';
import { extractMetadata } from '../../lib/format.mjs';
import { getCookies, setCookies, throttleRequest, clearCookieJar } from '../../lib/fetch.mjs';
import { getEnvProxy } from '../../lib/proxy.mjs';

describe('security hardening', () => {
  // ─── CRLF Validation ──────────────────────────────────────────────────────

  describe('validateHeader', () => {
    it('rejects CRLF in header value', () => {
      assert.throws(() => validateHeader('X-Test', 'value\r\nX-Injection: true'), /CRLF/);
    });

    it('rejects LF in header value', () => {
      assert.throws(() => validateHeader('X-Test', 'value\nX-Injection: true'), /CRLF/);
    });

    it('rejects CRLF in header name', () => {
      assert.throws(() => validateHeader('X-Test\r\nEvil', 'ok'), /control characters/);
    });

    it('rejects non-ASCII header name', () => {
      assert.throws(() => validateHeader('正常的', 'ok'), /control characters/);
    });

    it('accepts valid header name and value', () => {
      assert.doesNotThrow(() => validateHeader('X-Test', 'normal value'));
    });

    it('accepts header with special chars but no CRLF', () => {
      assert.doesNotThrow(() => validateHeader('X-Custom', 'value with spaces and-dashes'));
    });
  });

  // ─── openGraph / twitterCard Prototype Pollution ───────────────────────────

  describe('openGraph key filtering', () => {
    it('filters __proto__ from openGraph keys', () => {
      const html =
        '<html><head><meta property="og:__proto__" content="polluted"><meta property="og:title" content="Test"></head></html>';
      const meta = extractMetadata(html);
      assert.equal(meta.openGraph.title, 'Test');
      assert.ok(!Object.hasOwn(meta.openGraph, '__proto__'), 'og:__proto__ should not exist');
    });

    it('filters constructor from openGraph keys', () => {
      const html = '<html><head><meta property="og:constructor" content="evil"></head></html>';
      const meta = extractMetadata(html);
      // constructor is inherited — check no own property was set (guard blocks it)
      assert.ok(
        !Object.hasOwn(meta.openGraph, 'constructor'),
        'og:constructor should not be own property',
      );
    });

    it('passes normal openGraph metadata', () => {
      const html = '<html><head><meta property="og:title" content="My Title"></head></html>';
      const meta = extractMetadata(html);
      assert.equal(meta.openGraph.title, 'My Title');
    });
  });

  describe('twitterCard key filtering', () => {
    it('filters __proto__ from twitterCard keys', () => {
      const html =
        '<html><head><meta name="twitter:__proto__" content="polluted"><meta name="twitter:card" content="summary"></head></html>';
      const meta = extractMetadata(html);
      assert.equal(meta.twitterCard.card, 'summary');
      assert.ok(
        !Object.hasOwn(meta.twitterCard, '__proto__'),
        'twitter:__proto__ should not exist',
      );
    });
  });

  // ─── Cookie Jar ────────────────────────────────────────────────────────────

  describe('cookie jar', () => {
    it('stores and retrieves cookies', () => {
      clearCookieJar();
      setCookies('a.com', ['x=1']);
      assert.equal(getCookies('a.com'), 'x=1');
    });

    it('parses multiple Set-Cookie headers', () => {
      clearCookieJar();
      setCookies('b.com', ['y=2; Path=/', 'z=3; Path=/api']);
      const cookies = getCookies('b.com');
      assert.ok(cookies.includes('y=2'), 'first cookie present');
      assert.ok(cookies.includes('z=3'), 'second cookie present');
    });

    it('returns null for unknown domain', () => {
      clearCookieJar();
      assert.equal(getCookies('unknown.com'), null);
    });

    it('clearCookieJar resets all state', () => {
      setCookies('c.com', ['k=v']);
      assert.equal(getCookies('c.com'), 'k=v');
      clearCookieJar();
      assert.equal(getCookies('c.com'), null);
    });
  });

  // ─── Request Throttling ────────────────────────────────────────────────────

  describe('request throttling', () => {
    it('skipThrottle resolves instantly', async () => {
      clearCookieJar();
      const t1 = Date.now();
      await throttleRequest('test.com', true);
      assert.ok(Date.now() - t1 < 50, 'skipThrottle should resolve in <50ms');
    });

    it('base delay is at least 200ms', async () => {
      clearCookieJar();
      // Seed the domain so _lastRequestTime is recent
      await throttleRequest('throttle-test.com');
      // Second call immediately enforces THROTTLE_MIN_MS
      const t2 = Date.now();
      await throttleRequest('throttle-test.com');
      assert.ok(Date.now() - t2 >= 200, 'base delay should be >=200ms');
    });
  });

  // ─── Env Var Proxy ─────────────────────────────────────────────────────────

  describe('getEnvProxy', () => {
    const origHTTP = process.env.HTTP_PROXY;
    const origNO = process.env.NO_PROXY;

    it('returns proxy URL from HTTP_PROXY', () => {
      process.env.HTTP_PROXY = 'http://test:8080';
      assert.equal(getEnvProxy('localhost'), 'http://test:8080');
    });

    it('returns null for NO_PROXY-matched host', () => {
      process.env.HTTP_PROXY = 'http://test:8080';
      process.env.NO_PROXY = 'example.com';
      assert.equal(getEnvProxy('example.com'), null);
    });

    it('restores env after test', () => {
      // cleanup
      if (origHTTP === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = origHTTP;
      if (origNO === undefined) delete process.env.NO_PROXY;
      else process.env.NO_PROXY = origNO;
    });
  });
});
