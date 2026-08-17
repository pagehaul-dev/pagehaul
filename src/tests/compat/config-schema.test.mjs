// SPDX-License-Identifier: MIT
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, DEFAULTS } from '../../lib/config.mjs';

let tmpDir;

afterEach(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  }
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

  it('malformed JSON degrades gracefully to defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pagehaul-compat-'));
    writeFileSync(join(dir, 'scrape.config.json'), '{bad json!!!');
    const cfg = loadConfig(dir);
    assert.equal(cfg.tier, DEFAULTS.tier);
    assert.equal(cfg.format, DEFAULTS.format);
  });
});
