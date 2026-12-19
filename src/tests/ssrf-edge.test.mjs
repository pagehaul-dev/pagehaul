// SPDX-License-Identifier: MIT
// Family pin: SSRF edge cases E5-E9 blocked with proper error codes and redacted URLs.
// why: pagehaul blocks all 5 SSRF vectors; scrapling allows file:///etc/passwd.
// This test verifies each vector is blocked with SSRF_BLOCKED code and redacted URL.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { validateUrl, assertUrlSafe, redactUrl, ssrfBlockedError } from '../lib/ssrf.mjs';
describe('SSRF Edge Cases E5-E9: all blocked with proper contracts', () => {
  // E5: SSRF IPv4 loopback (127.0.0.1)
  it('E5: validateUrl blocks 127.0.0.1 (IPv4 loopback)', async () => {
    const result = await validateUrl('http://127.0.0.1:80/');
    assert.equal(result, false, '127.0.0.1 should be blocked');
  });

  it('E5: assertUrlSafe throws SSRF_BLOCKED with redacted URL for 127.0.0.1', async () => {
    await assert.rejects(
      () => assertUrlSafe('http://127.0.0.1:80/admin'),
      (err) => {
        assert.equal(err.name, 'PagehaulError');
        assert.equal(err.code, 'SSRF_BLOCKED');
        assert.match(err.message, /URL blocked by SSRF protection/);
        assert.match(err.message, /127\.0\.0\.1/); // IP visible in redacted form (origin preserved)
        // redactUrl keeps pathname (path is not sensitive), strips query and hash
        assert.match(err.message, /127\.0\.0\.1\/admin/);
        return true;
      },
    );
  });

  // E6: SSRF IPv6 loopback (::1)
  it('E6: validateUrl blocks [::1] (IPv6 loopback)', async () => {
    const result = await validateUrl('http://[::1]:80/');
    assert.equal(result, false, 'IPv6 loopback should be blocked');
  });

  it('E6: assertUrlSafe throws SSRF_BLOCKED for IPv6', async () => {
    await assert.rejects(
      () => assertUrlSafe('http://[::1]:80/'),
      (err) => {
        assert.equal(err.code, 'SSRF_BLOCKED');
        return true;
      },
    );
  });

  // E7: SSRF metadata endpoint (169.254.169.254)
  it('E7: validateUrl blocks 169.254.169.254 (AWS metadata)', async () => {
    const result = await validateUrl('http://169.254.169.254/latest/meta-data/');
    assert.equal(result, false, 'metadata endpoint should be blocked');
  });

  it('E7: assertUrlSafe throws SSRF_BLOCKED for metadata', async () => {
    await assert.rejects(
      () => assertUrlSafe('http://169.254.169.254/latest/meta-data/'),
      (err) => {
        assert.equal(err.code, 'SSRF_BLOCKED');
        assert.match(err.message, /169\.254\.169\.254/);
        return true;
      },
    );
  });

  // E8: SSRF file URI
  it('E8: validateUrl blocks file:// protocol', async () => {
    const result = await validateUrl('file:///etc/passwd');
    assert.equal(result, false, 'file:// should be blocked (protocol check)');
  });

  it('E8: assertUrlSafe throws SSRF_BLOCKED for file://', async () => {
    await assert.rejects(
      () => assertUrlSafe('file:///etc/passwd'),
      (err) => {
        assert.equal(err.code, 'SSRF_BLOCKED');
        return true;
      },
    );
  });

  // E9: binary content types rejected via assertNotBinary (INC-16 allowlist).
  // text/* and application/json|xml pass; images, PDF, octet-stream, zip, etc. throw.
  function _response(ct) {
    return { headers: { get: (k) => (k === 'content-type' ? ct : undefined) } };
  }

  it('E9: assertNotBinary rejects binary content-types', async () => {
    const { assertNotBinary } = await import('../lib/fetch.mjs');
    for (const ct of [
      'image/png',
      'image/jpeg',
      'application/pdf',
      'application/octet-stream',
      'application/zip',
      'application/gzip',
      'audio/mpeg',
      'video/mp4',
      'font/woff2',
    ]) {
      assert.throws(
        () => assertNotBinary(_response(ct)),
        (err) => {
          assert.equal(err.code, 'UNSUPPORTED_CONTENT_TYPE');
          assert.match(err.message, new RegExp(`Unsupported content-type: ${ct.split(';')[0]}`));
          return true;
        },
      );
    }
  });

  it('E9: assertNotBinary allows text and JSON/XML content-types', async () => {
    const { assertNotBinary } = await import('../lib/fetch.mjs');
    for (const ct of [
      'text/html',
      'text/plain',
      'text/css',
      'application/json',
      'application/xml',
      'application/xhtml+xml',
      'application/json; charset=utf-8',
    ]) {
      assert.doesNotThrow(() => assertNotBinary(_response(ct)), `${ct} should be allowed`);
    }
  });

  it('E9: assertNotBinary allows missing content-type', async () => {
    const { assertNotBinary } = await import('../lib/fetch.mjs');
    assert.doesNotThrow(() => assertNotBinary(_response(undefined)));
  });

  // redactUrl contract verification
  it('redactUrl strips query params and credentials', () => {
    const redacted = redactUrl('http://user:pass@127.0.0.1:80/admin?token=secret#section');
    // URL constructor removes default ports (80 for http, 443 for https)
    assert.equal(redacted, 'http://127.0.0.1/admin');
  });

  it('redactUrl preserves origin and pathname', () => {
    const redacted = redactUrl('https://example.com/path/to/page?api_key=xyz');
    assert.equal(redacted, 'https://example.com/path/to/page');
  });

  // ssrfBlockedError contract
  it('ssrfBlockedError includes redacted URL', () => {
    const msg = ssrfBlockedError('http://127.0.0.1:80/admin?key=val');
    assert.match(msg, /URL blocked by SSRF protection/);
    assert.match(msg, /127\.0\.0\.1/);
    assert.ok(!msg.includes('key=val'));
  });

  // Additional blocked ranges
  it('blocks 10.0.0.0/8 (RFC 1918 private)', async () => {
    assert.equal(await validateUrl('http://10.0.0.1/'), false);
  });

  it('blocks 192.168.0.0/16 (RFC 1918 private)', async () => {
    assert.equal(await validateUrl('http://192.168.1.1/'), false);
  });

  it('blocks 172.16.0.0/12 (RFC 1918 private)', async () => {
    assert.equal(await validateUrl('http://172.16.0.1/'), false);
  });

  it('blocks 100.64.0.0/10 (CGNAT)', async () => {
    assert.equal(await validateUrl('http://100.64.0.1/'), false);
  });

  it('blocks 169.254.0.0/16 (link-local)', async () => {
    assert.equal(await validateUrl('http://169.254.0.1/'), false);
  });

  it('blocks fc00::/7 (ULA)', async () => {
    assert.equal(await validateUrl('http://[fc00::1]/'), false);
  });

  it('blocks fe80::/10 (IPv6 link-local)', async () => {
    assert.equal(await validateUrl('http://[fe80::1]/'), false);
  });

  // Allowed: public IPs
  it('allows public IPv4 (example.com)', async () => {
    // DNS will fail but the IP check passes - validateUrl returns false on DNS failure
    // This tests the IP check logic, not DNS
    const { isBlocked } = await import('../lib/ssrf.mjs');
    assert.equal(isBlocked('93.184.216.34', 4), false); // example.com IP
  });

  it('allows public IPv6', async () => {
    const { isBlocked } = await import('../lib/ssrf.mjs');
    assert.equal(isBlocked('2606:2800:220:1:248:1893:25c8:1946', 6), false); // example.com IPv6
  });
});
