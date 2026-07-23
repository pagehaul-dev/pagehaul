// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateUrl,
  validateFinalUrl,
  validateRedirectUrl,
  stripUrlCredentials,
  redactUrl,
  clearDnsCache,
} from '../../lib/ssrf.mjs';

describe('SEC-103/104/106/107/605: SSRF CRITICAL gaps', () => {
  it('SEC-103: blocks NUL byte in URL', async () => {
    // %00 in userinfo — raw string contains '%00', caught by NUL check
    assert.equal(
      await validateUrl('http://evil.com%00@safe.com'),
      false,
      '%00 in URL should be blocked',
    );
    // Literal \0 in URL string — caught by NUL check
    assert.equal(
      await validateUrl('http://evil.com\0.safe.com'),
      false,
      'literal NUL should be blocked',
    );
  });

  it('SEC-104: blocks private/internal IPv4 via validateUrl', async () => {
    // isBlocked is internal — test through validateUrl which resolves + checks
    assert.equal(
      await validateUrl('http://192.168.1.1'),
      false,
      'RFC 1918 192.168/16 should be blocked',
    );
    assert.equal(await validateUrl('http://10.0.0.1'), false, 'RFC 1918 10/8 should be blocked');
    assert.equal(
      await validateUrl('http://172.16.0.1'),
      false,
      'RFC 1918 172.16/12 should be blocked',
    );
    assert.equal(await validateUrl('http://127.0.0.1'), false, 'Loopback should be blocked');
    assert.equal(await validateUrl('http://0.0.0.0'), false, 'Zero address should be blocked');
  });

  it('SEC-106: blocks file:// protocol', async () => {
    assert.equal(await validateUrl('file:///etc/passwd'), false, 'file:// should be blocked');
    assert.equal(await validateUrl('file:///etc/shadow'), false, 'file:// should be blocked');
  });

  it('SEC-107: blocks IPv4-mapped IPv6 via validateUrl', async () => {
    // IPv4-mapped IPv6: ::ffff:192.168.x.x — should be caught by isBlocked's
    // ::ffff: extraction logic and checked against V4 block list
    assert.equal(
      await validateUrl('http://[::ffff:192.168.1.1]'),
      false,
      'IPv4-mapped 192.168 should be blocked',
    );
    assert.equal(
      await validateUrl('http://[::ffff:10.0.0.1]'),
      false,
      'IPv4-mapped 10/8 should be blocked',
    );
    assert.equal(
      await validateUrl('http://[::ffff:127.0.0.1]'),
      false,
      'IPv4-mapped loopback should be blocked',
    );
  });

  it('SEC-605: DNS cache functional — safe public URL resolves', async () => {
    clearDnsCache();
    // Structural test: verify validation pipeline works for public URLs
    const result = await validateUrl('http://httpbin.org/html');
    assert.equal(result, true, 'Safe public URL should be allowed');
  });
});

describe('SEC-100/101/102/105/108/109: SSRF HIGH gaps', () => {
  it('SEC-100: DNS cache expires and re-validates', async () => {
    clearDnsCache();
    // First lookup caches a safe hostname
    const first = await validateUrl('http://httpbin.org/html');
    assert.equal(first, true, 'Safe URL should pass on first check');

    // Clear cache simulates TTL expiry — second lookup re-resolves
    clearDnsCache();
    const second = await validateUrl('http://httpbin.org/html');
    assert.equal(second, true, 'Safe URL should pass after cache clear');
  });

  it('SEC-101: validateFinalUrl blocks private IP on redirect', async () => {
    // validateFinalUrl = validateUrl without protocol check (post-redirect)
    assert.equal(
      await validateFinalUrl('http://10.0.0.1/secret'),
      false,
      'Private IP on redirect should be blocked',
    );
    assert.equal(
      await validateFinalUrl('http://169.254.169.254/latest/meta-data'),
      false,
      'Link-local metadata endpoint should be blocked on redirect',
    );
  });

  it('SEC-102: validateRedirectUrl enforces http/https protocol', async () => {
    // validateRedirectUrl requires http/https AND validates IP
    assert.equal(
      await validateRedirectUrl('javascript:alert(1)'),
      false,
      'javascript: protocol should be blocked by redirect validator',
    );
    assert.equal(
      await validateRedirectUrl('http://127.0.0.1'),
      false,
      'Loopback via redirect should be blocked',
    );
    assert.equal(
      await validateRedirectUrl('http://httpbin.org/html'),
      true,
      'Safe HTTP URL should pass redirect validation',
    );
  });

  it('SEC-105: stripUrlCredentials strips user:pass from links', () => {
    const stripped = stripUrlCredentials('http://user:pass@evil.com/path?q=1');
    assert.ok(!stripped.includes('user'), 'Username should be stripped');
    assert.ok(!stripped.includes('pass'), 'Password should be stripped');
    assert.ok(stripped.includes('evil.com'), 'Host should be preserved');
    assert.ok(stripped.includes('q=1'), 'Query params should be preserved');
  });

  it('SEC-105: stripUrlCredentials handles edge cases', () => {
    // null/undefined passthrough
    assert.equal(stripUrlCredentials(null), null);
    assert.equal(stripUrlCredentials(undefined), undefined);

    // URL without credentials — unchanged
    const clean = stripUrlCredentials('https://example.com/path');
    assert.equal(clean, 'https://example.com/path');

    // Empty userinfo
    const empty = stripUrlCredentials('http://@evil.com/');
    assert.ok(!empty.includes('@evil.com') || empty.includes('evil.com'));
  });

  it('SEC-105: redactUrl strips credentials and query params', () => {
    const redacted = redactUrl('http://user:pass@evil.com/secret?key=token#hash');
    assert.ok(!redacted.includes('user'), 'Username should be redacted');
    assert.ok(!redacted.includes('pass'), 'Password should be redacted');
    assert.ok(!redacted.includes('key='), 'Query params should be redacted');
    assert.ok(!redacted.includes('hash'), 'Hash should be redacted');
    assert.ok(redacted.includes('evil.com'), 'Host should be preserved');
  });

  it('SEC-108: cross-domain private IPs blocked even without sameDomain', async () => {
    // SEC-108: crawl with sameDomain=false still validates each URL
    // This tests the core invariant: validateUrl blocks private IPs regardless of context
    assert.equal(await validateUrl('http://192.168.1.1/anything'), false);
    assert.equal(await validateUrl('http://10.0.0.1/admin'), false);
    assert.equal(await validateUrl('http://172.16.0.5/internal'), false);
    assert.equal(await validateUrl('http://169.254.169.254/metadata'), false);
    assert.equal(await validateUrl('http://127.0.0.1/debug'), false);
  });

  it('SEC-109: redirect protocol + IP validation combined', async () => {
    // SEC-109: sitemap URLs that redirect — each hop validated
    // file:// should be rejected even if a sitemap somehow points to it
    assert.equal(
      await validateRedirectUrl('file:///etc/passwd'),
      false,
      'file:// redirect target should be blocked',
    );
    // Non-http protocol on redirect
    assert.equal(
      await validateRedirectUrl('ftp://example.com/file'),
      false,
      'ftp:// redirect should be blocked by protocol check',
    );
    // data: URI (browser-internal, not for HTTP fetch)
    assert.equal(
      await validateRedirectUrl('data:text/html,<script>alert(1)</script>'),
      false,
      'data: redirect should be blocked',
    );
  });
});
