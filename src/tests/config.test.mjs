// SPDX-License-Identifier: MIT
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadConfig } from '../lib/config.mjs';

describe('config validation', () => {
  let tmpDir;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-cfg-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects invalid tier values — falls back to default auto (GAP-6)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ tier: 'bogus-tier' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.tier, 'auto', 'invalid tier should fall back to default "auto"');
  });

  it('accepts valid tier values', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ tier: 'light' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.tier, 'light', 'valid tier should be preserved');
  });

  it('validates proxy URL format — rejects non-URL proxy (GAP-6)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ proxy: 'not-a-url' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.proxy, null, 'invalid proxy should fall back to default null');
  });

  it('accepts valid proxy URL', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    // Non-localhost proxy hostname — DNS validation happens at fetch time via
    // assertProxyUrlSafe(), not in loadConfig (dns.lookupSync does not exist on
    // Node 24/25). loadConfig validates URL format + IP literals only.
    fs.writeFileSync(configFile, JSON.stringify({ proxy: 'http://proxy:8080' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.proxy, 'http://proxy:8080', 'valid proxy should be preserved');
  });
});

describe('browser config validation (FL-40)', () => {
  let tmpDir;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-cfg-browser-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('accepts browser: "chromium" (enum value)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ browser: 'chromium' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.browser, 'chromium', 'browser enum value should be preserved');
  });

  it('accepts browser: "chrome" (enum value)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ browser: 'chrome' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.browser, 'chrome', 'browser enum value should be preserved');
  });

  it('accepts browser: "firefox" (enum value)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ browser: 'firefox' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.browser, 'firefox', 'browser enum value should be preserved');
  });

  it('accepts browser: "edge" (enum value)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ browser: 'edge' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.browser, 'edge', 'browser enum value should be preserved');
  });

  it('accepts browser: "auto" (enum value)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ browser: 'auto' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.browser, 'auto', 'browser "auto" should be preserved');
  });

  it('accepts absolute path browser value', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ browser: '/usr/bin/my-chrome' }));
    const config = loadConfig(tmpDir);
    assert.equal(config.browser, '/usr/bin/my-chrome', 'absolute path browser should be preserved');
  });

  it('discards invalid browser value with warning', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    fs.writeFileSync(configFile, JSON.stringify({ browser: 'chromebeta' }));
    // capture stderr to assert warning
    let warnOutput = '';
    const originalWarn = console.warn;
    console.warn = (...args) => {
      warnOutput = args.join(' ');
    };
    try {
      const config = loadConfig(tmpDir);
      assert.equal(config.browser, 'auto', 'invalid browser should fall back to default "auto"');
      assert.match(
        warnOutput,
        /WARNING: browser 'chromebeta' is not a known browser or absolute path — ignoring/,
      );
    } finally {
      console.warn = originalWarn;
    }
  });

  it('strips ANSI/OSC sequences from browser warn (log-injection family)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    // ANSI OSC sequence that would inject terminal title if not stripped
    const maliciousBrowser = '\x1b]2;evil-title\x07chromebeta';
    fs.writeFileSync(configFile, JSON.stringify({ browser: maliciousBrowser }));
    let warnOutput = '';
    const originalWarn = console.warn;
    console.warn = (...args) => {
      warnOutput = args.join(' ');
    };
    try {
      loadConfig(tmpDir);
      // The malicious sequence should be stripped from stderr
      assert.match(warnOutput, /WARNING: browser '[^']*chromebeta[^']*' is not a known browser/);
      // eslint-disable-next-line no-control-regex
      assert.doesNotMatch(warnOutput, /\x1b\]2;evil-title\x07/);
    } finally {
      console.warn = originalWarn;
    }
  });

  it('strips ANSI/OSC sequences from tier warn (log-injection family, sibling site)', () => {
    const configFile = path.join(tmpDir, 'scrape.config.json');
    // ANSI OSC sequence in tier value
    const maliciousTier = '\x1b]2;evil-tier\x07bogus-tier';
    fs.writeFileSync(configFile, JSON.stringify({ tier: maliciousTier }));
    let warnOutput = '';
    const originalWarn = console.warn;
    console.warn = (...args) => {
      warnOutput = args.join(' ');
    };
    try {
      loadConfig(tmpDir);
      // The malicious sequence should be stripped from stderr
      assert.match(warnOutput, /WARNING: invalid tier '[^']*bogus-tier[^']*' in config/);
      // eslint-disable-next-line no-control-regex
      assert.doesNotMatch(warnOutput, /\x1b\]2;evil-tier\x07/);
    } finally {
      console.warn = originalWarn;
    }
  });
});

describe('config proxy/SSRF matrix and strict types', () => {
  let tmpDir;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagehaul-cfg-matrix-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function writeProxy(proxy) {
    fs.writeFileSync(path.join(tmpDir, 'scrape.config.json'), JSON.stringify({ proxy }));
  }

  function captureWarn(fn) {
    let out = '';
    const orig = console.warn;
    console.warn = (...a) => (out += a.join(' ') + '\n');
    try {
      fn();
      return out;
    } finally {
      console.warn = orig;
    }
  }

  it('rejects file:// proxy URL (scheme not allowed)', () => {
    writeProxy('file:///etc/passwd');
    assert.equal(loadConfig(tmpDir).proxy, null);
  });

  it('rejects non-string proxy array', () => {
    writeProxy(['http://1.2.3.4:8080']);
    assert.equal(loadConfig(tmpDir).proxy, null);
  });

  it('blocks ::ffff:127.0.0.1 (mapped loopback)', () => {
    writeProxy('http://[::ffff:127.0.0.1]:8080');
    assert.equal(loadConfig(tmpDir).proxy, null);
  });

  it('blocks ::ffff:169.254.169.254 (mapped metadata)', () => {
    writeProxy('http://[::ffff:169.254.169.254]:8080');
    assert.equal(loadConfig(tmpDir).proxy, null);
  });

  it('blocks 169.254.169.254 (link-local metadata)', () => {
    writeProxy('http://169.254.169.254:8080');
    assert.equal(loadConfig(tmpDir).proxy, null);
  });

  it('blocks 0.0.0.0', () => {
    writeProxy('http://0.0.0.0:8080');
    assert.equal(loadConfig(tmpDir).proxy, null);
  });

  it('exempts bracketed IPv6 loopback [::1] like ::1 (config-only exemption)', () => {
    writeProxy('http://[::1]:8080');
    assert.equal(loadConfig(tmpDir).proxy, 'http://[::1]:8080');
  });

  it('does not leak credentials on a malformed proxy URL', () => {
    // 'http://user:pass@' has an empty host — new URL throws, so the raw value
    // (with credentials) must never be echoed in the warning.
    const out = captureWarn(() => {
      writeProxy('http://alice:s3cret@');
      loadConfig(tmpDir);
    });
    assert.equal(loadConfig(tmpDir).proxy, null);
    assert.match(out, /invalid proxy URL/);
    assert.doesNotMatch(out, /alice/);
    assert.doesNotMatch(out, /s3cret/);
  });

  it('does not leak credentials on a disallowed-scheme proxy URL', () => {
    // ftp:// is a valid URL scheme but not in the allowlist — the raw value
    // (with credentials) must never be echoed in the warning.
    const out = captureWarn(() => {
      writeProxy('ftp://alice:s3cret@proxy.example.com:21');
      loadConfig(tmpDir);
    });
    assert.equal(loadConfig(tmpDir).proxy, null);
    assert.match(out, /proxy scheme not allowed/);
    assert.doesNotMatch(out, /alice/);
    assert.doesNotMatch(out, /s3cret/);
    assert.doesNotMatch(out, /proxy\.example\.com/);
  });

  it('rejects scheme-less URL with credentials (no ://)', () => {
    // 'http:alice:s3cret@169.254.169.254' has a scheme prefix but no '://',
    // so it must be rejected as a disallowed scheme without leaking creds.
    const out = captureWarn(() => {
      writeProxy('http:alice:s3cret@169.254.169.254');
      loadConfig(tmpDir);
    });
    assert.equal(loadConfig(tmpDir).proxy, null);
    assert.match(out, /proxy scheme not allowed/);
    assert.doesNotMatch(out, /alice/);
    assert.doesNotMatch(out, /s3cret/);
    assert.doesNotMatch(out, /169\.254\.169\.254/);
  });

  it('rejects tier: 123 (non-string) and tier: empty string', () => {
    fs.writeFileSync(path.join(tmpDir, 'scrape.config.json'), JSON.stringify({ tier: 123 }));
    assert.equal(loadConfig(tmpDir).tier, 'auto');
    fs.writeFileSync(path.join(tmpDir, 'scrape.config.json'), JSON.stringify({ tier: '' }));
    assert.equal(loadConfig(tmpDir).tier, 'auto');
  });

  it('rejects tierCap: 123 (non-string)', () => {
    fs.writeFileSync(path.join(tmpDir, 'scrape.config.json'), JSON.stringify({ tierCap: 123 }));
    assert.equal(loadConfig(tmpDir).tierCap, null);
  });

  it('rejects concurrency boolean / array / string / float', () => {
    for (const [label, value] of [
      ['boolean', true],
      ['array', [5]],
      ['string', '2'],
      ['float', 1.5],
    ]) {
      fs.writeFileSync(
        path.join(tmpDir, 'scrape.config.json'),
        JSON.stringify({ concurrency: value }),
      );
      assert.equal(
        loadConfig(tmpDir).concurrency,
        1,
        `concurrency ${label} (${JSON.stringify(value)}) should fall back to default`,
      );
    }
  });

  it('rejects browser true / object / NUL byte', () => {
    for (const [label, value] of [
      ['boolean', true],
      ['object', {}],
      ['nul', 'chrome\x00.exe'],
    ]) {
      fs.writeFileSync(path.join(tmpDir, 'scrape.config.json'), JSON.stringify({ browser: value }));
      assert.equal(
        loadConfig(tmpDir).browser,
        'auto',
        `browser ${label} should fall back to default`,
      );
    }
  });

  it('preserves an absolute-path browser via path.isAbsolute', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'scrape.config.json'),
      JSON.stringify({ browser: '/usr/bin/my-chrome' }),
    );
    assert.equal(loadConfig(tmpDir).browser, '/usr/bin/my-chrome');
  });

  it('rejects relative-path browser values (./chrome)', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'scrape.config.json'),
      JSON.stringify({ browser: './chrome' }),
    );
    assert.equal(
      loadConfig(tmpDir).browser,
      'auto',
      `relative browser './chrome' should fall back to default (not treated as absolute)`,
    );
  });

  it('keeps enum browser value chrome unchanged', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'scrape.config.json'),
      JSON.stringify({ browser: 'chrome' }),
    );
    assert.equal(loadConfig(tmpDir).browser, 'chrome');
  });

  it('rejects Windows-style relative path C:relative on POSIX', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'scrape.config.json'),
      JSON.stringify({ browser: 'C:relative' }),
    );
    assert.equal(
      loadConfig(tmpDir).browser,
      'auto',
      'C:relative is not absolute on POSIX and should fall back to default',
    );
  });

  it(
    'rejects Windows-style paths on POSIX (C:\\Users\\x, \\\\server\\share)',
    { skip: process.platform === 'win32' },
    () => {
      // On POSIX, backslashes are ordinary characters — neither path is absolute.
      for (const value of ['C:\\Users\\x', '\\\\server\\share']) {
        fs.writeFileSync(
          path.join(tmpDir, 'scrape.config.json'),
          JSON.stringify({ browser: value }),
        );
        assert.equal(
          loadConfig(tmpDir).browser,
          'auto',
          `Windows-style path ${JSON.stringify(value)} is not absolute on POSIX`,
        );
      }
    },
  );

  it('keeps Object.prototype clean of __proto__ / constructor.prototype keys', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'scrape.config.json'),
      '{"tier":"light","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}',
    );
    loadConfig(tmpDir);
    assert.equal(Object.prototype.polluted, undefined);
    assert.equal(Object.prototype.polluted2, undefined);
  });
});
