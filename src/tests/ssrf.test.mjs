// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateUrl,
  validateFinalUrl,
  validateRedirectUrl,
  clearDnsCache,
  redactUrl,
  stripUrlCredentials,
} from '../lib/ssrf.mjs';

describe('validateUrl', () => {
  it('accepts public HTTPS URLs', async () => {
    assert.ok(await validateUrl('https://example.com'));
    assert.ok(await validateUrl('https://news.ycombinator.com'));
  });

  it('accepts public HTTP URLs', async () => {
    assert.ok(await validateUrl('http://example.com'));
  });

  it('blocks loopback', async () => {
    assert.ok(!(await validateUrl('http://127.0.0.1/secret')));
    assert.ok(!(await validateUrl('http://localhost/secret')));
    assert.ok(!(await validateUrl('http://[::1]/secret')));
  });

  it('blocks private IPv4 ranges', async () => {
    assert.ok(!(await validateUrl('http://10.0.0.1/admin')));
    assert.ok(!(await validateUrl('http://172.16.0.1/admin')));
    assert.ok(!(await validateUrl('http://192.168.1.1/admin')));
    assert.ok(!(await validateUrl('http://0.0.0.0/admin')));
  });

  it('blocks IPv6 private/link-local', async () => {
    assert.ok(!(await validateUrl('http://[fd00::1]/admin')));
    assert.ok(!(await validateUrl('http://[fe80::1]/admin')));
  });

  it('rejects non-HTTP protocols', async () => {
    assert.ok(!(await validateUrl('ftp://example.com')));
    assert.ok(!(await validateUrl('file:///etc/passwd')));
    assert.ok(!(await validateUrl('javascript:void(0)')));
  });

  it('rejects malformed URLs', async () => {
    assert.ok(!(await validateUrl('not-a-url')));
    assert.ok(!(await validateUrl('')));
  });

  it('fail-closed on ENOTFOUND', async () => {
    await assert.rejects(() => validateUrl('http://this-does-not-exist.invalid'), {
      code: 'DNS_LOOKUP_FAILED',
    });
  });

  it('blocks CGNAT range (100.64.x)', async () => {
    assert.ok(!(await validateUrl('http://100.64.0.1/secret')));
    assert.ok(!(await validateUrl('http://100.127.255.255/secret')));
  });

  it('blocks documentation range (192.0.2.x)', async () => {
    assert.ok(!(await validateUrl('http://192.0.2.1/test')));
  });

  it('blocks benchmarking range (198.18.x)', async () => {
    assert.ok(!(await validateUrl('http://198.18.0.1/bench')));
  });

  it('blocks multicast (224.x)', async () => {
    assert.ok(!(await validateUrl('http://224.0.0.1/mcast')));
  });

  it('blocks reserved (240.x)', async () => {
    assert.ok(!(await validateUrl('http://240.0.0.1/res')));
  });
});

describe('validateFinalUrl', () => {
  it('allows public redirected URLs', async () => {
    assert.ok(await validateFinalUrl('https://example.com/new-path'));
  });

  it('blocks SSRF via redirect to private IP', async () => {
    assert.ok(!(await validateFinalUrl('http://127.0.0.1/admin')));
    assert.ok(!(await validateFinalUrl('http://10.0.0.1/internal')));
    assert.ok(!(await validateFinalUrl('http://[::1]/admin')));
  });

  it('rejects malformed URLs', async () => {
    assert.ok(!(await validateFinalUrl('not-a-url')));
  });
});

describe('SSRF hardening (IPv4-mapped IPv6, net.BlockList)', () => {
  it('blocks IPv4-mapped IPv6 loopback (::ffff:127.0.0.1)', async () => {
    assert.ok(!(await validateUrl('http://[::ffff:127.0.0.1]/admin')));
  });

  it('blocks IPv4-mapped IPv6 private (::ffff:10.0.0.1)', async () => {
    assert.ok(!(await validateUrl('http://[::ffff:10.0.0.1]/admin')));
  });

  it('blocks IPv4-mapped IPv6 192.168 (::ffff:192.168.1.1)', async () => {
    assert.ok(!(await validateUrl('http://[::ffff:192.168.1.1]/admin')));
  });

  it('blocks deprecated site-local fec0::', async () => {
    assert.ok(!(await validateUrl('http://[fec0::1]/admin')));
  });

  it('blocks Teredo tunneling (2001::/32)', async () => {
    // why: Teredo embeds private IPv4 in the lower 32 bits
    assert.ok(!(await validateUrl('http://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/admin')));
  });

  it('blocks 6to4 tunneling (2002::/16)', async () => {
    // why: 6to4 embeds public IPv4 in the lower 32 bits, but relay 192.88.99.0/24 is already blocked
    assert.ok(!(await validateUrl('http://[2002:c0a8:0101::]/admin')));
  });
});

// L2: validateRedirectUrl enforces http/https only on redirect targets
describe('validateRedirectUrl', () => {
  it('accepts http redirect targets', async () => {
    assert.ok(await validateRedirectUrl('http://example.com/next'));
  });

  it('accepts https redirect targets', async () => {
    assert.ok(await validateRedirectUrl('https://example.com/next'));
  });

  it('rejects ftp redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('ftp://example.com/next')));
  });

  it('rejects data: redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('data:text/html,<script>alert(1)</script>')));
  });

  it('rejects file: redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('file:///etc/passwd')));
  });

  it('rejects javascript: redirect targets', async () => {
    assert.ok(!(await validateRedirectUrl('javascript:void(0)')));
  });

  it('blocks SSRF via redirect to private IP', async () => {
    assert.ok(!(await validateRedirectUrl('http://127.0.0.1/admin')));
    assert.ok(!(await validateRedirectUrl('http://10.0.0.1/internal')));
  });
});

describe('SSRF validation (regression)', () => {
  it('blocks internal IP addresses', async () => {
    clearDnsCache();
    assert.equal(await validateUrl('http://127.0.0.1/admin'), false);
    assert.equal(await validateUrl('http://192.168.1.1/'), false);
    assert.equal(await validateUrl('http://10.0.0.1/'), false);
  });

  it('blocks localhost hostname', async () => {
    assert.equal(await validateUrl('http://localhost/admin'), false);
  });

  it('allows public URLs', async () => {
    clearDnsCache();
    assert.equal(await validateUrl('https://example.com'), true);
  });
});

describe('URL redaction (regression)', () => {
  it('strips query parameters from URLs in errors', () => {
    const result = redactUrl('https://example.com/path?token=secret&key=abc');
    assert.ok(!result.includes('?'), 'query params should be stripped');
    assert.ok(result.startsWith('https://example.com/path'), 'URL origin preserved');
  });

  it('strips credentials from URLs', () => {
    const result = redactUrl('https://user:pass@example.com/path');
    assert.equal(result, 'https://example.com/path', 'credentials should be stripped');
  });
});

// SEC-AUDIT: DNS cache security (MED-1, GAP-9)
describe('DNS cache — security', () => {
  it('concurrent lookups for same hostname do not race (MED-1)', async () => {
    clearDnsCache();
    const url = 'http://example.com/test';
    // Fire 10 concurrent validations — each should get consistent results
    const results = await Promise.all(
      Array(10)
        .fill(null)
        .map(() => validateUrl(url)),
    );
    const unique = new Set(results);
    assert.ok(unique.size <= 1, 'Concurrent lookups should not race — all must agree');
  });

  it('blocked entries survive cache pressure from valid entries (GAP-9)', async () => {
    clearDnsCache();
    // Block a hostname via DNS resolution
    const blocked = await validateUrl('http://127.0.0.1/test');
    assert.equal(blocked, false, '127.0.0.1 should be blocked');

    // Add valid entries to fill cache (exceeds DNS_CACHE_MAX=100)
    // Use unique subdomains of example.com that resolve to public IPs
    const validUrls = Array.from({ length: 105 }, (_, i) => `http://unique${i}.example.com/`);
    // ponytail: catch DNS timeouts — test validates cache eviction behavior, not DNS resolution
    await Promise.all(validUrls.map((u) => validateUrl(u).catch(() => false)));

    // Re-validate blocked hostname — should still be blocked even after cache pressure
    const stillBlocked = await validateUrl('http://127.0.0.1/test');
    assert.equal(stillBlocked, false, 'blocked entry must survive LRU eviction');
  });
});

// SSRF bypass vectors — integer and hex-encoded IPs
describe('SSRF bypass vectors', () => {
  it('blocks integer-form IP (127.0.0.1 = 2130706433)', async () => {
    clearDnsCache();
    // 127.0.0.1 in decimal = 2130706433
    assert.ok(!(await validateUrl('http://2130706433/admin')));
  });

  it('blocks integer-form IP (10.0.0.1 = 167772161)', async () => {
    clearDnsCache();
    // 10.0.0.1 in decimal = 167772161
    assert.ok(!(await validateUrl('http://167772161/admin')));
  });

  it('blocks hex-form IP (0x7f000001 = 127.0.0.1)', async () => {
    clearDnsCache();
    assert.ok(!(await validateUrl('http://0x7f000001/admin')));
  });

  it('blocks octal-form IP (0177.0.0.1 = 127.0.0.1)', async () => {
    clearDnsCache();
    assert.ok(!(await validateUrl('http://0177.0.0.1/admin')));
  });

  it('blocks mixed-notation (0x7f.0.0.1 = 127.0.0.1)', async () => {
    clearDnsCache();
    assert.ok(!(await validateUrl('http://0x7f.0.0.1/admin')));
  });
});

describe('SSRF bypass NODE_ENV tightening', () => {
  it('blocks bypass when NODE_ENV=production', async () => {
    const saved = process.env.NODE_ENV;
    const savedBypass = process.env.PAGEHAUL_SSRF_BYPASS;
    process.env.NODE_ENV = 'production';
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    try {
      await assert.rejects(() => validateUrl('http://127.0.0.1/test'), {
        message: /not allowed.*production/,
      });
    } finally {
      if (saved === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved;
      if (savedBypass === undefined) delete process.env.PAGEHAUL_SSRF_BYPASS;
      else process.env.PAGEHAUL_SSRF_BYPASS = savedBypass;
    }
  });

  it('blocks bypass when NODE_ENV=staging (custom)', async () => {
    const saved = process.env.NODE_ENV;
    const savedBypass = process.env.PAGEHAUL_SSRF_BYPASS;
    process.env.NODE_ENV = 'staging';
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    try {
      await assert.rejects(() => validateUrl('http://127.0.0.1/test'), {
        message: /not allowed.*staging/,
      });
    } finally {
      if (saved === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved;
      if (savedBypass === undefined) delete process.env.PAGEHAUL_SSRF_BYPASS;
      else process.env.PAGEHAUL_SSRF_BYPASS = savedBypass;
    }
  });

  it('allows bypass when NODE_ENV=development', async () => {
    const saved = process.env.NODE_ENV;
    const savedBypass = process.env.PAGEHAUL_SSRF_BYPASS;
    process.env.NODE_ENV = 'development';
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    try {
      const result = await validateUrl('http://127.0.0.1/test');
      assert.equal(result, true); // bypass active
    } finally {
      if (saved === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved;
      if (savedBypass === undefined) delete process.env.PAGEHAUL_SSRF_BYPASS;
      else process.env.PAGEHAUL_SSRF_BYPASS = savedBypass;
    }
  });

  it('allows bypass when NODE_ENV is unset', async () => {
    const saved = process.env.NODE_ENV;
    const savedBypass = process.env.PAGEHAUL_SSRF_BYPASS;
    delete process.env.NODE_ENV;
    process.env.PAGEHAUL_SSRF_BYPASS = '1';
    try {
      const result = await validateUrl('http://127.0.0.1/test');
      assert.equal(result, true); // bypass active
    } finally {
      if (saved === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved;
      if (savedBypass === undefined) delete process.env.PAGEHAUL_SSRF_BYPASS;
      else process.env.PAGEHAUL_SSRF_BYPASS = savedBypass;
    }
  });
});

// stripUrlCredentials catch block (lines 291-292): invalid URL falls through
describe('stripUrlCredentials', () => {
  it('returns raw string when URL is invalid', () => {
    assert.equal(stripUrlCredentials('not-a-url'), 'not-a-url');
  });

  it('returns null/undefined as-is', () => {
    assert.equal(stripUrlCredentials(null), null);
    assert.equal(stripUrlCredentials(undefined), undefined);
  });

  it('strips credentials from valid URL', () => {
    assert.equal(stripUrlCredentials('https://user:pass@example.com/'), 'https://example.com/');
  });
});
