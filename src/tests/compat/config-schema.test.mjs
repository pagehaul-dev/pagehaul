// SPDX-License-Identifier: MIT
import { describe, it, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, DEFAULTS } from '../../lib/config.mjs';

let tmpDir;
let _warn;
let _origWarn;

beforeEach(() => {
  _origWarn = console.warn;
  _warn = [];
  console.warn = (msg) => _warn.push(String(msg));
});

afterEach(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  }
  console.warn = _origWarn;
});

function writeConfig(obj) {
  tmpDir = mkdtempSync(join(tmpdir(), 'pagehaul-compat-'));
  writeFileSync(join(tmpDir, 'scrape.config.json'), JSON.stringify(obj));
  return tmpDir;
}

describe('Config Schema Compat', () => {
  it('all 13 documented keys are parsed and merged with defaults', () => {
    const dir = writeConfig({
      tier: 'balanced',
      format: 'json',
      timeout: 5000,
      waitUntil: 'networkidle',
      proxy: 'http://127.0.0.1:8080',
      concurrency: 4,
      tierCap: 'heavy',
      noCache: true,
      noRateLimit: true,
      verbose: true,
      quiet: true,
      headers: ['X-Test: value'],
      browser: '/usr/bin/chromium',
    });
    const cfg = loadConfig(dir);
    assert.equal(cfg.tier, 'balanced');
    assert.equal(cfg.format, 'json');
    assert.equal(cfg.timeout, 5000);
    assert.equal(cfg.waitUntil, 'networkidle');
    assert.equal(cfg.proxy, 'http://127.0.0.1:8080');
    assert.equal(cfg.concurrency, 4);
    assert.equal(cfg.tierCap, 'heavy');
    assert.equal(cfg.noCache, true);
    assert.equal(cfg.noRateLimit, true);
    assert.equal(cfg.verbose, true);
    assert.equal(cfg.quiet, true);
    assert.deepEqual(cfg.headers, ['X-Test: value']);
    assert.equal(cfg.browser, '/usr/bin/chromium');
  });

  it('__proto__ key is stripped (prototype pollution guard)', () => {
    const dir = writeConfig({ tier: 'auto', __proto__: { polluted: true } });
    const cfg = loadConfig(dir);
    assert.equal(cfg.polluted, undefined);
    assert.equal(cfg.tier, 'auto');
  });

  it('constructor key is stripped', () => {
    const dir = writeConfig({ tier: 'auto', constructor: { polluted: true } });
    const cfg = loadConfig(dir);
    assert.equal(cfg.polluted, undefined);
  });

  it('prototype key is stripped', () => {
    const dir = writeConfig({ tier: 'auto', prototype: { polluted: true } });
    const cfg = loadConfig(dir);
    assert.equal(cfg.polluted, undefined);
  });

  it('invalid tier falls back to default', () => {
    const dir = writeConfig({ tier: 'nonexistent-tier' });
    const cfg = loadConfig(dir);
    assert.equal(cfg.tier, DEFAULTS.tier);
  });

  it('invalid concurrency falls back to 1', () => {
    const dir = writeConfig({ concurrency: -5 });
    const cfg = loadConfig(dir);
    assert.equal(cfg.concurrency, DEFAULTS.concurrency);
  });

  it('malformed JSON fails closed with a coded, actionable error', () => {
    // INVERTED by Task 29. This previously asserted `degrades gracefully to
    // defaults`, which WAS the defect: a broken config file warned once on
    // stderr and then silently returned DEFAULTS, so the operator believed they
    // had configured something they had not. Note the per-field fallbacks above
    // (invalid tier, invalid concurrency) are deliberately UNCHANGED — a bad
    // VALUE inside a valid object still degrades to the default; a file that
    // cannot be parsed at all is a different thing entirely.
    const dir = mkdtempSync(join(tmpdir(), 'pagehaul-compat-'));
    writeFileSync(join(dir, 'scrape.config.json'), '{bad json!!!');
    assert.throws(
      () => loadConfig(dir),
      (err) => {
        assert.equal(err.code, 'CONFIG_INVALID');
        assert.match(err.message, /scrape\.config\.json/);
        return true;
      },
    );
  });

  it('a missing config file is still not an error', () => {
    // The half of the old contract that survives: ENOENT means "no config",
    // which is the normal first-run state, not a broken file.
    const dir = mkdtempSync(join(tmpdir(), 'pagehaul-compat-'));
    assert.deepEqual(loadConfig(dir), { ...DEFAULTS });
  });

  it('invalid proxy URL warns and falls back to default', () => {
    const dir = writeConfig({ tier: 'auto', proxy: 'not-a-url' });
    const cfg = loadConfig(dir);
    assert.equal(cfg.proxy, DEFAULTS.proxy);
    assert.ok(
      _warn.some((m) => m.includes('invalid proxy URL')),
      `expected a proxy warning, got: ${_warn.join('; ')}`,
    );
  });

  it('invalid tierCap is dropped silently', () => {
    const dir = writeConfig({ tier: 'auto', tierCap: 'bogus-tier' });
    const cfg = loadConfig(dir);
    assert.equal(cfg.tierCap, DEFAULTS.tierCap);
  });

  it('invalid browser warns and resets to auto', () => {
    const dir = writeConfig({ tier: 'auto', browser: 'netscape' });
    const cfg = loadConfig(dir);
    assert.equal(cfg.browser, DEFAULTS.browser);
    assert.ok(_warn.some((m) => m.includes('browser')));
  });

  it('unknown config keys pass through unchanged (no deprecation list)', () => {
    const dir = writeConfig({ tier: 'auto', 'legacy-key': 'whatever' });
    const cfg = loadConfig(dir);
    assert.equal(cfg['legacy-key'], 'whatever');
  });
});
