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
