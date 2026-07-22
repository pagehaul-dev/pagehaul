// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('SEC-103/104/106/107/605: SSRF CRITICAL gaps', () => {
  it('SEC-103: blocks NUL byte in URL', async () => {
    const { validateUrl } = await import('../../lib/ssrf.mjs');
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
    const { validateUrl } = await import('../../lib/ssrf.mjs');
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
    const { validateUrl } = await import('../../lib/ssrf.mjs');
    assert.equal(await validateUrl('file:///etc/passwd'), false, 'file:// should be blocked');
    assert.equal(await validateUrl('file:///etc/shadow'), false, 'file:// should be blocked');
  });

  it('SEC-107: blocks IPv4-mapped IPv6 via validateUrl', async () => {
    const { validateUrl } = await import('../../lib/ssrf.mjs');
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
    const { validateUrl, clearDnsCache } = await import('../../lib/ssrf.mjs');
    clearDnsCache();
    // Structural test: verify validation pipeline works for public URLs
    const result = await validateUrl('http://httpbin.org/html');
    assert.equal(result, true, 'Safe public URL should be allowed');
  });
});
