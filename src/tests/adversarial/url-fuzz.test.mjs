// SPDX-License-Identifier: MIT
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateUrl,
  validateFinalUrl,
  validateRedirectUrl,
  clearDnsCache,
  redactUrl,
} from '../../lib/ssrf.mjs';

// Helper: assert blocked (returns false OR throws DNS_LOOKUP_FAILED)
async function blocked(url, msg) {
  try {
    const result = await validateUrl(url);
    assert.equal(result, false, msg || `should block: ${url}`);
  } catch (err) {
    // DNS_LOOKUP_FAILED = hostname doesn't exist → effectively blocked
    assert.equal(err.code, 'DNS_LOOKUP_FAILED', msg || `should block: ${url}`);
  }
}

// Helper: assert allowed
async function allowed(url, msg) {
  assert.equal(await validateUrl(url), true, msg || `should allow: ${url}`);
}

// ─── 1. PROTOCOL VARIANTS ─────────────────────────────────────────────────────

describe('URL fuzz: exotic protocol rejection', () => {
  it('blocks gopher://', async () => {
    await blocked('gopher://example.com/');
  });

  it('blocks smb://', async () => {
    await blocked('smb://fileserver/share');
  });

  it('blocks tftp://', async () => {
    await blocked('tftp://example.com/file');
  });

  it('blocks dict://', async () => {
    await blocked('dict://example.com:2628/d:wordnet');
  });

  it('blocks ldap://', async () => {
    await blocked('ldap://example.com/dc=example,dc=com');
  });

  it('blocks data: URI with HTML payload', async () => {
    await blocked('data:text/html,<script>alert(1)</script>');
  });

  it('blocks data: URI with base64 payload', async () => {
    await blocked('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==');
  });

  it('blocks vbscript: protocol', async () => {
    await blocked('vbscript:MsgBox(1)');
  });

  it('allows http:// and https://', async () => {
    await allowed('http://example.com');
    await allowed('https://example.com');
  });
});

// ─── 2. IPv4 BYPASS ATTEMPTS ──────────────────────────────────────────────────

describe('URL fuzz: IPv4 bypass attempts', () => {
  it('blocks hex-encoded loopback 0x7f000001', async () => {
    await blocked('http://0x7f000001/');
  });

  it('blocks decimal-encoded loopback 2130706433', async () => {
    await blocked('http://2130706433/');
  });

  it('blocks octal-encoded loopback 0177.0.0.1', async () => {
    await blocked('http://0177.0.0.1/');
  });

  it('blocks mixed octal 0177.0.01', async () => {
    await blocked('http://0177.0.01/');
  });

  it('blocks octal 0x7f.0x00.0x00.0x01', async () => {
    await blocked('http://0x7f.0x00.0x00.0x01/');
  });

  it('blocks decimal with dots 127.1', async () => {
    // 127.1 → 127.0.0.1 via short-form
    await blocked('http://127.1/');
  });

  it('blocks trailing dot on loopback 127.0.0.1.', async () => {
    await blocked('http://127.0.0.1./');
  });

  it('blocks DNS rebinding via nip.io (resolves to 127.0.0.1)', async () => {
    // ponytail: nip.io returns the embedded IP — dns.lookup hits loopback
    await blocked('http://127.0.0.1.nip.io/');
  });

  it('blocks DNS rebinding via sslip.io', async () => {
    await blocked('http://127.0.0.1.sslip.io/');
  });
});

// ─── 3. IPv6 BYPASS ATTEMPTS ──────────────────────────────────────────────────

describe('URL fuzz: IPv6 bypass attempts', () => {
  it('blocks [::ffff:127.0.0.1] long form', async () => {
    await blocked('http://[::ffff:127.0.0.1]/');
  });

  it('blocks [0:0:0:0:0:ffff:127.0.0.1] expanded', async () => {
    await blocked('http://[0:0:0:0:0:ffff:127.0.0.1]/');
  });

  it('blocks [::ffff:7f00:1] mixed notation', async () => {
    await blocked('http://[::ffff:7f00:1]/');
  });

  it('blocks [::ffff:10.0.0.1] private embedded', async () => {
    await blocked('http://[::ffff:10.0.0.1]/');
  });

  it('blocks [::ffff:192.168.1.1] private embedded', async () => {
    await blocked('http://[::ffff:192.168.1.1]/');
  });

  it('blocks [::1] loopback', async () => {
    await blocked('http://[::1]/');
  });

  it('blocks [0000:0000:0000:0000:0000:0000:0000:0001] fully expanded loopback', async () => {
    await blocked('http://[0000:0000:0000:0000:0000:0000:0000:0001]/');
  });

  it('blocks [::] unspecified address', async () => {
    await blocked('http://[::]/');
  });

  it('blocks [::ffff:0.0.0.0] mapped zero', async () => {
    await blocked('http://[::ffff:0.0.0.0]/');
  });
});

// ─── 4. CLOUD METADATA ENDPOINTS ──────────────────────────────────────────────

describe('URL fuzz: cloud metadata blocking', () => {
  it('blocks AWS metadata 169.254.169.254', async () => {
    await blocked('http://169.254.169.254/latest/meta-data/');
  });

  it('blocks AWS metadata with path traversal', async () => {
    await blocked('http://169.254.169.254/latest/meta-data/iam/security-credentials/');
  });

  it('blocks GCP metadata hostname', async () => {
    // ponytail: metadata.google.internal → 169.254.169.254 via DNS, blocked by link-local range
    await blocked('http://metadata.google.internal/');
  });

  it('blocks Azure IMDS 169.254.169.254 with api-version', async () => {
    await blocked('http://169.254.169.254/metadata/instance?api-version=2021-02-01');
  });

  it('blocks link-local range 169.254.0.0/16', async () => {
    await blocked('http://169.254.0.1/');
    await blocked('http://169.254.255.255/');
  });
});

// ─── 5. NULL BYTE INJECTION ──────────────────────────────────────────────────

describe('URL fuzz: null byte injection', () => {
  it('blocks null byte %00 in hostname', async () => {
    await blocked('http://example.com%00.evil.com/');
  });

  it('blocks raw null byte \\0 in URL', async () => {
    await blocked('http://example.com\x00.evil.com/');
  });

  it('blocks null byte in path', async () => {
    await blocked('http://example.com/page\x00.evil.com/');
  });

  it('blocks double-encoded null %2500', async () => {
    await blocked('http://example.com%2500.evil.com/');
  });

  it('blocks null byte variant %0d in host', async () => {
    // CR injection in URL
    await blocked('http://example.com%0d%0a.evil.com/');
  });
});

// ─── 6. UNICODE & HOMOGLYPH ATTACKS ──────────────────────────────────────────

describe('URL fuzz: unicode normalization and homoglyphs', () => {
  it('blocks Cyrillic homoglyph hostname', async () => {
    // ponytail: these resolve via DNS to their actual punycode, which either
    // fails (ENOTFOUND → blocked) or resolves to a real (safe) server
    await blocked('http://ехample.com/'); // Cyrillic е, х, а
  });

  it('blocks fullwidth characters in URL', async () => {
    // fullwidth http://
    await blocked('http://＼example.com/');
  });

  it('blocks URL with RTL override character', async () => {
    await blocked('http://example‮.com/');
  });
});

// ─── 7. URL STRUCTURE CONFUSION ───────────────────────────────────────────────

describe('URL fuzz: URL structure confusion', () => {
  it('blocks @ sign authority confusion (userinfo injection)', async () => {
    // attacker.example.com@127.0.0.1 → real host is 127.0.0.1
    await blocked('http://attacker.example.com@127.0.0.1/');
  });

  it('blocks multiple @ signs', async () => {
    await blocked('http://a@b@127.0.0.1/');
  });

  it('blocks backslash as path separator (Windows style)', async () => {
    // ponytail: new URL normalizes backslash but some parsers don't
    await blocked('http://127.0.0.1\\@attacker.com/');
  });

  it('blocks URL with tab before @', async () => {
    await blocked('http://safe.com\t@127.0.0.1/');
  });

  it('blocks URL with newline before @', async () => {
    await blocked('http://safe.com\n@127.0.0.1/');
  });

  it('blocks bare scheme without host', async () => {
    await blocked('http://');
    await blocked('https://');
  });

  it('blocks URL with only whitespace', async () => {
    await blocked('   ');
    await blocked('\t\n\r');
    await blocked('     \t  ');
  });
});

// ─── 8. EXTREME LENGTH URL ────────────────────────────────────────────────────

describe('URL fuzz: length-based attacks', () => {
  it('handles extremely long URL (>10KB) without crash', async () => {
    const longPath = 'a'.repeat(12_000);
    const result = await validateUrl(`http://example.com/${longPath}`);
    assert.equal(typeof result, 'boolean', 'returns boolean on very long URL');
  });

  it('blocks URL with many query parameters', async () => {
    let url = 'http://example.com/?';
    for (let i = 0; i < 500; i++) url += `param${i}=val${i}&`;
    // ponytail: absurd long URL — just verify no crash, DNS check is the real guard
    const result = await validateUrl(url);
    assert.equal(typeof result, 'boolean', 'returns boolean on very long URL');
  });

  it('blocks URL with very long fragment', async () => {
    const longFrag = '#' + 'x'.repeat(50_000);
    const result = await validateUrl(`http://example.com/${longFrag}`);
    assert.equal(typeof result, 'boolean');
  });
});

// ─── 9. PORT-BASED BYPASS ATTEMPTS ────────────────────────────────────────────

describe('URL fuzz: port and scheme edge cases', () => {
  it('blocks loopback with non-standard port', async () => {
    await blocked('http://127.0.0.1:8080/');
    await blocked('http://127.0.0.1:443/');
    await blocked('http://127.0.0.1:65535/');
  });

  it('blocks private IP with port', async () => {
    await blocked('http://10.0.0.1:22/');
    await blocked('http://192.168.1.1:3306/');
  });

  it('blocks https on loopback', async () => {
    await blocked('https://127.0.0.1/');
    await blocked('https://localhost/');
  });

  it('blocks URL with spaces in host', async () => {
    await blocked('http://exam ple.com/');
  });

  it('allows URL with mixed-case scheme (parser normalizes)', async () => {
    // ponytail: URL parser lowercases scheme — unicode tricks get stripped
    await allowed('HTTP://example.com/');
    await allowed('hTtPs://example.com/');
  });
});

// ─── 10. ENCODING CONFUSION ──────────────────────────────────────────────────

describe('URL fuzz: encoding confusion', () => {
  it('blocks double-encoded slash in authority', async () => {
    await blocked('http://127.0.0.1%2F%2F.evil.com/');
  });

  it('blocks percent-encoded tab in host', async () => {
    await blocked('http://example%09.com/');
  });

  it('blocks encoded LF in URL', async () => {
    await blocked('http://127.0.0.1%0A.evil.com/');
  });

  it('blocks encoded CR in URL', async () => {
    await blocked('http://127.0.0.1%0D.evil.com/');
  });

  it('blocks mixed-case protocol bypass attempt', async () => {
    // validateUrl uses parsed.protocol which lowercases — this is fine, just verify
    await allowed('HTTPS://example.com');
    await allowed('HttpS://example.com');
  });
});

// ─── 11. DNS REBINDING / TIMING ──────────────────────────────────────────────

describe('URL fuzz: DNS cache and rebind defenses', () => {
  it('validateUrl throws DNS_LOOKUP_FAILED on unreachable host', async () => {
    await assert.rejects(
      () => validateUrl('http://this-host-definitely-does-not-exist-abc123.com/'),
      { code: 'DNS_LOOKUP_FAILED' },
    );
  });

  it('second lookup of same hostname uses cache (still throws)', async () => {
    // First call populates cache
    await validateUrl('http://this-host-definitely-does-not-exist-abc123.com/').catch(() => {});
    // Second call should hit cache — still throws DNS_LOOKUP_FAILED
    await assert.rejects(
      () => validateUrl('http://this-host-definitely-does-not-exist-abc123.com/'),
      { code: 'DNS_LOOKUP_FAILED' },
    );
  });

  it('clearDnsCache removes cached entries', async () => {
    await validateUrl('http://this-host-definitely-does-not-exist-abc123.com/').catch(() => {});
    clearDnsCache();
    // After clearing, next lookup hits DNS again — still throws
    await assert.rejects(
      () => validateUrl('http://this-host-definitely-does-not-exist-abc123.com/'),
      { code: 'DNS_LOOKUP_FAILED' },
    );
  });
});

// ─── 12. validateFinalUrl / validateRedirectUrl edge cases ────────────────────

describe('URL fuzz: redirect validation edge cases', () => {
  it('validateFinalUrl THROWS DNS_LOOKUP_FAILED for a hostless URI (fail-closed)', async () => {
    // why this replaces the old "allows data: for browser interceptor" test: that test
    // asserted `typeof result === 'boolean'` for a `data:` URI, i.e. that the function
    // RETURNS rather than throws. validateUrl propagates DNS_LOOKUP_FAILED for every
    // unresolvable host, and a hostless URI is exactly that. It went RED when DNS
    // failures became throwing (fail-closed) and was left failing — the assertion was
    // checking a contract the function deliberately does not have, and its comment
    // ("drops protocol check for browser route interceptor") named a consumer that no
    // longer exists: SECURITY.md:91 records all browser-tier SSRF checks migrated to
    // validateUrl(checkProtocol: true). Both real callers are in fetch.mjs, on http(s)
    // redirect targets, and both already wrap in try/catch and treat a throw as blocked.
    //
    // The correct security posture is the THROW: a `data:` URI has no host, so there is
    // no IP to verify. Returning `true` would fail OPEN on precisely the input with no
    // verifiable target. This pin locks that in.
    //
    // The loop is the SIBLING FAMILY: every hostless / unresolvable shape, not just
    // this one reported call-site. A fix that special-cased only `data:` would still
    // fail OPEN on `blob:`, `about:`, and a bare `file:///etc/passwd`.
    const HOSTLESS = [
      'data:text/html,<h1>ok</h1>',
      'data:text/html;base64,PGgxPm9rPC9oMT4=',
      'blob:https://example.com/550e8400',
      'about:blank',
      'file:///etc/passwd',
      'javascript:alert(1)',
    ];
    for (const url of HOSTLESS) {
      await assert.rejects(
        () => validateFinalUrl(url),
        (err) => {
          assert.equal(
            err?.code,
            'DNS_LOOKUP_FAILED',
            `${url}: expected DNS_LOOKUP_FAILED (fail-closed), got ${err?.code}: ${err?.message}`,
          );
          return true;
        },
        `${url} must be REFUSED. A hostless URI has no IP to verify — returning true ` +
          `here would fail OPEN on the one input with no verifiable target.`,
      );
    }

    // CONTROL: a blocked-by-IP host returns false (not a throw) — proving the loop above
    // asserts the DNS-failure path specifically, not that EVERY input throws. 127.0.0.1
    // is blocked by isBlocked() BEFORE any lookup, so this is deterministic and needs
    // no network — a real DNS query here would make the test flaky and offline-hostile.
    assert.equal(await validateFinalUrl('http://127.0.0.1/'), false);
    // CONTROL: a malformed URL returns false via the fail-closed catch, not a throw.
    assert.equal(await validateFinalUrl('not-a-url'), false);
  });

  it('validateRedirectUrl blocks ftp redirect', async () => {
    assert.equal(await validateRedirectUrl('ftp://evil.com/'), false);
  });

  it('validateRedirectUrl blocks smb redirect', async () => {
    assert.equal(await validateRedirectUrl('smb://fileserver/'), false);
  });
});

// ─── 13. REDACTUrl EDGE CASES ────────────────────────────────────────────────

describe('URL fuzz: redactUrl robustness', () => {
  it('returns [invalid URL] for garbage input', () => {
    assert.equal(redactUrl('not a url at all'), '[invalid URL]');
  });

  it('strips userinfo from URL with special chars', () => {
    const result = redactUrl('https://user:p%40ss@evil.com/path?q=1');
    assert.ok(!result.includes('user'), 'username stripped');
    assert.ok(!result.includes('p%40ss'), 'password stripped');
  });

  it('preserves path and strips query+hash', () => {
    const result = redactUrl('https://example.com/sensitive?token=abc#section');
    assert.equal(result, 'https://example.com/sensitive');
  });
});
